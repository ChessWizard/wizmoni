import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Audience, ProjectAccess } from '@/core/bots/model';
import { HAND_OFF_DEFINITION, HAND_OFF_TOOL, HELP_READ_DEFINITION, HELP_READ_TOOL, HELP_SEARCH_DEFINITION, HELP_SEARCH_TOOL, PROJECT_PARAM, PROPOSE_TOOL, PUBLIC_STATUS_DEFINITION, PUBLIC_STATUS_TOOL, RESOURCE_INPUT_TOOLS, keepFindings, keepIncident, namedResource, resourceKey, toolNames, withProject } from '@/core/bots/tools';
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

export function botTools(input: BotToolInput, uses: ToolUse[]): ChatTools | undefined {
  const bySlug = new Map(input.access.map((item) => [item.slug, item]));
  const namesOf = new Map(input.access.map((item) => [item.slug, toolNames(item, input.audience)]));
  const definitions: BetaTool[] = [];
  for (const definition of PROJECT_TOOLS) {
    const slugs = input.access.filter((item) => namesOf.get(item.slug)?.has(definition.name)).map((item) => item.slug);
    if (slugs.length) definitions.push(withProject(definition, slugs));
  }
  if (input.handoff) definitions.push(HAND_OFF_DEFINITION as BetaTool);
  if (!definitions.length) return undefined;
  const offered = new Set(definitions.map((definition) => definition.name));

  const record = (tool: string, project: string | null, result: Result, refused = false): Result => {
    uses.push({ tool, project, ok: !result.isError, ...(refused ? { denied: true } : {}) });
    return result;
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
        else if (name === HELP_SEARCH_TOOL) result = { content: JSON.stringify(await helpSearchFor(access.projectId, typeof args.query === 'string' ? args.query : '', typeof args.language === 'string' ? args.language : null)) };
        else if (name === HELP_READ_TOOL) result = { content: JSON.stringify(await helpReadFor(access.projectId, typeof args.page === 'string' ? args.page : '', typeof args.language === 'string' ? args.language : null)) };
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
