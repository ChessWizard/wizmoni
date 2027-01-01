import type { ChaosExperiment, ChaosRun, Finding, Prisma } from '@prisma/client';
import type { Condition, EndReason, ExpectationResult, Fault, Observation, Phases, Rollback, RunPlan, RunResult, RunStatus, Verdict } from '@/core/planning/chaos';
import {
  BASELINE_MIN,
  ChaosError,
  breachedGuardrail,
  holdUntil,
  judgeExpectation,
  observe,
  readCondition,
  readFault,
  readRollback,
  recoveryOf,
  retryDue,
  seriesKey,
  verdictOf,
  watchList,
} from '@/core/planning/chaos';
import type { PlanningSettings, Sample } from '@/core/planning/forecast';
import { retentionCutoff } from '@/core/metrics/tiers';
import type { ResourceKind } from '@/core/resources/kinds';
import { canScale, runsOnPlatform } from '@/core/resources/kinds';
import { blastRadius } from '@/core/system/model';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import type { Hold } from '@/services/incidents/suppress';
import { addSuppressor } from '@/services/incidents/suppress';
import { clearScope, reconcileScope } from '@/services/insights/findings';
import { stateOf } from '@/services/live/views';
import { readWindow, recentFrames } from '@/services/metrics/store';
import { scaleWorker } from '@/services/platforms/workers';
import { retentionSettings } from '@/services/settings/settings';
import { systemModel } from '@/services/system/model';
import { planningSettings, savePlanningSettings } from './forecast';

export { ChaosError };

const ACTIVE: RunStatus[] = ['running', 'recovering'];
const ROLLBACK_ALARM_AFTER = 3;

export interface ExperimentRow {
  id: string;
  name: string;
  targetId: string;
  targetName: string | null;
  targetKind: ResourceKind | null;
  hypothesis: string;
  fault: Fault | null;
  durationMin: number;
  recoveryMin: number;
  expectations: Condition[];
  guardrails: Condition[];
  quietAlerts: boolean;
  runs: number;
  lastRun: RunRow | null;
  updatedAt: number;
}

export interface RunRow {
  id: string;
  experimentId: string;
  experimentName: string;
  targetId: string;
  targetName: string;
  fault: Fault;
  status: RunStatus;
  verdict: Verdict | null;
  endReason: EndReason | null;
  startedAt: number;
  endsAt: number;
  endedAt: number | null;
  recoveredAt: number | null;
  finishedAt: number | null;
  rollback: Rollback;
  abortDetail: string | null;
}

export interface RunDetail {
  run: RunRow;
  plan: RunPlan;
  phases: Phases;
  observations: Observation[];
  expectations: ExpectationResult[];
  result: RunResult | null;
  series: Record<string, Sample[]>;
  bucketSec: number;
}

function planOf(run: Pick<ChaosRun, 'plan'>): RunPlan {
  return run.plan as unknown as RunPlan;
}

function runRow(run: ChaosRun): RunRow {
  const plan = planOf(run);
  return {
    id: run.id,
    experimentId: run.experimentId,
    experimentName: plan.experimentName,
    targetId: run.targetId,
    targetName: plan.targetName,
    fault: plan.fault,
    status: run.status as RunStatus,
    verdict: (run.verdict as Verdict | null) ?? null,
    endReason: (run.endReason as EndReason | null) ?? null,
    startedAt: run.startedAt.getTime(),
    endsAt: run.endsAt.getTime(),
    endedAt: run.endedAt?.getTime() ?? null,
    recoveredAt: run.recoveredAt?.getTime() ?? null,
    finishedAt: run.finishedAt?.getTime() ?? null,
    rollback: readRollback(run.rollback),
    abortDetail: run.abortDetail,
  };
}

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

export async function experimentRows(projectId: string): Promise<ExperimentRow[]> {
  const [experiments, resources] = await Promise.all([
    prisma.chaosExperiment.findMany({ where: { projectId }, orderBy: { name: 'asc' }, include: { runs: { orderBy: { startedAt: 'desc' }, take: 1 }, _count: { select: { runs: true } } } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true } }),
  ]);
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  return experiments.map((experiment) => ({
    id: experiment.id,
    name: experiment.name,
    targetId: experiment.targetId,
    targetName: byId.get(experiment.targetId)?.name ?? null,
    targetKind: (byId.get(experiment.targetId)?.kind as ResourceKind | undefined) ?? null,
    hypothesis: experiment.hypothesis,
    fault: readFault(experiment.fault),
    durationMin: experiment.durationMin,
    recoveryMin: experiment.recoveryMin,
    expectations: readCondition(experiment.expectations),
    guardrails: readCondition(experiment.guardrails),
    quietAlerts: experiment.quietAlerts,
    runs: experiment._count.runs,
    lastRun: experiment.runs[0] ? runRow(experiment.runs[0]) : null,
    updatedAt: experiment.updatedAt.getTime(),
  }));
}

export async function runRows(projectId: string, take = 50): Promise<RunRow[]> {
  const runs = await prisma.chaosRun.findMany({ where: { projectId }, orderBy: { startedAt: 'desc' }, take });
  return runs.map(runRow);
}

export async function activeRun(projectId: string): Promise<RunRow | null> {
  const run = await prisma.chaosRun.findFirst({ where: { projectId, status: { in: ACTIVE } }, orderBy: { startedAt: 'desc' } });
  return run ? runRow(run) : null;
}

export async function lastRunsByTarget(projectId: string): Promise<Map<string, { id: string; at: number; verdict: Verdict | null }>> {
  const runs = await prisma.chaosRun.findMany({ where: { projectId, status: 'completed', endReason: { not: 'inject-failed' } }, orderBy: { startedAt: 'desc' }, select: { id: true, targetId: true, startedAt: true, verdict: true }, take: 500 });
  const out = new Map<string, { id: string; at: number; verdict: Verdict | null }>();
  for (const run of runs) if (!out.has(run.targetId)) out.set(run.targetId, { id: run.id, at: run.startedAt.getTime(), verdict: (run.verdict as Verdict | null) ?? null });
  return out;
}

async function platformOf(resourceId: string): Promise<{ platform: string | null; count: number | null; scalingMode: string | null }> {
  const resource = await prisma.resource.findUnique({ where: { id: resourceId }, select: { config: true } });
  const platform = (resource?.config as { platform?: unknown } | null)?.platform;
  const state = await stateOf(resourceId);
  const derived = state.derived as { instances?: number | null; platformInfo?: { manualInstances?: number | null; instances?: number | null; scalingMode?: string | null } } | null;
  const info = derived?.platformInfo;
  return { platform: typeof platform === 'string' ? platform : null, count: info?.manualInstances ?? derived?.instances ?? info?.instances ?? null, scalingMode: info?.scalingMode ?? null };
}

async function validateExperiment(projectId: string, input: { targetId: string; fault: Fault; expectations: Condition[]; guardrails: Condition[] }): Promise<void> {
  const ids = [...new Set([input.targetId, ...input.expectations.map((item) => item.resourceId), ...input.guardrails.map((item) => item.resourceId)])];
  const found = await prisma.resource.findMany({ where: { projectId, id: { in: ids } }, select: { id: true, kind: true, config: true } });
  if (found.length !== ids.length) throw new ChaosError('chaos.error.resource');
  const target = found.find((resource) => resource.id === input.targetId);
  if (!target) throw new ChaosError('chaos.error.target');
  if (input.fault.type === 'scale') {
    if (!runsOnPlatform(target.kind)) throw new ChaosError('chaos.error.scaleKind');
    if (!canScale((target.config as { platform?: string }).platform)) throw new ChaosError('chaos.error.noPlatform');
  }
}

export async function saveExperiment(projectId: string, id: string | null, input: { name: string; targetId: string; hypothesis: string; fault: Fault; durationMin: number; recoveryMin: number; expectations: Condition[]; guardrails: Condition[]; quietAlerts: boolean }): Promise<ChaosExperiment> {
  await validateExperiment(projectId, input);
  const data = {
    name: input.name,
    targetId: input.targetId,
    hypothesis: input.hypothesis,
    fault: json(input.fault),
    durationMin: input.durationMin,
    recoveryMin: input.recoveryMin,
    expectations: json(input.expectations),
    guardrails: json(input.guardrails),
    quietAlerts: input.quietAlerts,
  };
  if (!id) return prisma.chaosExperiment.create({ data: { projectId, ...data } });
  const existing = await prisma.chaosExperiment.findFirst({ where: { id, projectId }, select: { id: true } });
  if (!existing) throw new ChaosError('chaos.error.missing');
  return prisma.chaosExperiment.update({ where: { id }, data });
}

export async function deleteExperiment(projectId: string, id: string): Promise<boolean> {
  const busy = await prisma.chaosRun.findFirst({ where: { projectId, experimentId: id, status: { in: ACTIVE } }, select: { id: true } });
  if (busy) throw new ChaosError('chaos.error.busy');
  const result = await prisma.chaosExperiment.deleteMany({ where: { id, projectId } });
  return result.count > 0;
}

export async function setChaosEnabled(projectId: string, enabled: boolean, userId: string | null): Promise<PlanningSettings> {
  if (!enabled && (await activeRun(projectId))) throw new ChaosError('chaos.error.busy');
  return savePlanningSettings(projectId, enabled ? { chaosEnabled: true, chaosEnabledAt: Date.now(), chaosEnabledBy: userId } : { chaosEnabled: false, chaosEnabledAt: null, chaosEnabledBy: null });
}

export async function startRun(projectId: string, experimentId: string, userId: string | null, now = Date.now()): Promise<RunRow> {
  const settings = await planningSettings(projectId);
  if (!settings.chaosEnabled) throw new ChaosError('chaos.error.disabled');
  const experiment = await prisma.chaosExperiment.findFirst({ where: { id: experimentId, projectId } });
  if (!experiment) throw new ChaosError('chaos.error.missing');
  const fault = readFault(experiment.fault);
  if (!fault) throw new ChaosError('chaos.error.missing');
  const expectations = readCondition(experiment.expectations);
  const guardrails = readCondition(experiment.guardrails);
  await validateExperiment(projectId, { targetId: experiment.targetId, fault, expectations, guardrails });
  if (await activeRun(projectId)) throw new ChaosError('chaos.error.busy');
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true } });
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  const target = resources.find((resource) => resource.id === experiment.targetId);
  if (!target) throw new ChaosError('chaos.error.target');
  let previous: number | null = null;
  if (fault.type === 'scale') {
    const platform = await platformOf(target.id);
    if (platform.platform === 'cloud_run_service' ? platform.scalingMode !== 'MANUAL' : platform.scalingMode === 'AUTOMATIC') throw new ChaosError('chaos.error.autoscaled');
    if (platform.count === null) throw new ChaosError('chaos.error.unknownCount');
    if (fault.instances >= platform.count) throw new ChaosError('chaos.error.notFewer');
    previous = platform.count;
  }
  const model = await systemModel(projectId).catch(() => null);
  const radius = model ? blastRadius(model, target.id) : [];
  const affected = [{ id: target.id, name: target.name, kind: target.kind as ResourceKind }, ...radius.map((item) => ({ id: item.nodeId, name: item.name, kind: item.kind }))];
  const plan: RunPlan = {
    experimentName: experiment.name,
    hypothesis: experiment.hypothesis,
    targetName: target.name,
    targetKind: target.kind as ResourceKind,
    fault,
    durationMin: experiment.durationMin,
    recoveryMin: experiment.recoveryMin,
    expectations,
    guardrails,
    quietAlerts: experiment.quietAlerts,
    affected: affected.map((item) => item.id),
    watch: watchList(target.id, affected, [...expectations, ...guardrails], names),
  };
  const rollback: Rollback = { needed: fault.type === 'scale', previous, field: null, attempts: 0, doneAt: null, error: null, lastAttemptAt: null };
  const run = await prisma.chaosRun.create({
    data: { experimentId, projectId, targetId: target.id, status: 'running', plan: json(plan), startedAt: new Date(now), endsAt: new Date(now + experiment.durationMin * 60_000), rollback: json(rollback), startedById: userId },
  });
  invalidateHolds(projectId);
  if (fault.type === 'scale') {
    try {
      const outcome = await scaleWorker(target.id, fault.instances);
      const reported = typeof outcome.previous === 'number' ? outcome.previous : null;
      const field = typeof outcome.field === 'string' ? outcome.field : null;
      await prisma.chaosRun.update({ where: { id: run.id }, data: { rollback: json({ ...rollback, previous: reported ?? previous, field }) } });
    } catch (error) {
      await prisma.chaosRun.update({
        where: { id: run.id },
        data: {
          status: 'completed',
          verdict: 'aborted',
          endReason: 'inject-failed',
          endedAt: new Date(),
          finishedAt: new Date(),
          abortDetail: describeError(error).slice(0, 500),
          rollback: json({ ...rollback, needed: false }),
          result: json({ observations: [], expectations: [], recoveredAt: null, recoverySec: null, verdict: 'aborted', reasons: ['chaos.reason.inject-failed'] } satisfies RunResult),
        },
      });
      invalidateHolds(projectId);
      await audit('chaos.failedToStart', { runId: run.id, experiment: experiment.name, target: target.name, error: describeError(error).slice(0, 300) }, { projectId, userId });
      throw new ChaosError('chaos.error.inject');
    }
  }
  await audit('chaos.started', { runId: run.id, experiment: experiment.name, target: target.name, fault: fault.type, instances: fault.type === 'scale' ? fault.instances : null, previous, durationMin: experiment.durationMin }, { projectId, userId });
  return runRow(await prisma.chaosRun.findUniqueOrThrow({ where: { id: run.id } }));
}

async function rollbackScope(run: ChaosRun): Promise<{ projectSlug: string; resourceName: string; resourceId: string | null }> {
  const [project, resource] = await Promise.all([prisma.project.findUnique({ where: { id: run.projectId }, select: { slug: true } }), prisma.resource.findUnique({ where: { id: run.targetId }, select: { id: true, name: true } })]);
  return { projectSlug: project?.slug ?? '', resourceName: resource?.name ?? planOf(run).targetName, resourceId: resource?.id ?? null };
}

async function attemptRollback(run: ChaosRun, now: number): Promise<Rollback> {
  const rollback = readRollback(run.rollback);
  if (!retryDue(rollback, now) || rollback.previous === null) return rollback;
  const exists = await prisma.resource.findUnique({ where: { id: run.targetId }, select: { id: true } });
  let next: Rollback;
  if (!exists) next = { ...rollback, attempts: rollback.attempts + 1, lastAttemptAt: now, error: 'target-removed' };
  else {
    try {
      await scaleWorker(run.targetId, rollback.previous);
      next = { ...rollback, attempts: rollback.attempts + 1, lastAttemptAt: now, doneAt: now, error: null };
    } catch (error) {
      next = { ...rollback, attempts: rollback.attempts + 1, lastAttemptAt: now, error: describeError(error).slice(0, 500) };
    }
  }
  await prisma.chaosRun.update({ where: { id: run.id }, data: { rollback: json(next) } });
  const scope = await rollbackScope(run);
  const scopeKey = `chaos:${run.id}`;
  if (next.doneAt !== null) {
    await audit('chaos.rolledBack', { runId: run.id, instances: next.previous, attempts: next.attempts }, { projectId: run.projectId });
    if (rollback.attempts >= ROLLBACK_ALARM_AFTER) await clearScope({ projectId: run.projectId, projectSlug: scope.projectSlug, source: 'chaos', scopeKey, resourceId: scope.resourceId, resourceName: scope.resourceName });
  } else if (next.attempts >= ROLLBACK_ALARM_AFTER) {
    await reconcileScope({
      projectId: run.projectId,
      projectSlug: scope.projectSlug,
      source: 'chaos',
      scopeKey,
      resourceId: scope.resourceId,
      resourceName: scope.resourceName,
      hits: [{ ruleKey: 'chaos.rollbackFailed', subject: run.id, severity: 'CRIT', params: { target: planOf(run).targetName, instances: next.previous ?? 0, experiment: planOf(run).experimentName }, evidence: { runId: run.id, error: next.error, attempts: next.attempts } }],
    });
  }
  return next;
}

async function endFault(run: ChaosRun, reason: EndReason, now: number, detail: string | null, userId: string | null = null): Promise<ChaosRun> {
  const updated = await prisma.chaosRun.update({ where: { id: run.id }, data: { status: 'recovering', endedAt: new Date(now), endReason: reason, abortDetail: detail?.slice(0, 500) ?? null } });
  invalidateHolds(run.projectId);
  await audit('chaos.ended', { runId: run.id, reason, detail }, { projectId: run.projectId, userId });
  await attemptRollback(updated, now);
  return prisma.chaosRun.findUniqueOrThrow({ where: { id: run.id } });
}

export async function stopRun(projectId: string, runId: string, userId: string | null, now = Date.now()): Promise<RunRow | null> {
  const run = await prisma.chaosRun.findFirst({ where: { id: runId, projectId } });
  if (!run) return null;
  if (run.status !== 'running') return runRow(run);
  return runRow(await endFault(run, 'stopped', now, null, userId));
}

export async function confirmRestored(projectId: string, runId: string, userId: string | null, now = Date.now()): Promise<RunRow | null> {
  const run = await prisma.chaosRun.findFirst({ where: { id: runId, projectId } });
  if (!run) return null;
  const rollback = readRollback(run.rollback);
  if (!rollback.needed || rollback.doneAt !== null || run.status === 'running') return runRow(run);
  const saved = await prisma.chaosRun.update({ where: { id: run.id }, data: { rollback: json({ ...rollback, doneAt: now, error: null }) } });
  const scope = await rollbackScope(run);
  await clearScope({ projectId, projectSlug: scope.projectSlug, source: 'chaos', scopeKey: `chaos:${run.id}`, resourceId: scope.resourceId, resourceName: scope.resourceName });
  await audit('chaos.restoredByHand', { runId: run.id, instances: rollback.previous }, { projectId, userId });
  return runRow(saved);
}

async function tierFor(from: number, now: number): Promise<{ tier: 'raw' | '1m'; bucketSec: number }> {
  const cutoff = retentionCutoff(await retentionSettings(), 'raw', now);
  return cutoff === null || from >= cutoff ? { tier: 'raw', bucketSec: 30 } : { tier: '1m', bucketSec: 60 };
}

async function readSeries(plan: RunPlan, from: number, to: number, now: number): Promise<{ series: Record<string, Sample[]>; bucketSec: number }> {
  const { tier, bucketSec } = await tierFor(from, now);
  const byResource = new Map<string, string[]>();
  for (const item of plan.watch) byResource.set(item.resourceId, [...(byResource.get(item.resourceId) ?? []), item.key]);
  const series: Record<string, Sample[]> = {};
  for (const [resourceId, keys] of byResource) {
    const read = await readWindow(resourceId, [...new Set(keys)], { from, to, tier, bucketSec });
    for (const key of keys) series[seriesKey(resourceId, key)] = (read.series[key] ?? []).map((point) => ({ at: point.at, value: point.avg }));
  }
  return { series, bucketSec };
}

function phasesOf(run: ChaosRun, now: number): Phases {
  const faultAt = run.startedAt.getTime();
  const endedAt = run.endedAt?.getTime() ?? Math.min(now, run.endsAt.getTime());
  const deadline = endedAt + planOf(run).recoveryMin * 60_000;
  return { baselineFrom: faultAt - BASELINE_MIN * 60_000, faultAt, endedAt, until: run.finishedAt?.getTime() ?? Math.min(now, deadline) };
}

function evaluate(plan: RunPlan, series: Record<string, Sample[]>, phases: Phases, final: boolean): { observations: Observation[]; expectations: ExpectationResult[] } {
  const observations = plan.watch.map((item) => observe(item, series[seriesKey(item.resourceId, item.key)] ?? [], phases, final));
  const expectations = plan.expectations.map((condition) =>
    judgeExpectation(
      condition,
      (series[seriesKey(condition.resourceId, condition.key)] ?? []).filter((point) => point.at >= phases.faultAt && point.at < phases.endedAt),
    ),
  );
  return { observations, expectations };
}

async function finalize(run: ChaosRun, now: number, force: boolean): Promise<boolean> {
  const plan = planOf(run);
  const rollback = readRollback(run.rollback);
  if (rollback.needed && rollback.doneAt === null && rollback.error !== 'target-removed') return false;
  const phases = phasesOf(run, now);
  const deadline = phases.endedAt + plan.recoveryMin * 60_000;
  const { series } = await readSeries(plan, phases.baselineFrom, Math.min(now, deadline), now);
  const final = force || now >= deadline;
  const { observations, expectations } = evaluate(plan, series, { ...phases, until: Math.min(now, deadline) }, final);
  const recovery = recoveryOf(observations, phases.endedAt);
  if (!recovery.complete && !final) return false;
  const tracked = observations.some((item) => item.baseline !== null);
  const outcome = verdictOf({ endReason: (run.endReason as EndReason | null) ?? 'elapsed', expectations, recovered: recovery.complete, recoveryTracked: tracked });
  const result: RunResult = { observations, expectations, recoveredAt: recovery.recoveredAt, recoverySec: recovery.recoveredAt === null ? null : Math.round((recovery.recoveredAt - phases.endedAt) / 1000), verdict: outcome.verdict, reasons: outcome.reasons };
  await prisma.chaosRun.update({
    where: { id: run.id },
    data: { status: 'completed', verdict: outcome.verdict, recoveredAt: recovery.recoveredAt === null ? null : new Date(recovery.recoveredAt), finishedAt: new Date(now), result: json(result) },
  });
  invalidateHolds(run.projectId);
  await audit('chaos.finished', { runId: run.id, verdict: outcome.verdict, recoverySec: result.recoverySec, reasons: outcome.reasons }, { projectId: run.projectId });
  return true;
}

async function latestValues(conditions: Condition[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const resourceId of new Set(conditions.map((item) => item.resourceId))) {
    const [frame] = await recentFrames(resourceId, 1);
    if (!frame) continue;
    for (const condition of conditions.filter((item) => item.resourceId === resourceId)) {
      const value = frame.values[condition.key];
      if (typeof value === 'number') out.set(seriesKey(resourceId, condition.key), value);
    }
  }
  return out;
}

const lastRecoveryCheck = new Map<string, number>();

export async function chaosTick(now = Date.now()): Promise<void> {
  const runs = await prisma.chaosRun.findMany({ where: { status: { in: ACTIVE } } });
  for (const run of runs) {
    try {
      if (run.status === 'running') {
        const exists = await prisma.resource.findUnique({ where: { id: run.targetId }, select: { id: true } });
        if (!exists) {
          await endFault(run, 'target-removed', now, null);
          continue;
        }
        if (now >= run.endsAt.getTime()) {
          await endFault(run, 'elapsed', now, null);
          continue;
        }
        const plan = planOf(run);
        const breach = breachedGuardrail(plan.guardrails, await latestValues(plan.guardrails));
        if (breach) {
          const name = plan.watch.find((item) => item.resourceId === breach.condition.resourceId)?.name ?? breach.condition.resourceId;
          await endFault(run, 'guardrail', now, `${name} ${breach.condition.key} = ${Math.round(breach.value * 1000) / 1000} (${breach.condition.op === 'lte' ? '≤' : '≥'} ${breach.condition.value})`);
        }
        continue;
      }
      const rollback = await attemptRollback(run, now);
      const fresh = rollback.attempts !== readRollback(run.rollback).attempts ? await prisma.chaosRun.findUniqueOrThrow({ where: { id: run.id } }) : run;
      const last = lastRecoveryCheck.get(run.id) ?? 0;
      if (now - last < 60_000) continue;
      lastRecoveryCheck.set(run.id, now);
      if (await finalize(fresh, now, false)) lastRecoveryCheck.delete(run.id);
    } catch {
      continue;
    }
  }
}

export async function finishNow(projectId: string, runId: string, now = Date.now()): Promise<RunRow | null> {
  const run = await prisma.chaosRun.findFirst({ where: { id: runId, projectId } });
  if (!run || run.status !== 'recovering') return run ? runRow(run) : null;
  await finalize(run, now, true);
  return runRow(await prisma.chaosRun.findUniqueOrThrow({ where: { id: run.id } }));
}

export async function runDetail(projectId: string, runId: string, now = Date.now()): Promise<RunDetail | null> {
  const run = await prisma.chaosRun.findFirst({ where: { id: runId, projectId } });
  if (!run) return null;
  const plan = planOf(run);
  const phases = phasesOf(run, now);
  const until = run.status === 'completed' ? (run.finishedAt?.getTime() ?? now) : now;
  const { series, bucketSec } = await readSeries(plan, phases.baselineFrom, until, now);
  const stored = run.status === 'completed' ? (run.result as unknown as RunResult) : null;
  const live = stored ? null : evaluate(plan, series, { ...phases, endedAt: run.endedAt?.getTime() ?? now, until: now }, false);
  return {
    run: runRow(run),
    plan,
    phases,
    observations: stored?.observations ?? live?.observations ?? [],
    expectations: stored?.expectations ?? live?.expectations ?? [],
    result: stored,
    series,
    bucketSec,
  };
}

const holdCache = new Map<string, { at: number; runs: { id: string; affected: string[]; startedAt: number; until: number; quiet: boolean }[] }>();

function invalidateHolds(projectId: string): void {
  holdCache.delete(projectId);
}

async function heldRuns(projectId: string, now: number) {
  const hit = holdCache.get(projectId);
  if (hit && now - hit.at < 5_000) return hit.runs;
  const runs = await prisma.chaosRun.findMany({ where: { projectId, status: { in: ACTIVE } } });
  const rows = runs.map((run) => {
    const plan = planOf(run);
    return { id: run.id, affected: plan.affected, startedAt: run.startedAt.getTime(), until: holdUntil({ status: run.status as RunStatus, endsAt: run.endsAt.getTime(), endedAt: run.endedAt?.getTime() ?? null }, plan.recoveryMin), quiet: plan.quietAlerts };
  });
  holdCache.set(projectId, { at: now, runs: rows });
  return rows;
}

export async function chaosHold(finding: Finding, now: Date): Promise<Hold | null> {
  if (!finding.resourceId || finding.ruleKey.startsWith('chaos.')) return null;
  const runs = await heldRuns(finding.projectId, now.getTime());
  const run = runs.find((item) => item.quiet && item.affected.includes(finding.resourceId as string) && finding.firstSeenAt.getTime() >= item.startedAt - 60_000 && now.getTime() < item.until);
  return run ? { key: `chaos:${run.id}`, announceAfter: true, until: run.until } : null;
}

addSuppressor(chaosHold);
