import type { Severity } from '@prisma/client';
import type { Assessment } from '@/core/claude/assessment';
import { ASSESSMENT_INSTRUCTIONS, ASSESSMENT_JSON_SCHEMA, ASSESSMENT_JSON_SHAPE, assessmentLanguageInstruction, assessmentMarkdown, assessmentSchema } from '@/core/claude/assessment';
import { saidInstead } from '@/core/claude/attempts';
import type { PeriodicAnalysis, PeriodicItem } from '@/core/claude/periodic';
import { PERIODIC_ANALYSES, PERIODIC_KIND, budgetLeft, fingerprint, nextRunAt, planPeriodicRuns, resourceInScope, shouldNotify, startOfUtcDay } from '@/core/claude/periodic';
import type { Digest } from '@/core/claude/periodic-reports';
import { forecastDigest, systemDigest, whatifDigest } from '@/core/claude/periodic-reports';
import { PERIODIC_PROCESS, resolveChoice } from '@/core/claude/processes';
import type { Effort, OutputLanguage, Risk } from '@/core/claude/prompts';
import { HISTORY_INSTRUCTION } from '@/core/claude/prompts';
import { describeError } from '@/core/format/errors';
import { DAY_MS, HISTORY_DAYS } from '@/core/planning/forecast';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { forecastReport } from '@/services/planning/forecast';
import { entryProfiles } from '@/services/planning/volume';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { systemModel } from '@/services/system/model';
import { buildContext } from './context';
import { structuredCall } from './engines';

export interface PeriodicWindow {
  from: number;
  to: number;
}

export interface PeriodicInputRecord {
  effort: Effort;
  language: OutputLanguage;
  periodic: PeriodicAnalysis;
  format: 'assessment';
  fingerprint: string;
  window: PeriodicWindow;
  report: Record<string, unknown>;
}

interface Computed {
  digest: Digest;
  window: PeriodicWindow;
  fingerprint: string;
  events: string;
}

const EVENT_DAYS = 30;
const skipped = new Map<string, number>();

function keyOf(analysis: PeriodicAnalysis, projectId: string): string {
  return `${analysis}:${projectId}`;
}

function whereFor(analysis: PeriodicAnalysis, projectId?: string) {
  return { ...(projectId ? { projectId } : {}), kind: PERIODIC_KIND[analysis], input: { path: ['periodic'], equals: analysis } };
}

async function eventsBlock(projectId: string, from: number, scope: (resourceId: string) => boolean): Promise<{ text: string; ids: string[] }> {
  const since = new Date(from);
  const [incidents, deploys, findings] = await Promise.all([
    prisma.incident.findMany({
      where: { projectId, OR: [{ startedAt: { gte: since } }, { resolvedAt: null }] },
      orderBy: { startedAt: 'desc' },
      take: 30,
      select: { id: true, number: true, title: true, severity: true, status: true, startedAt: true, resolvedAt: true, rootResourceId: true },
    }),
    prisma.deployMarker.findMany({
      where: { projectId, at: { gte: since } },
      orderBy: { at: 'desc' },
      take: 40,
      select: { id: true, at: true, source: true, revision: true, version: true, image: true, description: true, resourceId: true, resource: { select: { name: true } } },
    }),
    prisma.finding.findMany({ where: { projectId, status: { not: 'RESOLVED' } }, select: { id: true, severity: true }, orderBy: { id: 'asc' }, take: 200 }),
  ]);
  const scopedDeploys = deploys.filter((deploy) => !deploy.resourceId || scope(deploy.resourceId));
  const incidentRows = incidents.map((incident) => ({
    number: incident.number,
    title: incident.title,
    severity: incident.severity,
    status: incident.status,
    startedAt: incident.startedAt.toISOString(),
    resolvedAt: incident.resolvedAt?.toISOString() ?? null,
  }));
  const deployRows = scopedDeploys.map((deploy) => ({
    at: deploy.at.toISOString(),
    resource: deploy.resource?.name ?? null,
    source: deploy.source,
    version: deploy.version ?? deploy.revision ?? deploy.image ?? null,
    description: deploy.description,
  }));
  const text = `<recent_incidents days="${EVENT_DAYS}">\n${JSON.stringify(incidentRows, null, 1)}\n</recent_incidents>\n\n<recent_deploys days="${EVENT_DAYS}">\n${JSON.stringify(deployRows, null, 1)}\n</recent_deploys>`;
  const ids = [...incidents.map((incident) => `i:${incident.id}:${incident.status}`), ...scopedDeploys.map((deploy) => `d:${deploy.id}`), ...findings.map((finding) => `f:${finding.id}:${finding.severity}`)];
  return { text, ids };
}

async function compute(analysis: PeriodicAnalysis, projectId: string, item: PeriodicItem, now: number): Promise<Computed> {
  const scope = (resourceId: string) => resourceInScope(item, resourceId);
  let digest: Digest;
  let window: PeriodicWindow;
  if (analysis === 'forecast') {
    const report = await forecastReport(projectId, now);
    digest = forecastDigest(report, scope);
    window = { from: report.at - HISTORY_DAYS * DAY_MS, to: report.at };
  } else {
    const model = await systemModel(projectId);
    if (analysis === 'system') digest = systemDigest(model, scope);
    else digest = whatifDigest(model, await entryProfiles(model, model.at), now, scope);
    window = { from: Math.min(model.at, now) - HISTORY_DAYS * DAY_MS, to: model.at };
  }
  const events = await eventsBlock(projectId, now - EVENT_DAYS * DAY_MS, scope);
  return { digest, window, fingerprint: fingerprint({ analysis, signature: digest.signature, events: events.ids }), events: events.text };
}

async function lastFingerprint(analysis: PeriodicAnalysis, projectId: string): Promise<string | null> {
  const row = await prisma.analysis.findFirst({ where: { ...whereFor(analysis, projectId), status: 'SUCCEEDED' }, orderBy: { createdAt: 'desc' }, select: { input: true } });
  const input = (row?.input ?? null) as { fingerprint?: unknown } | null;
  return typeof input?.fingerprint === 'string' ? input.fingerprint : null;
}

const RISK_SEVERITY: Record<Risk, Severity> = { low: 'INFO', medium: 'INFO', high: 'WARN', critical: 'CRIT' };

const NOTIFY_TITLE: Record<PeriodicAnalysis, string> = { system: 'notif.assessment.system', forecast: 'notif.assessment.forecast', whatif: 'notif.assessment.whatif' };

async function announce(analysis: PeriodicAnalysis, projectId: string, analysisId: string, assessment: Assessment, item: PeriodicItem): Promise<void> {
  if (!shouldNotify(assessment.risk, item.notifyRisk)) return;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } });
  if (!project) return;
  await notify({
    projectId,
    kind: 'assistant.review',
    severity: RISK_SEVERITY[assessment.risk],
    titleKey: NOTIFY_TITLE[analysis],
    bodyKey: 'notif.review.body',
    params: { risk: assessment.risk, summary: assessment.summary.slice(0, 400) },
    link: `/p/${project.slug}/insights?tab=analyses&a=${analysisId}`,
    analysisId,
  });
}

export type PeriodicStart = { id: string } | { skipped: 'unchanged' | 'empty' } | { error: string };

export async function startPeriodic(input: { analysis: PeriodicAnalysis; projectId: string; trigger: 'review' | 'manual'; userId?: string | null; now?: number; wait?: boolean }): Promise<PeriodicStart> {
  const now = input.now ?? Date.now();
  const settings = await assistantSettings();
  const item = settings.periodic[input.analysis];
  const { key } = await anthropicKey();
  if (!key) return { error: 'claudeAnalyses.error.noKey' };
  const running = await prisma.analysis.count({ where: { ...whereFor(input.analysis, input.projectId), status: 'RUNNING' } });
  if (running) return { error: 'claudeAnalyses.error.running' };
  const computed = await compute(input.analysis, input.projectId, item, now);
  if (!computed.digest.rows) {
    skipped.set(keyOf(input.analysis, input.projectId), now);
    return { skipped: 'empty' };
  }
  if (input.trigger === 'review' && item.skipUnchanged && (await lastFingerprint(input.analysis, input.projectId)) === computed.fingerprint) {
    skipped.set(keyOf(input.analysis, input.projectId), now);
    return { skipped: 'unchanged' };
  }
  const choice = resolveChoice(settings, await projectClaude(input.projectId), PERIODIC_PROCESS[input.analysis]);
  const record: PeriodicInputRecord = {
    effort: choice.effort,
    language: item.language,
    periodic: input.analysis,
    format: 'assessment',
    fingerprint: computed.fingerprint,
    window: computed.window,
    report: computed.digest.report,
  };
  const row = await prisma.analysis.create({
    data: {
      projectId: input.projectId,
      engine: 'api',
      model: choice.model,
      trigger: input.trigger,
      kind: PERIODIC_KIND[input.analysis],
      input: record as unknown as object,
      createdById: input.userId ?? null,
      createdAt: new Date(now),
    },
  });
  const work = execute(row.id, input.analysis, computed, record, choice.model, key, settings.fallbacks, settings.history, item, input.trigger);
  if (input.wait) await work;
  else void work;
  return { id: row.id };
}

async function execute(
  id: string,
  analysis: PeriodicAnalysis,
  computed: Computed,
  record: PeriodicInputRecord,
  model: string,
  apiKey: string,
  fallbacks: boolean,
  history: boolean,
  item: PeriodicItem,
  trigger: 'review' | 'manual',
): Promise<void> {
  try {
    const row = await prisma.analysis.findUnique({ where: { id }, select: { projectId: true } });
    if (!row) return;
    const context = [
      await buildContext({ projectId: row.projectId, history }),
      computed.events,
      `<computed_analysis kind="${analysis}" window_from="${new Date(computed.window.from).toISOString()}" window_to="${new Date(computed.window.to).toISOString()}">\n${JSON.stringify(record.report, null, 1)}\n</computed_analysis>`,
    ].join('\n\n');
    const instruction = `${ASSESSMENT_INSTRUCTIONS[analysis]}${history ? HISTORY_INSTRUCTION : ''}${assessmentLanguageInstruction(record.language)}`;
    const outcome = await structuredCall({
      target: { engine: 'api', apiKey, fallbacks },
      schema: assessmentSchema,
      jsonSchema: ASSESSMENT_JSON_SCHEMA,
      jsonShape: ASSESSMENT_JSON_SHAPE,
      context,
      instruction,
      model,
      effort: record.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no assessment.');
    const assessment = outcome.result;
    await prisma.analysis.update({
      where: { id },
      data: { status: 'SUCCEEDED', finishedAt: new Date(), summary: assessment.summary, actions: assessment as unknown as object, text: assessmentMarkdown(assessment), model: outcome.model ?? model },
    });
    if (trigger === 'review') await announce(analysis, row.projectId, id, assessment, item);
  } catch (error) {
    await prisma.analysis.update({ where: { id }, data: { status: 'FAILED', finishedAt: new Date(), error: describeError(error) } }).catch(() => undefined);
  }
}

async function usedToday(analysis: PeriodicAnalysis, now: number): Promise<number> {
  return prisma.analysis.count({ where: { ...whereFor(analysis), trigger: 'review', createdAt: { gte: new Date(startOfUtcDay(now)) } } });
}

async function lastRuns(analysis: PeriodicAnalysis, projectIds: string[]): Promise<Map<string, { at: number; running: boolean }>> {
  const out = new Map<string, { at: number; running: boolean }>();
  for (const projectId of projectIds) {
    const row = await prisma.analysis.findFirst({ where: whereFor(analysis, projectId), orderBy: { createdAt: 'desc' }, select: { createdAt: true, status: true } });
    if (row) out.set(projectId, { at: row.createdAt.getTime(), running: row.status === 'RUNNING' });
  }
  return out;
}

export async function periodicTick(now = Date.now()): Promise<void> {
  const settings = await assistantSettings();
  if (!PERIODIC_ANALYSES.some((analysis) => settings.periodic[analysis].enabled)) return;
  if (!(await anthropicKey()).key) return;
  const projects = await prisma.project.findMany({ where: { resources: { some: { enabled: true } } }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  if (!projects.length) return;
  const projectIds = projects.map((project) => project.id);
  const last = new Map<PeriodicAnalysis, Map<string, { at: number; running: boolean }>>();
  const used = {} as Record<PeriodicAnalysis, number>;
  for (const analysis of PERIODIC_ANALYSES) {
    last.set(analysis, settings.periodic[analysis].enabled ? await lastRuns(analysis, projectIds) : new Map());
    used[analysis] = settings.periodic[analysis].enabled ? await usedToday(analysis, now) : 0;
  }
  const plan = planPeriodicRuns({
    settings: settings.periodic,
    projectIds,
    usedToday: used,
    now,
    last: (analysis, projectId) => {
      const run = last.get(analysis)?.get(projectId) ?? null;
      const skip = skipped.get(keyOf(analysis, projectId)) ?? null;
      const checkedAt = Math.max(run?.at ?? Number.NEGATIVE_INFINITY, skip ?? Number.NEGATIVE_INFINITY);
      return { checkedAt: Number.isFinite(checkedAt) ? checkedAt : null, running: run?.running ?? false };
    },
  });
  for (const planned of plan) {
    try {
      await startPeriodic({ analysis: planned.analysis, projectId: planned.projectId, trigger: 'review', now, wait: true });
    } catch {
      skipped.set(keyOf(planned.analysis, planned.projectId), now);
    }
  }
}

export interface AssessmentView {
  id: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  trigger: string;
  model: string | null;
  effort: string | null;
  language: string | null;
  assessment: Assessment | null;
  text: string | null;
  error: string | null;
  window: PeriodicWindow | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface AssessmentState {
  analysis: PeriodicAnalysis;
  latest: AssessmentView | null;
  current: AssessmentView | null;
  schedule: { enabled: boolean; everyHours: number; nextAt: number | null; used: number; limit: number; left: number; hasKey: boolean; inScope: boolean; model: string; effort: Effort };
}

function viewOf(row: { id: string; status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'; trigger: string; model: string | null; input: unknown; actions: unknown; text: string | null; error: string | null; createdAt: Date; finishedAt: Date | null }): AssessmentView {
  const input = (row.input ?? {}) as { effort?: unknown; language?: unknown; window?: { from?: unknown; to?: unknown } };
  const parsed = assessmentSchema.safeParse(row.actions);
  const window = input.window && typeof input.window.from === 'number' && typeof input.window.to === 'number' ? { from: input.window.from, to: input.window.to } : null;
  return {
    id: row.id,
    status: row.status,
    trigger: row.trigger,
    model: row.model,
    effort: typeof input.effort === 'string' ? input.effort : null,
    language: typeof input.language === 'string' ? input.language : null,
    assessment: parsed.success ? parsed.data : null,
    text: row.text,
    error: row.error,
    window,
    createdAt: row.createdAt.getTime(),
    finishedAt: row.finishedAt?.getTime() ?? null,
  };
}

export async function assessmentState(projectId: string, analysis: PeriodicAnalysis, now = Date.now()): Promise<AssessmentState> {
  const [settings, key, rows, used] = await Promise.all([
    assistantSettings(),
    anthropicKey(),
    prisma.analysis.findMany({
      where: whereFor(analysis, projectId),
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, status: true, trigger: true, model: true, input: true, actions: true, text: true, error: true, createdAt: true, finishedAt: true },
    }),
    usedToday(analysis, now),
  ]);
  const item: PeriodicItem = settings.periodic[analysis];
  const succeeded = rows.find((row) => row.status === 'SUCCEEDED') ?? null;
  const newest = rows[0] ?? null;
  const choice = resolveChoice(settings, await projectClaude(projectId), PERIODIC_PROCESS[analysis]);
  const skip = skipped.get(keyOf(analysis, projectId)) ?? null;
  const lastAt = Math.max(newest?.createdAt.getTime() ?? Number.NEGATIVE_INFINITY, skip ?? Number.NEGATIVE_INFINITY);
  const scoped = !item.projectIds.length || item.projectIds.includes(projectId);
  return {
    analysis,
    latest: succeeded ? viewOf(succeeded) : null,
    current: newest && newest.id !== succeeded?.id ? viewOf(newest) : null,
    schedule: {
      enabled: item.enabled,
      everyHours: item.everyHours,
      nextAt: item.enabled && scoped ? nextRunAt(Number.isFinite(lastAt) ? lastAt : null, item.everyHours, now) : null,
      used,
      limit: item.dailyLimit,
      left: budgetLeft(used, item.dailyLimit),
      hasKey: Boolean(key.key),
      inScope: scoped,
      model: choice.model,
      effort: choice.effort,
    },
  };
}

export interface PeriodicUsage {
  analysis: PeriodicAnalysis;
  used: number;
  lastAt: number | null;
  lastStatus: string | null;
}

export async function periodicUsage(now = Date.now()): Promise<PeriodicUsage[]> {
  return Promise.all(
    PERIODIC_ANALYSES.map(async (analysis) => {
      const [used, last] = await Promise.all([usedToday(analysis, now), prisma.analysis.findFirst({ where: whereFor(analysis), orderBy: { createdAt: 'desc' }, select: { createdAt: true, status: true } })]);
      return { analysis, used, lastAt: last?.createdAt.getTime() ?? null, lastStatus: last?.status ?? null };
    }),
  );
}
