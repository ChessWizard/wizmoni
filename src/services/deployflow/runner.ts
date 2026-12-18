import type { Prisma } from '@prisma/client';
import { pipelineState } from '@/core/delivery/model';
import type { FlowDefinition, FlowStep } from '@/core/deployflow/model';
import { preflight } from '@/core/deployflow/preflight';
import type { PreflightIssue } from '@/core/deployflow/preflight';
import type { RunStatus, StepState, StepStates } from '@/core/deployflow/run';
import { initialStates, outcome, plan, statesOf, stoppingFailure, timedOut } from '@/core/deployflow/run';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import { rollbackDeploy, startWorkflow } from '@/services/delivery/dispatch';
import { cancelPipeline, syncRepository } from '@/services/delivery/pipelines';
import { notify } from '@/services/notifications/notify';
import { startRun } from '@/services/tests/runner';
import { preflightFacts } from './facts';
import { FlowError, definitionOf } from './flows';

export interface RunnerDeps {
  startDeploy: typeof startWorkflow;
  startTest: typeof startRun;
  sync: typeof syncRepository;
  rollback: typeof rollbackDeploy;
  cancelPipeline: typeof cancelPipeline;
  notify: typeof notify;
}

const defaults: RunnerDeps = { startDeploy: startWorkflow, startTest: startRun, sync: syncRepository, rollback: rollbackDeploy, cancelPipeline, notify };

const FINAL_CHECK = new Set(['ok', 'recovered', 'nodata', 'inconclusive', 'superseded']);
const SYNC_EVERY_MS = 20_000;
const LOCATE_GRACE_MS = 60_000;
const lastSync = new Map<string, number>();

type RunRow = Prisma.DeployFlowRunGetPayload<object>;

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function errorKey(error: unknown): { error: string; detail: string | null } {
  if (error && typeof error === 'object' && 'key' in error && typeof (error as { key: unknown }).key === 'string') {
    const detail = (error as { detail?: unknown }).detail;
    return { error: (error as { key: string }).key, detail: typeof detail === 'string' ? detail : null };
  }
  const message = describeError(error);
  return message.includes('.') && !message.includes(' ') ? { error: message, detail: null } : { error: 'deployflow.run.startFailed', detail: message.slice(0, 500) };
}

interface Mutable {
  status: RunStatus;
  states: StepStates;
  error: string | null;
  endedAt: Date | null;
}

async function mutate<T>(runId: string, change: (current: Mutable, definition: FlowDefinition, row: RunRow) => T | null): Promise<{ value: T; row: RunRow } | null> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const row = await prisma.deployFlowRun.findUnique({ where: { id: runId } });
    if (!row) return null;
    const definition = definitionOf(row.definition);
    if (!definition) return null;
    const current: Mutable = { status: row.status as RunStatus, states: statesOf(row.steps, definition), error: row.error, endedAt: row.endedAt };
    const value = change(current, definition, row);
    if (value === null) return null;
    const written = await prisma.deployFlowRun.updateMany({
      where: { id: runId, version: row.version },
      data: { status: current.status, steps: json(current.states), error: current.error, endedAt: current.endedAt, version: { increment: 1 } },
    });
    if (written.count === 1) return { value, row: { ...row, status: current.status, steps: json(current.states) as Prisma.JsonValue, error: current.error, endedAt: current.endedAt, version: row.version + 1 } };
  }
  return null;
}

function patch(states: StepStates, id: string, changes: Partial<StepState>): void {
  states[id] = { ...states[id], ...changes };
}

async function assertIdle(db: Pick<Prisma.TransactionClient, 'deployFlowRun'>, flowId: string): Promise<void> {
  const busy = await db.deployFlowRun.findFirst({ where: { flowId, status: 'running' }, select: { id: true } });
  if (busy) throw new FlowError('deployflow.error.busy', busy.id);
}

export interface StartFlowInput {
  flowId?: string | null;
  definition?: FlowDefinition | null;
  name?: string | null;
  selection: string[];
  trigger: 'manual' | 'schedule';
  scheduleId?: string | null;
  userId: string | null;
  acceptWarnings: boolean;
}

export interface StartedFlow {
  id: string;
  issues: PreflightIssue[];
}

export async function startFlowRun(projectId: string, input: StartFlowInput, now = Date.now()): Promise<StartedFlow> {
  let definition = input.definition ?? null;
  let name = input.name ?? 'Release';
  let flowId: string | null = null;
  if (input.flowId) {
    const flow = await prisma.deployFlow.findFirst({ where: { id: input.flowId, projectId } });
    if (!flow) throw new FlowError('deployflow.error.missing');
    definition = definitionOf(flow.definition);
    name = flow.name;
    flowId = flow.id;
    await assertIdle(prisma, flow.id);
  }
  if (!definition) throw new FlowError('deployflow.error.invalid');
  const selection = [...new Set(input.selection)];
  const checked = preflight(definition, await preflightFacts(projectId, now), selection);
  const blocking = checked.issues.find((issue) => issue.level === 'error');
  if (blocking) throw new FlowError('deployflow.error.preflight', blocking.key);
  if (!input.acceptWarnings && checked.issues.some((issue) => issue.level === 'warn')) throw new FlowError('deployflow.error.warnings');
  const data = {
    projectId,
    flowId,
    scheduleId: input.scheduleId ?? null,
    name,
    definition: json(definition),
    selection,
    trigger: input.trigger,
    steps: json(initialStates(definition, selection)),
    preflight: json(checked.issues),
    startedById: input.userId,
  };
  const lockedFlow = flowId;
  const run = lockedFlow
    ? await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`deployflow:${lockedFlow}`}))`;
        await assertIdle(tx, lockedFlow);
        return tx.deployFlowRun.create({ data, select: { id: true } });
      })
    : await prisma.deployFlowRun.create({ data, select: { id: true } });
  await audit('deployflow.run.started', { run: run.id, flow: name, trigger: input.trigger, partial: selection.length > 0, steps: selection.length || definition.steps.length, warnings: checked.issues.filter((issue) => issue.level === 'warn').length }, { projectId, userId: input.userId });
  return { id: run.id, issues: checked.issues };
}

async function locatePipeline(projectId: string, link: { repositoryId: string; workflow: string | null }, since: number, claimed: Set<string>): Promise<{ id: string; url: string | null } | null> {
  const file = link.workflow?.split('/').pop() ?? null;
  const rows = await prisma.pipelineRun.findMany({
    where: { projectId, repositoryId: link.repositoryId, createdAt: { gte: new Date(since - LOCATE_GRACE_MS) } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, url: true, workflowPath: true, event: true },
    take: 20,
  });
  const match = rows.find((row) => !claimed.has(row.id) && (!file || !row.workflowPath || row.workflowPath.endsWith(file)) && (row.event === 'workflow_dispatch' || row.event === 'api' || row.event === 'manual' || rows.length === 1));
  return match ? { id: match.id, url: match.url } : null;
}

async function pollStep(row: RunRow, definition: FlowDefinition, states: StepStates, step: FlowStep, now: number, deps: RunnerDeps): Promise<Partial<StepState> | null> {
  const state = states[step.id];
  if (timedOut(step, state, now)) return { status: 'failure', error: 'deployflow.run.timeout', endedAt: now };
  if (step.kind === 'deploy') {
    const link = await prisma.repoLink.findUnique({ where: { id: step.linkId }, select: { repositoryId: true, workflow: true } });
    if (!link) return { status: 'failure', error: 'deployflow.preflight.missingLink', endedAt: now };
    if ((lastSync.get(link.repositoryId) ?? 0) < now - SYNC_EVERY_MS) {
      lastSync.set(link.repositoryId, now);
      await deps.sync(link.repositoryId).catch(() => null);
    }
    let pipelineRunId = state.pipelineRunId;
    let url = state.url;
    if (!pipelineRunId) {
      const claimed = new Set(Object.values(states).map((item) => item.pipelineRunId).filter((value): value is string => Boolean(value)));
      const found = await locatePipeline(row.projectId, link, state.startedAt ?? now, claimed);
      if (!found) return null;
      pipelineRunId = found.id;
      url = found.url ?? url;
    }
    const pipeline = await prisma.pipelineRun.findUnique({ where: { id: pipelineRunId }, select: { status: true, conclusion: true, url: true } });
    if (!pipeline) return { pipelineRunId: null };
    const result = pipelineState(pipeline.status, pipeline.conclusion);
    const base = { pipelineRunId, url: pipeline.url ?? url };
    if (result === 'success' || result === 'neutral') return { ...base, status: 'success', endedAt: now, detail: result === 'neutral' ? 'neutral' : null };
    if (result === 'failure' || result === 'cancelled' || result === 'skipped') return { ...base, status: 'failure', error: `deployflow.run.pipeline.${result}`, endedAt: now };
    return { ...base, detail: result };
  }
  if (step.kind === 'test') {
    if (!state.testRunId) return state.startedAt !== null && now - state.startedAt < START_GRACE_MS ? null : { status: 'failure', error: 'deployflow.run.startFailed', endedAt: now };
    const test = await prisma.testRun.findUnique({ where: { id: state.testRunId }, select: { status: true, verdict: true } });
    if (!test) return { status: 'failure', error: 'deployflow.run.testMissing', endedAt: now };
    if (test.status !== 'completed') return null;
    return test.verdict === 'passed' ? { status: 'success', endedAt: now, detail: 'passed' } : { status: 'failure', error: 'deployflow.run.testFailed', detail: test.verdict ?? null, endedAt: now };
  }
  if (step.kind === 'gate') {
    const since = state.startedAt ?? now;
    if (step.check === 'findings') {
      const order = step.severity === 'CRIT' ? (['CRIT'] as const) : (['WARN', 'CRIT'] as const);
      const opened = await prisma.finding.findFirst({ where: { resourceId: step.resourceId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, severity: { in: [...order] }, firstSeenAt: { gte: row.startedAt } }, select: { ruleKey: true } });
      if (opened) return { status: 'failure', error: 'deployflow.run.gateFinding', detail: opened.ruleKey, endedAt: now };
      return now - since >= step.minutes * 60_000 ? { status: 'success', endedAt: now } : null;
    }
    const pipelineIds = Object.values(states)
      .map((item) => item.pipelineRunId)
      .filter((value): value is string => Boolean(value));
    const marker = await prisma.deployMarker.findFirst({
      where: { resourceId: step.resourceId, OR: [{ pipelineRunId: { in: pipelineIds } }, { at: { gte: row.startedAt } }] },
      orderBy: { at: 'desc' },
      include: { check: { select: { status: true, confirmAt: true } } },
    });
    if (!marker) return now - since >= step.minutes * 60_000 ? { status: 'success', endedAt: now, detail: 'noDeploy' } : null;
    const check = marker.check;
    if (!check) return null;
    if (check.status === 'regressed') return { status: 'failure', error: 'deployflow.run.regressed', endedAt: now };
    if (FINAL_CHECK.has(check.status) && (!check.confirmAt || check.confirmAt.getTime() <= now)) return { status: 'success', endedAt: now, detail: check.status };
    return { detail: check.status };
  }
  if (step.kind === 'wait') return state.startedAt !== null && now - state.startedAt >= step.minutes * 60_000 ? { status: 'success', endedAt: now } : null;
  return null;
}

async function stillRunning(runId: string): Promise<boolean> {
  const current = await prisma.deployFlowRun.findUnique({ where: { id: runId }, select: { status: true } });
  return current?.status === 'running';
}

async function startStep(projectId: string, row: RunRow, step: FlowStep, deps: RunnerDeps): Promise<Partial<StepState>> {
  try {
    if ((step.kind === 'deploy' || step.kind === 'test') && !(await stillRunning(row.id))) return {};
    if (step.kind === 'deploy') {
      const link = await prisma.repoLink.findFirst({ where: { id: step.linkId, projectId } });
      if (!link) return { status: 'failure', error: 'deployflow.preflight.missingLink' };
      const started = await deps.startDeploy(projectId, { repositoryId: link.repositoryId, workflow: link.workflow ?? '', ref: step.ref ?? null, inputs: step.inputs, linkId: link.id }, row.startedById);
      return { pipelineRunId: started.runId, url: started.url, detail: started.ref };
    }
    if (step.kind === 'test') {
      const started = await deps.startTest(projectId, step.scenarioId, { userId: row.startedById, canConfigure: false, trigger: row.trigger === 'schedule' ? 'schedule' : 'manual' });
      return { testRunId: started.id };
    }
    if (step.kind === 'approval') return { status: 'waiting' };
    return {};
  } catch (error) {
    return { status: 'failure', ...errorKey(error) };
  }
}

const ACTIVE = new Set(['running', 'waiting']);
const START_GRACE_MS = 5 * 60_000;

export async function advanceRun(runId: string, now = Date.now(), deps: RunnerDeps = defaults): Promise<RunStatus | null> {
  const row = await prisma.deployFlowRun.findUnique({ where: { id: runId } });
  if (!row || row.status !== 'running') return (row?.status as RunStatus) ?? null;
  const definition = definitionOf(row.definition);
  if (!definition) {
    await prisma.deployFlowRun.update({ where: { id: runId }, data: { status: 'failure', error: 'deployflow.error.invalid', endedAt: new Date(now) } });
    return 'failure';
  }
  const states = statesOf(row.steps, definition);
  const polled = new Map<string, { startedAt: number | null; changes: Partial<StepState> }>();
  for (const step of definition.steps) {
    if (!ACTIVE.has(states[step.id].status)) continue;
    const changes = await pollStep(row, definition, states, step, now, deps).catch((error: unknown) => ({ status: 'failure' as const, endedAt: now, ...errorKey(error) }));
    if (changes) polled.set(step.id, { startedAt: states[step.id].startedAt, changes });
  }

  const claimed = await mutate(runId, (current, def) => {
    if (current.status !== 'running') return null;
    for (const [id, item] of polled) if (ACTIVE.has(current.states[id]?.status) && current.states[id].startedAt === item.startedAt) patch(current.states, id, item.changes);
    const halted = stoppingFailure(def, current.states);
    const rollbacks = halted && def.rollbackOnFailure ? def.steps.filter((step) => step.kind === 'deploy' && current.states[step.id].status === 'success' && !current.states[step.id].rolledBack) : [];
    for (const step of rollbacks) patch(current.states, step.id, { rolledBack: true });
    const next = plan(def, current.states, halted);
    for (const id of next.cancel) patch(current.states, id, { status: 'cancelled', endedAt: now });
    for (const id of next.start) patch(current.states, id, { status: 'running', startedAt: now });
    return { start: next.start, rollbacks: rollbacks.map((step) => step.id) };
  });

  if (claimed) {
    const byId = new Map(definition.steps.map((step) => [step.id, step]));
    for (const id of claimed.value.start) {
      const step = byId.get(id) as FlowStep;
      const result = await startStep(row.projectId, claimed.row, step, deps);
      const recorded = await mutate(runId, (current) => {
        if (current.status !== 'running' || current.states[id]?.status !== 'running' || current.states[id].startedAt !== now) return null;
        patch(current.states, id, result.status === 'failure' ? { ...result, endedAt: now } : result);
        return true;
      });
      if (!recorded && result.pipelineRunId && !(await stillRunning(runId))) {
        const orphan = result.pipelineRunId;
        await deps.cancelPipeline(orphan).catch(() => undefined);
        await audit('deployflow.run.orphanCancelled', { run: runId, step: id, pipeline: orphan }, { projectId: row.projectId, userId: row.startedById });
      }
      if (step.kind === 'approval' && result.status === 'waiting') {
        await deps.notify({ projectId: row.projectId, kind: 'delivery.approval', severity: 'INFO', titleKey: 'deployflow.notify.approval', params: { flow: row.name, step: step.name }, link: await runLink(row.projectId, row.flowId, runId) }).catch(() => undefined);
      }
    }
    for (const id of claimed.value.rollbacks) {
      const step = byId.get(id);
      if (step?.kind !== 'deploy') continue;
      const detail = await deps
        .rollback(row.projectId, step.linkId, row.startedById)
        .then((result) => `rollback:${result.revision ?? result.runId}`)
        .catch((error: unknown) => `rollbackFailed:${errorKey(error).error}`);
      await mutate(runId, (current) => {
        patch(current.states, id, { detail });
        return true;
      });
      await audit('deployflow.run.rollback', { run: runId, step: id, result: detail }, { projectId: row.projectId, userId: row.startedById });
    }
  }

  const finished = await mutate(runId, (current, def) => {
    if (current.status !== 'running') return null;
    const result = outcome(def, current.states);
    if (!result) return null;
    current.status = result;
    current.endedAt = new Date(now);
    const failed = def.steps.find((step) => current.states[step.id].status === 'failure');
    current.error = failed ? (current.states[failed.id].error ?? 'deployflow.run.stepFailed') : null;
    return { result, failed: failed?.name ?? null };
  });
  if (finished) {
    await audit('deployflow.run.finished', { run: runId, flow: row.name, status: finished.value.result, failedStep: finished.value.failed }, { projectId: row.projectId, userId: row.startedById });
    const ok = finished.value.result === 'success';
    if (finished.value.result !== 'cancelled') {
      await deps
        .notify({ projectId: row.projectId, kind: ok ? 'delivery.deployed' : 'delivery.failed', severity: ok ? 'INFO' : 'WARN', titleKey: ok ? 'deployflow.notify.succeeded' : 'deployflow.notify.failed', params: { flow: row.name, step: finished.value.failed ?? '' }, link: await runLink(row.projectId, row.flowId, runId) })
        .catch(() => undefined);
    }
    if (row.scheduleId) await prisma.deploySchedule.updateMany({ where: { id: row.scheduleId, lastRunId: runId }, data: { lastResult: finished.value.result } });
    return finished.value.result;
  }
  return 'running';
}

async function runLink(projectId: string, flowId: string | null, runId: string): Promise<string | undefined> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } });
  if (!project) return undefined;
  return `/p/${project.slug}/delivery?tab=flows${flowId ? `&flow=${flowId}` : ''}&run=${runId}`;
}

export async function decideApproval(projectId: string, runId: string, stepId: string, approve: boolean, userId: string, now = Date.now()): Promise<boolean> {
  const result = await mutate(runId, (current, definition, row) => {
    if (row.projectId !== projectId || current.status !== 'running') return null;
    const step = definition.steps.find((item) => item.id === stepId);
    if (step?.kind !== 'approval' || current.states[stepId]?.status !== 'waiting') return null;
    patch(current.states, stepId, approve ? { status: 'success', endedAt: now, decidedBy: userId } : { status: 'failure', endedAt: now, decidedBy: userId, error: 'deployflow.run.rejected' });
    return true;
  });
  if (!result) return false;
  await audit(approve ? 'deployflow.step.approved' : 'deployflow.step.rejected', { run: runId, step: stepId }, { projectId, userId });
  return true;
}

export async function cancelFlowRun(projectId: string, runId: string, userId: string, stopPipelines: boolean, now = Date.now(), deps: RunnerDeps = defaults): Promise<{ stopped: number; failed: number } | null> {
  const result = await mutate(runId, (current, definition, row) => {
    if (row.projectId !== projectId || current.status !== 'running') return null;
    const inFlight: string[] = [];
    for (const step of definition.steps) {
      const state = current.states[step.id];
      if (state.status === 'running' && state.pipelineRunId) inFlight.push(state.pipelineRunId);
      if (state.status === 'pending' || ACTIVE.has(state.status)) patch(current.states, step.id, { status: 'cancelled', endedAt: now, decidedBy: userId });
    }
    current.status = 'cancelled';
    current.endedAt = new Date(now);
    current.error = 'deployflow.run.cancelledBy';
    return inFlight;
  });
  if (!result) return null;
  let stopped = 0;
  let failed = 0;
  if (stopPipelines) {
    for (const pipelineRunId of result.value) {
      await deps
        .cancelPipeline(pipelineRunId)
        .then(() => {
          stopped += 1;
        })
        .catch(() => {
          failed += 1;
        });
    }
  }
  await audit('deployflow.run.cancelled', { run: runId, stopPipelines, stopped, failed }, { projectId, userId });
  return { stopped, failed };
}

export async function deployFlowTick(now = Date.now(), deps: RunnerDeps = defaults): Promise<number> {
  const running = await prisma.deployFlowRun.findMany({ where: { status: 'running' }, select: { id: true }, orderBy: { startedAt: 'asc' }, take: 50 });
  for (const run of running) {
    await advanceRun(run.id, now, deps).catch((error: unknown) => console.error(`[wizmoni] deploy flow ${run.id}: ${describeError(error)}`));
  }
  return running.length;
}
