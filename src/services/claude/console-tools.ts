import type { FindingStatus, Prisma } from '@prisma/client';
import { CONSOLE_LIST_MAX, CONSOLE_TOOLS, maskConfig } from '@/core/claude/console';
import { describeError } from '@/core/format/errors';
import { RULES } from '@/core/rules/catalog';
import { statusPreviewSchema } from '@/core/status/model';
import { ActionRejected, proposeAction } from '@/services/assistant/actions';
import { prisma } from '@/services/db/client';
import { consoleRead } from './console-reads';
import { incidentDetail } from '@/services/incidents/read';
import { peekLive } from '@/services/live/cache';
import { visibleFindings, visibleResources } from './visible';
import { statusBoard } from '@/services/status/incidents';
import { statusPreview, statusSettings } from '@/services/status/page';
import { ownText, translateDynamic } from '@/shared/i18n/translate';
import type { ChatTools } from './engines';

interface Project {
  id: string;
  name: string;
  slug: string;
}

const iso = (at: number | Date | null | undefined) => (at === null || at === undefined ? null : new Date(at).toISOString());

function limitOf(input: Record<string, unknown>, fallback = 20): number {
  const value = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.floor(input.limit) : fallback;
  return Math.min(CONSOLE_LIST_MAX, Math.max(1, value));
}

function text(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const FINDING_STATUS: Record<string, FindingStatus[]> = { active: ['OPEN', 'ACKNOWLEDGED'], resolved: ['RESOLVED'], archived: ['ARCHIVED'] };

async function listFindings(project: Project, input: Record<string, unknown>) {
  const status = FINDING_STATUS[text(input, 'status') ?? 'active'] ?? FINDING_STATUS.active;
  const resources = await visibleResources(project.id);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));
  const wanted = text(input, 'resource')?.toLowerCase();
  const resource = wanted ? resources.find((item) => item.name.toLowerCase() === wanted || item.id === wanted) : null;
  if (wanted && !resource) return { error: `No resource named "${wanted}" in this project.` };
  const where: Prisma.FindingWhereInput = { projectId: project.id, status: { in: status }, ...(resource ? { resourceId: resource.id } : await visibleFindings(project.id)) };
  const rows = await prisma.finding.findMany({ where, orderBy: [{ lastSeenAt: 'desc' }], take: limitOf(input), include: { incident: { select: { number: true } } } });
  return {
    findings: rows.map((row) => ({
      id: row.id,
      rule: row.ruleKey,
      severity: row.severity,
      status: row.status,
      resource: row.resourceId ? (nameOf.get(row.resourceId) ?? null) : null,
      subject: row.subject,
      message: translateDynamic('en', `rule.${row.ruleKey}.message`, row.params as Record<string, string | number>, row.ruleKey),
      firstSeenAt: iso(row.firstSeenAt),
      lastSeenAt: iso(row.lastSeenAt),
      occurrences: row.occurrences,
      reopens: row.reopens,
      incident: row.incident?.number ?? null,
      evidence: row.evidence,
    })),
  };
}

async function listIncidents(project: Project, input: Record<string, unknown>) {
  const filter = text(input, 'status') ?? 'active';
  const where: Prisma.IncidentWhereInput = { projectId: project.id, ...(filter === 'active' ? { status: { not: 'RESOLVED' } } : filter === 'resolved' ? { status: 'RESOLVED' } : {}) };
  const seen = await visibleFindings(project.id);
  const [rows, board] = await Promise.all([
    prisma.incident.findMany({ where, orderBy: { startedAt: 'desc' }, take: limitOf(input), include: { findings: { where: seen, select: { ruleKey: true, severity: true, status: true } } } }),
    statusBoard(project.id).catch(() => null),
  ]);
  const shownOf = new Map([...(board?.active ?? []), ...(board?.resolved ?? [])].map((item) => [item.id, item]));
  return {
    statusPage: board?.exists ?? false,
    incidents: rows.map((row) => {
      const shown = shownOf.get(row.id);
      return {
        number: row.number,
        title: row.title,
        severity: row.severity,
        status: row.status,
        origin: row.origin,
        startedAt: iso(row.startedAt),
        resolvedAt: iso(row.resolvedAt),
        findings: row.findings.map((finding) => `${finding.ruleKey} ${finding.severity} ${finding.status}`),
        statusPage: shown ? { shown: shown.shown, impact: shown.impact ?? 'auto', publicTitle: shown.publicTitle, components: shown.matched } : null,
      };
    }),
  };
}

async function getIncident(project: Project, input: Record<string, unknown>) {
  const number = typeof input.incident === 'number' ? input.incident : Number(input.incident);
  const detail = await incidentDetail(project.id, number);
  if (!detail) return { error: `There is no incident #${input.incident} in this project.` };
  const shown = new Set((await visibleResources(project.id)).map((resource) => resource.name));
  return {
    number: detail.number,
    title: detail.title,
    summary: detail.summary,
    severity: detail.severity,
    severityLocked: detail.severityLocked,
    status: detail.status,
    origin: detail.origin,
    root: detail.rootName,
    owner: detail.owner,
    startedAt: iso(detail.startedAt),
    acknowledgedAt: iso(detail.acknowledgedAt),
    resolvedAt: iso(detail.resolvedAt),
    public: detail.public,
    publicTitle: detail.publicTitle,
    resources: detail.resources.filter((resource) => shown.has(resource.name)).map((resource) => ({ name: resource.name, kind: resource.kind, root: resource.root })),
    findings: detail.members.filter((member) => !member.resourceName || shown.has(member.resourceName)).map((member) => ({
      id: member.id,
      rule: member.ruleKey,
      severity: member.severity,
      status: member.status,
      resource: member.resourceName,
      message: translateDynamic('en', `rule.${member.ruleKey}.message`, member.params, member.ruleKey),
      firstSeenAt: iso(member.firstSeenAt),
      lastSeenAt: iso(member.lastSeenAt),
      resolvedAt: iso(member.resolvedAt),
    })),
    timeline: detail.events.slice(-60).map((event) => ({ at: iso(event.at), kind: event.kind, by: event.by, detail: event.detail })),
  };
}

async function getStatusPage(project: Project) {
  const settings = await statusSettings(project);
  if (!settings.exists) return { exists: false, note: 'This project has no status page yet; it is set up under Project settings → Status page.' };
  const preview = await statusPreview(project, statusPreviewSchema.parse({ ...settings }));
  return {
    exists: true,
    enabled: settings.enabled,
    url: settings.url ?? settings.consoleUrl,
    autoIncidents: settings.autoIncidents,
    level: preview.status.level,
    components: settings.components.map((component) => {
      const explain = preview.explain.find((item) => item.id === component.id);
      return {
        id: component.id,
        name: component.name,
        group: component.group,
        follows: [component.source, ...component.extra],
        automatic: component.automatic,
        signals: component.signals,
        now: explain ? { level: explain.state.level, reason: explain.state.reason, since: iso(explain.state.since), signal: explain.settled, incidents: explain.incidents, maintenance: explain.maintenance, uptime: explain.availability.uptime } : null,
      };
    }),
    incidentsOnPage: preview.status.active.map((incident) => ({ title: incident.title, level: incident.level, components: incident.components, status: incident.status })),
  };
}

async function listRules(project: Project, input: Record<string, unknown>) {
  const kind = text(input, 'kind');
  const wanted = text(input, 'rule')?.toLowerCase();
  const overrides = await prisma.ruleOverride.findMany({ where: { projectId: project.id } });
  const byKey = new Map(overrides.map((row) => [row.ruleKey, row]));
  return {
    rules: RULES.filter((rule) => (!kind || rule.appliesTo === kind || rule.appliesTo === 'any') && (!wanted || rule.key.toLowerCase().includes(wanted))).map((rule) => {
      const override = byKey.get(rule.key);
      return {
        key: rule.key,
        appliesTo: rule.appliesTo,
        category: rule.category,
        title: translateDynamic('en', `rule.${rule.key}.title`, undefined, rule.key),
        defaults: rule.defaults,
        override: override ? { enabled: override.enabled, params: override.params } : null,
      };
    }),
  };
}

async function getResource(project: Project, input: Record<string, unknown>) {
  const wanted = text(input, 'resource')?.toLowerCase();
  const resource = wanted ? (await visibleResources(project.id)).find((item) => item.name.toLowerCase() === wanted || item.id === wanted) : null;
  if (!resource) return { error: `No resource named "${input.resource}" in this project.` };
  const live = peekLive(resource.id);
  const state = live ? null : await prisma.resourceState.findUnique({ where: { resourceId: resource.id } });
  return {
    name: resource.name,
    kind: resource.kind,
    enabled: resource.enabled,
    intervalSec: resource.intervalSec,
    description: resource.description,
    config: maskConfig(resource.config),
    secretsSet: resource.secretFields,
    status: live?.status ?? state?.status ?? 'UNKNOWN',
    lastError: ownText(live?.error ?? state?.lastError),
    page: `/p/${project.slug}/resources/${resource.id}`,
  };
}

export function consoleTools(project: Project, sessionId: string, userId: string): ChatTools {
  return {
    definitions: CONSOLE_TOOLS,
    status: (name) => `console.${name}`,
    run: async (name, raw) => {
      const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      try {
        if (name === 'propose_change') {
          const action = await proposeAction({ project, sessionId, userId, change: input });
          return { content: JSON.stringify({ proposed: action.id, kind: action.kind, target: action.preview.target, changes: action.preview.changes, note: 'Shown to the user as an approval card. Nothing has changed yet; it runs only when they apply it.' }), action };
        }
        const extra = await consoleRead(name, project, userId, input);
        const result =
          extra ??
          (name === 'list_findings'
            ? await listFindings(project, input)
            : name === 'list_incidents'
              ? await listIncidents(project, input)
              : name === 'get_incident'
                ? await getIncident(project, input)
                : name === 'get_status_page'
                  ? await getStatusPage(project)
                  : name === 'list_rules'
                    ? await listRules(project, input)
                    : name === 'get_resource'
                      ? await getResource(project, input)
                      : { error: `Unknown tool ${name}.` });
        return 'error' in result && typeof result.error === 'string' ? { content: result.error, isError: true } : { content: JSON.stringify(result) };
      } catch (error) {
        if (error instanceof ActionRejected) return { content: error.message, isError: true };
        return { content: `wizmoni could not answer this: ${describeError(error)}`, isError: true };
      }
    },
  };
}
