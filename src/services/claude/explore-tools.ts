import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Prisma } from '@prisma/client';
import type { AssistantGrants } from '@/core/claude/access';
import { explorerGrant } from '@/core/claude/access';
import { EXPLORE_TOOLS, capped } from '@/core/claude/explore';
import type { Feature } from '@/core/auth/features';
import type { QueryDef } from '@/core/explorer/catalog';
import { explorerFeature, explorerQuery } from '@/core/explorer/catalog';
import { CONVERSATION_STATUSES } from '@/core/bots/model';
import { describeError } from '@/core/format/errors';
import { traceSearchSchema } from '@/core/traces/model';
import { audit } from '@/services/audit/log';
import { conversationMessages, conversationRows } from '@/services/bots/conversation-reads';
import { prisma } from '@/services/db/client';
import { explorerOffer, runExplorer } from '@/services/explorer/run';
import { querySchema } from '@/services/explorer/schema';
import { notificationsPage } from '@/services/notifications/list';
import { visibleResources } from './visible';
import { searchTraces, traceDetail, traceServices } from '@/services/traces/read';
import { translateDynamic } from '@/shared/i18n/translate';
import type { ChatTools } from './engines';

interface Project {
  id: string;
  name: string;
  slug: string;
}

type Input = Record<string, unknown>;
type Result = { content: string; isError?: boolean };

const iso = (at: number | Date | null | undefined) => (at === null || at === undefined ? null : new Date(at).toISOString());
const fail = (content: string): Result => ({ content, isError: true });

function text(input: Input, key: string): string | null {
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function limit(input: Input, max: number, fallback: number): number {
  const value = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.floor(input.limit) : fallback;
  return Math.min(max, Math.max(1, value));
}

async function resourceOf(project: Project, wanted: string | null) {
  if (!wanted) return null;
  const lower = wanted.toLowerCase();
  return (await visibleResources(project.id)).find((item) => item.id === wanted || item.name.toLowerCase() === lower) ?? null;
}

function paramsOf(input: Input): Record<string, unknown> {
  const raw = input.params;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([key, value]) => [key, typeof value === 'number' || typeof value === 'boolean' ? String(value) : value]));
}

function errorText(key: string): string {
  return key.startsWith('explorer.') ? translateDynamic('en', key, undefined, key) : key;
}

export interface ExploreContext {
  project: Project;
  user: { id: string };
  grants: AssistantGrants;
  consoleAdmin: boolean;
  shut?: (feature: Feature) => boolean;
}

function mayAsk(context: ExploreContext, query: Pick<QueryDef, 'group' | 'permission'>): boolean {
  return context.grants[explorerGrant(query.permission)] && !context.shut?.(explorerFeature(query));
}

async function queries(context: ExploreContext, input: Input): Promise<Result> {
  const resource = await resourceOf(context.project, text(input, 'resource'));
  if (!resource) return fail(`No resource named "${text(input, 'resource') ?? ''}" in this project.`);
  const offer = await explorerOffer(resource.id);
  if (!offer) return fail('The resource is gone.');
  return {
    content: capped({
      resource: resource.name,
      kind: resource.kind,
      members: offer.members,
      queries: offer.queries
        .filter((query) => mayAsk(context, query))
        .map((query) => ({ id: query.id, group: query.group, permission: query.permission, scope: query.scope, params: query.params.map((param) => ({ name: param.name, type: param.type, required: Boolean(param.required), default: param.default ?? null, ...('options' in param && param.options ? { options: param.options } : {}) })) })),
    }),
  };
}

async function query(context: ExploreContext, input: Input): Promise<Result> {
  const resource = await resourceOf(context.project, text(input, 'resource'));
  if (!resource) return fail(`No resource named "${text(input, 'resource') ?? ''}" in this project.`);
  const id = text(input, 'query') ?? '';
  const definition = explorerQuery(id);
  if (!definition) return fail(`Unknown query "${id}". Call explorer_queries to see what ${resource.name} offers.`);
  if (!context.grants[explorerGrant(definition.permission)]) return fail(`Your assistant access does not include ${explorerGrant(definition.permission) === 'data' ? 'stored data and SQL' : 'Explorer diagnostics'}; an owner or admin can grant it under Settings → People → Access.`);
  if (!mayAsk(context, definition)) return fail('This kind of query is switched off for you in this project. An owner or admin can switch it on under Settings → People → Access.');
  const run = await runExplorer({
    resourceId: resource.id,
    query: id,
    params: paramsOf(input),
    member: text(input, 'member'),
    user: { id: context.user.id, access: null },
    allow: (query) => mayAsk(context, query),
    via: 'assistant',
  });
  if ('error' in run) return fail(`The query failed: ${errorText(run.error)}`);
  return {
    content: capped({
      resource: resource.name,
      query: id,
      ranOn: run.ranOn,
      ms: run.ms,
      ...(run.failures.length ? { failures: run.failures.map((item) => ({ member: item.member, error: errorText(item.error) })) } : {}),
      result: run.result,
    }),
  };
}

async function schema(context: ExploreContext, input: Input): Promise<Result> {
  const resource = await resourceOf(context.project, text(input, 'resource'));
  if (!resource) return fail(`No resource named "${text(input, 'resource') ?? ''}" in this project.`);
  const found = await querySchema(resource.id, { database: text(input, 'database'), member: text(input, 'member') });
  if ('error' in found) return fail(`The schema could not be read: ${errorText(found.error)}`);
  return { content: capped({ resource: resource.name, dialect: found.dialect, databases: found.databases, database: found.database, truncated: found.truncated, tables: found.tables }) };
}

async function traces(context: ExploreContext, name: string, input: Input): Promise<Result> {
  if (name === 'list_trace_services') {
    const services = await traceServices(context.project.id);
    return { content: capped(services.map((service) => ({ ...service, series: undefined }))) };
  }
  if (name === 'get_trace') {
    const id = (text(input, 'traceId') ?? '').toLowerCase();
    const detail = await traceDetail(context.project.id, id);
    return detail ? { content: capped(detail) } : fail(`No trace ${id} in this project (ids are 32 hex characters).`);
  }
  const parsed = traceSearchSchema.safeParse({ ...input, limit: undefined });
  if (!parsed.success) return fail(`Invalid search: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
  const hits = await searchTraces(context.project.id, parsed.data);
  return { content: capped(hits.slice(0, limit(input, 200, 50)).map((hit) => ({ ...hit, startedAt: iso(hit.startedAt) }))) };
}

async function notifications(context: ExploreContext, input: Input): Promise<Result> {
  const page = await notificationsPage(context.project.id, null, limit(input, 200, 50), 'en');
  return {
    content: capped(
      page.items.map((item) => ({
        at: iso(item.at),
        kind: item.kind,
        severity: item.severity,
        title: translateDynamic('en', item.titleKey, item.params, item.titleKey),
        body: item.bodyKey ? translateDynamic('en', item.bodyKey, item.params, item.bodyKey) : null,
        link: item.link,
        read: item.read,
      })),
    ),
  };
}

async function auditLog(context: ExploreContext, input: Input): Promise<Result> {
  const consoleWide = text(input, 'scope') === 'console' && context.consoleAdmin;
  const kind = text(input, 'kind');
  const person = text(input, 'user');
  const since = text(input, 'since');
  const until = text(input, 'until');
  const users = person ? await prisma.user.findMany({ where: { OR: [{ email: { contains: person, mode: 'insensitive' } }, { name: { contains: person, mode: 'insensitive' } }] }, select: { id: true } }) : null;
  const where: Prisma.AuditEventWhereInput = {
    ...(consoleWide ? { OR: [{ projectId: context.project.id }, { projectId: null }] } : { projectId: context.project.id }),
    ...(kind ? { kind: { startsWith: kind } } : {}),
    ...(users ? { userId: { in: users.map((user) => user.id) } } : {}),
    ...(since || until ? { at: { ...(since ? { gte: new Date(since) } : {}), ...(until ? { lte: new Date(until) } : {}) } } : {}),
  };
  const rows = await prisma.auditEvent.findMany({ where, orderBy: { at: 'desc' }, take: limit(input, 500, 100) });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.userId).filter((id): id is string => Boolean(id)))] } }, select: { id: true, name: true, email: true } })).map((user) => [user.id, `${user.name} <${user.email}>`]));
  return { content: capped(rows.map((row) => ({ at: iso(row.at), kind: row.kind, by: row.userId ? (names.get(row.userId) ?? row.userId) : null, project: row.projectId ? (row.projectId === context.project.id ? context.project.slug : row.projectId) : null, detail: row.detail }))) };
}

async function botConversations(name: string, input: Input): Promise<Result> {
  if (name === 'read_bot_conversation') {
    const id = text(input, 'id') ?? '';
    const conversation = await prisma.botConversation.findUnique({ where: { id }, include: { bot: { select: { name: true } } } });
    if (!conversation) return fail(`No bot conversation ${id}.`);
    const { messages, older, unread } = await conversationMessages(conversation, { take: limit(input, 500, 200) });
    return {
      content: capped({
        id,
        bot: conversation.bot.name,
        provider: conversation.provider,
        contact: conversation.contactName || conversation.contactKey,
        status: conversation.status,
        ...(older ? { note: `These are the newest ${messages.length} messages; there are older ones.` } : {}),
        ...(unread ? { missing: `The database "${unread.store}" that keeps older messages did not answer: ${unread.reason}` } : {}),
        messages: messages.map((message) => ({ at: iso(message.createdAt), role: message.role, author: message.author, text: message.text, meta: message.meta })),
      }),
    };
  }
  const bot = text(input, 'bot');
  const status = text(input, 'status');
  const query = text(input, 'text');
  const take = limit(input, 100, 30);
  const bots = await prisma.bot.findMany({ where: bot ? { name: { equals: bot, mode: 'insensitive' } } : {}, select: { id: true, name: true } });
  const found = await Promise.all(bots.map(async ({ id, name: from }) => ({ from, ...(await conversationRows(id, { query, status: CONVERSATION_STATUSES.find((value) => value === status), take })) })));
  const rows = found.flatMap(({ from, rows: own }) => own.map((row) => ({ from, row }))).sort((left, right) => right.row.lastMessageAt.getTime() - left.row.lastMessageAt.getTime()).slice(0, take);
  const missing = [...new Set(found.flatMap(({ from, unread, cut }) => [...(unread ? [`The database "${unread.store}" that keeps older messages did not answer: ${unread.reason}`] : []), ...(cut ? [`The search took too long, so only the latest conversations of "${from}" were looked through. A longer word finds more.`] : [])]))];
  const conversations = rows.map(({ from, row }) => ({ id: row.id, bot: from, provider: row.provider, title: row.title, contact: row.contactName || row.contactKey, status: row.status, messages: row.messageCount, lastMessageAt: iso(row.lastMessageAt) }));
  return { content: capped(missing.length ? { missing, conversations } : conversations) };
}

async function flows(context: ExploreContext, input: Input): Promise<Result> {
  const take = limit(input, 100, 20);
  const [flowRows, policies] = await Promise.all([
    prisma.flow.findMany({ where: { projectId: context.project.id }, orderBy: { name: 'asc' }, take }),
    prisma.backupPolicy.findMany({ where: { projectId: context.project.id }, orderBy: { name: 'asc' }, take, include: { resource: { select: { name: true } } } }),
  ]);
  const [flowRuns, backupRuns] = await Promise.all([
    prisma.flowRun.findMany({ where: { projectId: context.project.id }, orderBy: { at: 'desc' }, take: take * 3 }).catch(() => []),
    prisma.backupRun.findMany({ where: { projectId: context.project.id }, orderBy: { startedAt: 'desc' }, take: take * 3 }),
  ]);
  return {
    content: capped({
      flows: flowRows.map((flow) => ({ name: flow.name, enabled: flow.enabled, dryRun: flow.dryRun, trigger: flow.trigger, condition: flow.condition, action: flow.action, lastRunAt: iso(flow.lastRunAt), lastActedAt: iso(flow.lastActedAt), runs: flowRuns.filter((run) => run.flowId === flow.id).slice(0, 5) })),
      backups: policies.map((policy) => ({ name: policy.name, resource: policy.resource.name, strategy: policy.strategy, everyMinutes: policy.everyMinutes, enabled: policy.enabled, lastRunAt: iso(policy.lastRunAt), runs: backupRuns.filter((run) => run.policyId === policy.id).slice(0, 5).map((run) => ({ status: run.status, trigger: run.trigger, startedAt: iso(run.startedAt), finishedAt: iso(run.finishedAt), bytes: run.bytes === null ? null : Number(run.bytes), location: run.location, error: run.error })) })),
    }),
  };
}

export function exploreTools(context: ExploreContext): ChatTools {
  const offered = (EXPLORE_TOOLS as BetaTool[]).filter((tool) => {
    if (tool.name === 'explorer_queries' || tool.name === 'explorer_query') return context.grants.explorer || context.grants.data;
    if (tool.name === 'sql_schema') return context.grants.explorer || context.grants.data;
    if (tool.name.includes('trace')) return context.grants.traces;
    if (tool.name === 'list_notifications') return context.grants.notifications;
    if (tool.name === 'search_audit') return context.grants.audit;
    if (tool.name.includes('bot_conversation')) return context.grants.bots;
    if (tool.name === 'list_flows') return context.grants.automation;
    return false;
  });
  const names = new Set(offered.map((tool) => tool.name));
  return {
    definitions: offered,
    status: (name, input) => {
      const resource = (input as { resource?: unknown } | null)?.resource;
      return `explore.${name}${typeof resource === 'string' ? `:${resource}` : ''}`;
    },
    run: async (name, raw) => {
      if (!names.has(name)) return fail(`The tool ${name} is not part of your assistant access.`);
      const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Input) : {};
      try {
        let result: Result;
        if (name === 'explorer_queries') result = await queries(context, input);
        else if (name === 'explorer_query') result = await query(context, input);
        else if (name === 'sql_schema') result = await schema(context, input);
        else if (name.includes('trace')) result = await traces(context, name, input);
        else if (name === 'list_notifications') result = await notifications(context, input);
        else if (name === 'search_audit') result = await auditLog(context, input);
        else if (name.includes('bot_conversation')) result = await botConversations(name, input);
        else result = await flows(context, input);
        if (name !== 'explorer_query' && name !== 'search_audit') await audit('assistant.read', { tool: name, input }, { projectId: context.project.id, userId: context.user.id }).catch(() => undefined);
        return result;
      } catch (error) {
        return fail(`This could not be read: ${describeError(error)}`);
      }
    },
  };
}
