import type { FlowDefinition } from '@/core/deployflow/model';
import type { ReleaseNames } from '@/core/deployflow/preflight';
import { orderedDeploySteps, preflight } from '@/core/deployflow/preflight';
import type { ScheduleInput, ScheduleMode, ScheduleResult } from '@/core/deployflow/schedule';
import { dueDecision, nextRunOf, scheduleInputSchema, scheduleResultOf } from '@/core/deployflow/schedule';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE, isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { linkFacts, preflightFacts, usesOf } from './facts';
import { FlowError, definitionOf } from './flows';
import { advanceRun, startFlowRun } from './runner';

export interface ScheduleRow {
  id: string;
  name: string;
  mode: ScheduleMode;
  flowId: string | null;
  flowName: string | null;
  selection: string[];
  linkIds: string[];
  targets: string[];
  verify: boolean;
  cron: string | null;
  runAt: number | null;
  timeZone: string;
  enabled: boolean;
  skipIfIncident: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastRunId: string | null;
  lastResult: ScheduleResult | null;
}

export async function listSchedules(projectId: string): Promise<ScheduleRow[]> {
  const rows = await prisma.deploySchedule.findMany({ where: { projectId }, orderBy: [{ enabled: 'desc' }, { nextRunAt: 'asc' }, { name: 'asc' }], include: { flow: { select: { name: true } } } });
  const linkIds = [...new Set(rows.flatMap((row) => row.linkIds))];
  const links = linkIds.length ? await prisma.repoLink.findMany({ where: { id: { in: linkIds }, projectId }, select: { id: true, resource: { select: { name: true } } } }) : [];
  const nameOf = new Map(links.map((link) => [link.id, link.resource.name]));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    mode: row.flowId ? 'flow' : 'project',
    flowId: row.flowId,
    flowName: row.flow?.name ?? null,
    selection: row.selection,
    linkIds: row.linkIds,
    targets: row.linkIds.map((id) => nameOf.get(id)).filter((name): name is string => Boolean(name)),
    verify: row.verify,
    cron: row.cron,
    runAt: row.runAt?.getTime() ?? null,
    timeZone: row.timeZone,
    enabled: row.enabled,
    skipIfIncident: row.skipIfIncident,
    nextRunAt: row.nextRunAt?.getTime() ?? null,
    lastRunAt: row.lastRunAt?.getTime() ?? null,
    lastRunId: row.lastRunId,
    lastResult: scheduleResultOf(row.lastResult),
  }));
}

export async function saveSchedule(projectId: string, id: string | null, raw: unknown, userId: string | null, now = Date.now()): Promise<{ id: string; name: string; nextRunAt: number | null }> {
  const parsed = scheduleInputSchema.safeParse(raw);
  if (!parsed.success) throw new FlowError(parsed.error.issues[0]?.message.startsWith('deployflow.') ? parsed.error.issues[0].message : 'deployflow.schedule.error.invalid');
  const input: ScheduleInput = parsed.data;
  const existing = id ? await prisma.deploySchedule.findFirst({ where: { id, projectId } }) : null;
  if (id && !existing) throw new FlowError('deployflow.schedule.error.missing');
  let flowId: string | null = null;
  let selection: string[] = [];
  let linkIds: string[] = [];
  if (input.mode === 'flow') {
    const flow = await prisma.deployFlow.findFirst({ where: { id: input.flowId as string, projectId }, select: { id: true, definition: true } });
    const definition = flow ? definitionOf(flow.definition) : null;
    if (!flow || !definition) throw new FlowError('deployflow.schedule.error.flow');
    const known = new Set(definition.steps.map((step) => step.id));
    selection = [...new Set(input.selection)].filter((step) => known.has(step));
    if (selection.length === definition.steps.length) selection = [];
    flowId = flow.id;
  } else {
    const found = await prisma.repoLink.findMany({ where: { id: { in: input.linkIds }, projectId }, select: { id: true } });
    const valid = new Set(found.map((link) => link.id));
    linkIds = [...new Set(input.linkIds)].filter((link) => valid.has(link));
    if (!linkIds.length) throw new FlowError('deployflow.schedule.error.links');
  }
  const cron = input.timing === 'cron' ? input.cron : null;
  const runAt = input.timing === 'once' ? input.runAt : null;
  if (runAt !== null && runAt <= now && (!existing || existing.runAt?.getTime() !== runAt)) throw new FlowError('deployflow.schedule.error.past');
  const lastRunAt = existing?.lastRunAt?.getTime() ?? null;
  const nextRunAt = nextRunOf({ cron, runAt, timeZone: input.timeZone, enabled: input.enabled, lastRunAt: runAt !== existing?.runAt?.getTime() ? null : lastRunAt }, now);
  const data = {
    name: input.name,
    flowId,
    selection,
    linkIds,
    verify: input.verify,
    cron,
    runAt: runAt === null ? null : new Date(runAt),
    timeZone: input.timeZone,
    enabled: input.enabled,
    skipIfIncident: input.skipIfIncident,
    nextRunAt: nextRunAt === null ? null : new Date(nextRunAt),
  };
  const saved = existing ? await prisma.deploySchedule.update({ where: { id: existing.id }, data }) : await prisma.deploySchedule.create({ data: { ...data, projectId, createdById: userId } });
  return { id: saved.id, name: saved.name, nextRunAt };
}

export async function deleteSchedule(projectId: string, id: string): Promise<{ name: string } | null> {
  const row = await prisma.deploySchedule.findFirst({ where: { id, projectId }, select: { id: true, name: true } });
  if (!row) return null;
  await prisma.deploySchedule.delete({ where: { id: row.id } });
  return { name: row.name };
}

export function releaseNames(locale: Locale): ReleaseNames {
  return {
    deploy: (resource) => translateDynamic(locale, 'deployflow.auto.deploy', { resource }, `Deploy ${resource}`),
    verify: (resource) => translateDynamic(locale, 'deployflow.auto.verify', { resource }, `Verify ${resource}`),
  };
}

export async function projectReleaseDefinition(projectId: string, linkIds: readonly string[], verify: boolean, locale: Locale = DEFAULT_LOCALE): Promise<FlowDefinition | null> {
  const [links, uses] = await Promise.all([linkFacts(projectId, linkIds), usesOf(projectId)]);
  const ordered = linkIds.map((id) => links.find((link) => link.id === id)).filter((link): link is NonNullable<typeof link> => Boolean(link));
  if (!ordered.length) return null;
  return { steps: orderedDeploySteps(ordered, uses, verify, releaseNames(locale)), parallel: 4, rollbackOnFailure: false };
}

export interface ScheduleDeps {
  start: typeof startFlowRun;
  advance: typeof advanceRun;
  notify: typeof notify;
}

const defaults: ScheduleDeps = { start: startFlowRun, advance: advanceRun, notify };

type Fired = { result: ScheduleResult; runId: string | null; detail: string | null };

async function fire(schedule: { id: string; projectId: string; name: string; flowId: string | null; selection: string[]; linkIds: string[]; verify: boolean; skipIfIncident: boolean; createdById: string | null }, now: number, deps: ScheduleDeps): Promise<Fired> {
  let definition: FlowDefinition | null = null;
  if (schedule.flowId) {
    const flow = await prisma.deployFlow.findFirst({ where: { id: schedule.flowId, projectId: schedule.projectId }, select: { definition: true } });
    definition = flow ? definitionOf(flow.definition) : null;
  } else {
    const owner = schedule.createdById ? await prisma.user.findUnique({ where: { id: schedule.createdById }, select: { locale: true } }) : null;
    definition = await projectReleaseDefinition(schedule.projectId, schedule.linkIds, schedule.verify, isLocale(owner?.locale) ? owner.locale : DEFAULT_LOCALE);
  }
  if (!definition) return { result: 'blocked', runId: null, detail: 'deployflow.error.missing' };
  const busy = await prisma.deployFlowRun.findFirst({ where: { status: 'running', OR: [{ scheduleId: schedule.id }, ...(schedule.flowId ? [{ flowId: schedule.flowId }] : [])] }, select: { id: true } });
  if (busy) return { result: 'skippedBusy', runId: busy.id, detail: null };
  if (schedule.skipIfIncident) {
    const checked = preflight(definition, await preflightFacts(schedule.projectId, now), schedule.flowId ? schedule.selection : []);
    const incident = checked.issues.find((issue) => issue.key === 'deployflow.preflight.openIncident');
    if (incident) return { result: 'skippedIncident', runId: null, detail: String(incident.params?.resource ?? '') };
  }
  try {
    const started = await deps.start(
      schedule.projectId,
      schedule.flowId
        ? { flowId: schedule.flowId, selection: schedule.selection, trigger: 'schedule', scheduleId: schedule.id, userId: schedule.createdById, acceptWarnings: true }
        : { definition, name: schedule.name, selection: [], trigger: 'schedule', scheduleId: schedule.id, userId: schedule.createdById, acceptWarnings: true },
      now,
    );
    return { result: 'running', runId: started.id, detail: null };
  } catch (error) {
    if (error instanceof FlowError) return { result: error.key === 'deployflow.error.busy' ? 'skippedBusy' : 'blocked', runId: null, detail: error.detail ?? error.key };
    return { result: 'error', runId: null, detail: describeError(error).slice(0, 300) };
  }
}

export async function deployScheduleTick(now = Date.now(), deps: ScheduleDeps = defaults): Promise<number> {
  const due = await prisma.deploySchedule.findMany({ where: { enabled: true, nextRunAt: { lte: new Date(now) } }, orderBy: { nextRunAt: 'asc' }, take: 20 });
  let fired = 0;
  for (const schedule of due) {
    const scheduledAt = schedule.nextRunAt as Date;
    const decision = dueDecision(scheduledAt.getTime(), now);
    if (!decision) continue;
    const once = schedule.cron === null;
    const following = once ? null : nextRunOf({ cron: schedule.cron, runAt: null, timeZone: schedule.timeZone, enabled: true, lastRunAt: now }, now);
    const claimed = await prisma.deploySchedule.updateMany({
      where: { id: schedule.id, enabled: true, nextRunAt: scheduledAt },
      data: { nextRunAt: following === null ? null : new Date(following), lastRunAt: new Date(now), ...(once ? { enabled: false } : {}) },
    });
    if (claimed.count !== 1) continue;
    const outcome: Fired = decision.kind === 'missed' ? { result: 'missed', runId: null, detail: null } : await fire(schedule, now, deps);
    await prisma.deploySchedule.update({ where: { id: schedule.id }, data: { lastResult: outcome.result, ...(outcome.result === 'running' ? { lastRunId: outcome.runId } : {}) } });
    await audit('deployflow.schedule.fired', { schedule: schedule.name, result: outcome.result, run: outcome.runId, detail: outcome.detail, scheduledAt: scheduledAt.toISOString() }, { projectId: schedule.projectId, userId: null });
    if (outcome.result === 'running' && outcome.runId) {
      fired += 1;
      await deps.advance(outcome.runId, now).catch((error: unknown) => console.error(`[wizmoni] scheduled deploy ${schedule.id}: ${describeError(error)}`));
    } else {
      const project = await prisma.project.findUnique({ where: { id: schedule.projectId }, select: { slug: true } });
      await deps
        .notify({
          projectId: schedule.projectId,
          kind: 'delivery.failed',
          severity: outcome.result === 'blocked' || outcome.result === 'error' ? 'WARN' : 'INFO',
          titleKey: `deployflow.schedule.notify.${outcome.result}`,
          params: { schedule: schedule.name, detail: outcome.detail ?? '' },
          link: project ? `/p/${project.slug}/delivery?tab=flows` : undefined,
        })
        .catch(() => undefined);
    }
  }
  return fired;
}
