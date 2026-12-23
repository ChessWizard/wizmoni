import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { FlowOffer } from '@/core/botflow/claude';
import { OFFER_FLOWS_TOOL, START_FLOW_TOOL, flowToolDefinitions } from '@/core/botflow/claude';
import type { Audience, ProjectAccess } from '@/core/bots/model';
import type { McpToolInfo, SourceUse } from '@/core/bots/sources';
import { READ_SOURCE_TOOL, SEARCH_SOURCES_TOOL, allowedTools, mcpToolName, shortExcerpt, toolSchema } from '@/core/bots/sources';
import { HAND_OFF_DEFINITION, HAND_OFF_TOOL, HELP_READ_DEFINITION, HELP_READ_TOOL, HELP_SEARCH_DEFINITION, HELP_SEARCH_TOOL, PROJECT_PARAM, PROPOSE_TOOL, PUBLIC_STATUS_DEFINITION, PUBLIC_STATUS_TOOL, READ_SOURCE_DEFINITION, RESOURCE_INPUT_TOOLS, SEARCH_SOURCES_DEFINITION, keepFindings, keepIncident, namedResource, resourceKey, toolNames, withProject } from '@/core/bots/tools';
import { CONSOLE_TOOLS } from '@/core/claude/console';
import { HISTORY_TOOLS } from '@/core/claude/history';
import { LOG_TOOLS } from '@/core/claude/logs';
import { describeError } from '@/core/format/errors';
import { consoleTools } from '@/services/claude/console-tools';
import type { ChatTools } from '@/services/claude/engines';
import { logTools } from '@/services/claude/log-tools';
import { historyTools } from '@/services/claude/metric-history';
import { prisma } from '@/services/db/client';
import { helpReadFor, helpSearchFor } from '@/services/help/public';
import { listResources } from '@/services/resources/repo';
import { publicStatus } from '@/services/status/page';
import { mcpCallTool, mcpTarget } from './mcp';
import type { ToolSource } from './sources';
import { SourceError, readLivePage, searchSources } from './sources';

const PROJECT_TOOLS: BetaTool[] = [...CONSOLE_TOOLS, ...LOG_TOOLS, ...HISTORY_TOOLS, PUBLIC_STATUS_DEFINITION, HELP_SEARCH_DEFINITION, HELP_READ_DEFINITION] as BetaTool[];
const LOG_NAMES = new Set(LOG_TOOLS.map((tool) => tool.name));
const HISTORY_NAMES = new Set(HISTORY_TOOLS.map((tool) => tool.name));

export interface ToolUse {
  tool: string;
  project: string | null;
  ok: boolean;
  denied?: boolean;
}

export interface BotToolInput {
  audience: Audience;
  access: readonly ProjectAccess[];
  userId: string | null;
  handoff: boolean;
  sessionFor: ((access: ProjectAccess) => Promise<string>) | null;
  onHandOff: (reason: string) => Promise<void>;
  sources?: readonly ToolSource[] | null;
  flows?: readonly FlowOffer[] | null;
  onFlow?: (action: 'start' | 'offer', ids: string[]) => void;
}

type Result = { content: string; isError?: boolean; action?: Awaited<ReturnType<ChatTools['run']>>['action'] };

const denied = (content: string): Result => ({ content, isError: true });

function isoTimes(value: unknown, key = ''): unknown {
  if (typeof value === 'number' && /(At|^from|^to|^since|^at)$/.test(key) && value > 1e11) return new Date(value).toISOString();
  if (Array.isArray(value)) return value.map((item) => isoTimes(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, isoTimes(item, name)]));
  return value;
}

async function publicStatusOf(projectId: string): Promise<Result> {
  const page = await prisma.statusPage.findUnique({ where: { projectId }, select: { slug: true, enabled: true } });
  const status = page?.enabled ? await publicStatus(page.slug) : null;
  if (!status) return { content: JSON.stringify({ exists: false, note: 'This project has no public status page, so there is no public status to share.' }) };
  return {
    content: JSON.stringify(
      isoTimes({
        title: status.title,
        level: status.level,
        reason: status.reason,
        updatedAt: status.updatedAt,
        url: status.url,
        components: status.groups.flatMap((group) => group.components.map((component) => ({ group: group.name, name: component.name, level: component.level, reason: component.reason, since: component.since, uptime: component.uptime, uptimeDays: component.measuredDays }))),
        active: status.active,
        past: status.past,
        maintenance: status.maintenance,
      }),
    ),
  };
}

interface Visibility {
  ids: Set<string>;
  visible: (name: string | null) => boolean;
}

async function visibilityOf(access: ProjectAccess): Promise<Visibility | null> {
  if (!access.resources) return null;
  const allowed = access.resources;
  const resources = await listResources(access.projectId);
  const shown = resources.filter((resource) => allowed.has(resource.id));
  const keys = new Set(shown.flatMap((resource) => [resourceKey(resource.name), resourceKey(resource.id)]));
  return { ids: new Set(shown.map((resource) => resource.id)), visible: (name) => name === null || keys.has(resourceKey(name)) };
}

async function filterIncidents(projectId: string, content: string, visibility: Visibility): Promise<string> {
  const parsed = JSON.parse(content) as { incidents?: { number?: number }[] };
  if (!Array.isArray(parsed.incidents)) return content;
  const numbers = parsed.incidents.map((item) => item.number).filter((value): value is number => typeof value === 'number');
  const rows = await prisma.incident.findMany({ where: { projectId, number: { in: numbers } }, select: { number: true, findings: { select: { resourceId: true } } } });
  const keep = new Set(rows.filter((row) => row.findings.some((finding) => finding.resourceId !== null && visibility.ids.has(finding.resourceId))).map((row) => row.number));
  return JSON.stringify({ ...parsed, incidents: parsed.incidents.filter((item) => typeof item.number === 'number' && keep.has(item.number)) });
}

async function narrow(name: string, access: ProjectAccess, content: string, visibility: Visibility): Promise<Result> {
  try {
    if (name === 'list_findings') return { content: JSON.stringify(keepFindings(JSON.parse(content) as { findings?: unknown }, visibility.visible)) };
    if (name === 'list_incidents') return { content: await filterIncidents(access.projectId, content, visibility) };
    if (name === 'get_incident') {
      const kept = keepIncident(JSON.parse(content) as { resources?: unknown; findings?: unknown }, visibility.visible);
      return kept ? { content: JSON.stringify(kept) } : denied('There is no such incident among the resources you can see in this project.');
    }
  } catch {
    return { content };
  }
  return { content };
}

const CITED_PER_SEARCH = 3;
const DESCRIPTION_MAX = 1024;

function citeKey(use: SourceUse): string {
  return [use.kind, use.tool, use.sourceId ?? '', use.project ?? '', use.url, use.title].join('|');
}

function helpCitations(name: string, project: string, value: object): SourceUse[] {
  const result = value as { results?: unknown; title?: unknown; url?: unknown; summary?: unknown; content?: unknown };
  if (name === HELP_SEARCH_TOOL) {
    const results = Array.isArray(result.results) ? (result.results as { title?: unknown; url?: unknown; excerpt?: unknown; summary?: unknown }[]) : [];
    return results.slice(0, CITED_PER_SEARCH).map((item) => ({
      kind: 'help' as const,
      sourceId: null,
      project,
      title: typeof item.title === 'string' ? item.title : '',
      url: typeof item.url === 'string' ? item.url : '',
      tool: name,
      excerpt: shortExcerpt(typeof item.excerpt === 'string' && item.excerpt ? item.excerpt : typeof item.summary === 'string' ? item.summary : ''),
      score: null,
    }));
  }
  if (typeof result.title !== 'string') return [];
  const body = typeof result.summary === 'string' && result.summary ? result.summary : typeof result.content === 'string' ? result.content : '';
  return [{ kind: 'help', sourceId: null, project, title: result.title, url: typeof result.url === 'string' ? result.url : '', tool: name, excerpt: shortExcerpt(body), score: null }];
}

interface McpEntry {
  source: ToolSource;
  tool: McpToolInfo;
}

function mcpEntries(sources: readonly ToolSource[], taken: ReadonlySet<string>): Map<string, McpEntry> {
  const out = new Map<string, McpEntry>();
  for (const source of sources) {
    if (source.kind !== 'mcp' || !source.config.slot) continue;
    for (const tool of allowedTools(source.config)) {
      const name = mcpToolName(source.config.slot, tool.name);
      if (!out.has(name) && !taken.has(name)) out.set(name, { source, tool });
    }
  }
  return out;
}

export function botTools(input: BotToolInput, uses: ToolUse[], cited: SourceUse[] = []): ChatTools | undefined {
  const bySlug = new Map(input.access.map((item) => [item.slug, item]));
  const namesOf = new Map(input.access.map((item) => [item.slug, toolNames(item, input.audience)]));
  const definitions: BetaTool[] = [];
  for (const definition of PROJECT_TOOLS) {
    const slugs = input.access.filter((item) => namesOf.get(item.slug)?.has(definition.name)).map((item) => item.slug);
    if (slugs.length) definitions.push(withProject(definition, slugs));
  }
  const sources = (input.sources ?? []).filter((source) => source.enabled);
  const searchable = sources.filter((source) => source.kind !== 'mcp');
  const live = searchable.filter((source) => source.config.liveRead);
  if (searchable.length) definitions.push(SEARCH_SOURCES_DEFINITION as BetaTool);
  if (live.length) definitions.push(READ_SOURCE_DEFINITION as BetaTool);
  const mcp = mcpEntries(sources, new Set([...definitions.map((definition) => definition.name), HAND_OFF_TOOL, START_FLOW_TOOL, OFFER_FLOWS_TOOL]));
  for (const [name, entry] of mcp) {
    const description = `${entry.source.name}: ${entry.tool.description || entry.tool.name}`;
    definitions.push({ name, description: description.length > DESCRIPTION_MAX ? `${description.slice(0, DESCRIPTION_MAX - 1)}…` : description, input_schema: toolSchema(entry.tool.inputSchema) } as BetaTool);
  }
  const flows = input.onFlow ? (input.flows ?? []) : [];
  if (flows.length) definitions.push(...(flowToolDefinitions(flows) as BetaTool[]));
  if (input.handoff) definitions.push(HAND_OFF_DEFINITION as BetaTool);
  if (!definitions.length) return undefined;
  const offered = new Set(definitions.map((definition) => definition.name));

  const record = (tool: string, project: string | null, result: Result, refused = false): Result => {
    uses.push({ tool, project, ok: !result.isError, ...(refused ? { denied: true } : {}) });
    return result;
  };
  const seen = new Set(cited.map(citeKey));
  const cite = (items: readonly SourceUse[]) => {
    for (const item of items) {
      const key = citeKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      cited.push(item);
    }
  };

  const runSource = async (name: string, args: Record<string, unknown>): Promise<Result> => {
    try {
      if (name === SEARCH_SOURCES_TOOL) {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) return record(name, null, denied('Search with at least one word.'));
        const hits = await searchSources(searchable, query, typeof args.language === 'string' && args.language.trim() ? args.language.trim().toLowerCase() : null);
        cite(hits.slice(0, CITED_PER_SEARCH).map((hit) => ({ kind: 'source', sourceId: hit.sourceId, project: null, title: hit.title, url: hit.url, tool: name, excerpt: shortExcerpt(hit.excerpt), score: hit.score })));
        return record(name, null, {
          content: JSON.stringify({
            results: hits.map((hit) => ({ source: hit.source, title: hit.title, url: hit.url, text: hit.text })),
            ...(hits.length ? {} : { note: 'No passage matched. Try other words, a shorter query or an error code.' }),
          }),
        });
      }
      if (name === READ_SOURCE_TOOL) {
        const page = await readLivePage(live, typeof args.url === 'string' ? args.url : '');
        cite([{ kind: 'live', sourceId: page.source.id, project: null, title: page.title, url: page.url, tool: name, excerpt: shortExcerpt(page.content), score: null }]);
        return record(name, null, { content: JSON.stringify({ source: page.source.name, title: page.title, url: page.url, truncated: page.truncated, content: page.content }) });
      }
      const entry = mcp.get(name);
      if (!entry) return record(name, null, denied(`The tool ${name} is not available to you.`), true);
      const outcome = await mcpCallTool(mcpTarget(entry.source), entry.tool.name, args);
      cite([{ kind: 'mcp', sourceId: entry.source.id, project: null, title: entry.source.name, url: '', tool: entry.tool.name, excerpt: shortExcerpt(outcome.text), score: null }]);
      const text = outcome.text || (outcome.isError ? 'The tool failed without saying why.' : 'The tool returned nothing.');
      return record(name, null, { content: outcome.truncated ? `${text}\n\n[The result was cut to 20,000 characters.]` : text, ...(outcome.isError ? { isError: true } : {}) });
    } catch (error) {
      if (error instanceof SourceError && error.key === 'bots.sources.error.notLive') return record(name, null, denied(error.detail ?? 'This address cannot be read.'), true);
      return record(name, null, denied(`This could not be read: ${error instanceof SourceError ? (error.detail ?? error.key) : describeError(error)}`));
    }
  };

  return {
    definitions,
    status: (name) => `bot.${name}`,
    run: async (name, raw) => {
      const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
      if (name === HAND_OFF_TOOL && input.handoff) {
        const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 300) : '';
        await input.onHandOff(reason);
        return record(name, null, { content: 'The conversation is handed to the team. Now reply with the hand-off message only.' });
      }
      if (!offered.has(name)) return record(name, null, denied(`The tool ${name} is not available to you.`), true);
      if (flows.length && (name === START_FLOW_TOOL || name === OFFER_FLOWS_TOOL)) {
        const wanted = name === START_FLOW_TOOL ? [args.flow] : Array.isArray(args.flows) ? args.flows : [];
        const ids = [...new Set(wanted.flatMap((item) => flows.find((flow) => flow.name === item)?.id ?? []))];
        if (!ids.length) return record(name, null, denied(`Name one of your flows: ${flows.map((flow) => `"${flow.name}"`).join(', ')}.`));
        input.onFlow?.(name === START_FLOW_TOOL ? 'start' : 'offer', ids);
        return record(name, null, { content: name === START_FLOW_TOOL ? 'The flow starts right after your reply. Reply with one short sentence at most, or with nothing.' : 'The buttons will be shown under your reply. Write your reply now, without listing them.' });
      }
      if (name === SEARCH_SOURCES_TOOL || name === READ_SOURCE_TOOL || mcp.has(name)) return runSource(name, args);
      const slug = typeof args[PROJECT_PARAM] === 'string' ? (args[PROJECT_PARAM] as string).trim() : '';
      const access = bySlug.get(slug);
      if (!access) return record(name, slug || null, denied(`You cannot read a project called "${slug}". Projects you can read: ${[...bySlug.keys()].join(', ') || 'none'}.`), true);
      if (!namesOf.get(slug)?.has(name)) return record(name, slug, denied(`This kind of information is not available to you for ${access.name}.`), true);
      delete args[PROJECT_PARAM];
      const project = { id: access.projectId, slug: access.slug, name: access.name };
      try {
        const visibility = await visibilityOf(access);
        if (visibility && RESOURCE_INPUT_TOOLS.has(name)) {
          const wanted = namedResource(args);
          if (wanted && !visibility.visible(wanted)) return record(name, slug, denied(`No resource named "${wanted}" is visible to you in ${access.name}.`), true);
          if (!wanted && name !== 'list_findings') return record(name, slug, denied('Name one of the resources you can see.'), true);
        }
        let result: Result;
        if (name === PUBLIC_STATUS_TOOL) result = await publicStatusOf(access.projectId);
        else if (name === HELP_SEARCH_TOOL || name === HELP_READ_TOOL) {
          const found = name === HELP_SEARCH_TOOL ? await helpSearchFor(access.projectId, typeof args.query === 'string' ? args.query : '', typeof args.language === 'string' ? args.language : null) : await helpReadFor(access.projectId, typeof args.page === 'string' ? args.page : '', typeof args.language === 'string' ? args.language : null);
          cite(helpCitations(name, slug, found));
          result = { content: JSON.stringify(found) };
        }
        else if (LOG_NAMES.has(name)) result = await logTools(project, input.userId).run(name, args);
        else if (HISTORY_NAMES.has(name)) result = await historyTools(access.projectId).run(name, args);
        else if (name === PROPOSE_TOOL) {
          if (!input.sessionFor || !input.userId) return record(name, slug, denied('You cannot propose changes here.'), true);
          result = await consoleTools(project, await input.sessionFor(access), input.userId).run(name, args);
        } else result = await consoleTools(project, '', input.userId ?? '').run(name, args);
        if (visibility && !result.isError && (name === 'list_findings' || name === 'list_incidents' || name === 'get_incident')) result = { ...(await narrow(name, access, result.content, visibility)), ...(result.action ? { action: result.action } : {}) };
        return record(name, slug, result);
      } catch (error) {
        return record(name, slug, denied(`This could not be read: ${describeError(error)}`));
      }
    },
  };
}
