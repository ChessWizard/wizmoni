import type { Finding, FlowOutcome } from '@prisma/client';
import { adaptiveLimit, autoscaleDecision, cooldownActive, evaluateCondition, quietFor } from '@/core/flows/evaluate';
import type { DeployValues, FlowAction, FlowTrigger } from '@/core/flows/types';
import { ROLLBACK_FROM_TRIGGER, actionSchema, conditionSchema, fillDeployValues, isSloCondition, triggerSchema, usesDeployValues } from '@/core/flows/types';
import { readIndicator } from '@/core/slo/model';
import { atLeast } from '@/core/rules/types';
import type { ApiDerived } from '@/core/apis/derive';
import type { WorkerDerived } from '@/core/workers/derive';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { runPolicy } from '@/services/backups/runner';
import { onFinding } from '@/services/insights/findings';
import { peekLive } from '@/services/live/cache';
import { readWindow, recentFrames } from '@/services/metrics/store';
import { SloError, setSloLimit, sloBudget } from '@/services/slo/manage';
import { notify } from '@/services/notifications/notify';
import { resizeWorker, scaleWorker } from '@/services/platforms/workers';
import { describeError } from '@/core/format/errors';
import { workflowFile } from '@/core/delivery/model';
import { rollbackDeploy, rollbackPlan, startWorkflow } from '@/services/delivery/dispatch';
import { DeliveryError } from '@/services/delivery/repos';
import type { DeployEvent, RegressionEvent } from '@/services/delivery/events';
import { onDeploy, onRegression } from '@/services/delivery/events';
import { translateDynamic } from '@/shared/i18n/translate';

export type FlowCause =
  | { type: 'interval' }
  | { type: 'schedule' }
  | { type: 'finding'; findingId: string }
  | { type: 'regression'; deployId: string; resourceId: string }
  | { type: 'deploy'; deployId: string; resourceId: string | null }
  | { type: 'external' }
  | { type: 'manual'; userId: string };

export interface FlowResult {
  outcome: FlowOutcome;
  reasonKey: string;
  detail: Record<string, unknown>;
}

const running = new Set<string>();

function readable(error: unknown): never {
  if (error instanceof DeliveryError) throw new Error(translateDynamic('en', error.key, { input: error.detail ?? '' }, error.detail ? `${error.key} (${error.detail})` : error.key));
  if (error instanceof SloError) throw new Error(translateDynamic('en', error.message, undefined, error.message));
  throw error;
}

async function framesOf(resourceId: string) {
  const live = peekLive(resourceId);
  if (live?.history.length) return live.history;
  return recentFrames(resourceId, 120);
}

async function averageOf(resourceId: string, key: string, windowSec: number, now: number): Promise<number | null> {
  const from = now - windowSec * 1000;
  const read = await readWindow(resourceId, [key], { from, to: now, tier: 'raw', bucketSec: 60 });
  const values = (read.series[key] ?? []).filter((point) => point.at >= from && Number.isFinite(point.avg)).map((point) => point.avg);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

async function deployValues(projectId: string, cause: FlowCause): Promise<DeployValues | null> {
  if (cause.type !== 'deploy') return null;
  const marker = await prisma.deployMarker.findFirst({ where: { id: cause.deployId, projectId }, select: { version: true, revision: true, image: true, resource: { select: { name: true } } } });
  if (!marker) return null;
  return { version: marker.version ?? '', revision: marker.revision ?? '', image: marker.image ?? '', resource: marker.resource?.name ?? '' };
}

const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

interface Plan {
  reasonKey: string;
  params: Record<string, string | number>;
  execute: (() => Promise<Record<string, unknown>>) | null;
}

async function linkFromCause(projectId: string, cause: FlowCause): Promise<{ linkId: string; runId: string | null } | null> {
  if (cause.type !== 'regression') return null;
  const deploy = await prisma.deployMarker.findFirst({ where: { id: cause.deployId, projectId }, select: { pipelineRunId: true, pipelineRun: { select: { repositoryId: true, workflowPath: true } } } });
  const links = await prisma.repoLink.findMany({ where: { projectId, resourceId: cause.resourceId }, select: { id: true, repositoryId: true, workflow: true } });
  const run = deploy?.pipelineRun ?? null;
  const fitting = run ? links.filter((link) => link.repositoryId === run.repositoryId && (!link.workflow || !run.workflowPath || run.workflowPath.endsWith(link.workflow.split('/').pop() ?? link.workflow))) : links;
  const chosen = fitting.length === 1 ? fitting[0] : links.length === 1 ? links[0] : null;
  return chosen ? { linkId: chosen.id, runId: deploy?.pipelineRunId ?? null } : null;
}

async function planAction(action: FlowAction, flowName: string, projectId: string, projectSlug: string, cause: FlowCause): Promise<Plan> {
  const deploy = await deployValues(projectId, cause);
  switch (action.type) {
    case 'scale_fixed': {
      const derived = peekLive(action.workerId)?.derived as WorkerDerived | ApiDerived | null | undefined;
      const current = derived?.instances ?? null;
      if (current === action.instances) {
        return { reasonKey: 'flow.reason.steady', params: { current, required: action.instances }, execute: null };
      }
      return {
        reasonKey: 'flow.reason.fixed',
        params: { current: current ?? '—', desired: action.instances },
        execute: () => scaleWorker(action.workerId, action.instances),
      };
    }
    case 'scale_auto': {
      const derived = peekLive(action.workerId)?.derived as WorkerDerived | null | undefined;
      const relation = derived?.consumes.find((item) => item.relationId === action.relationId);
      if (!derived || !relation) return { reasonKey: 'flow.reason.noData', params: {}, execute: null };
      const frames = await framesOf(action.workerId);
      const decision = autoscaleDecision({
        current: derived.instances,
        arrivalRate: relation.arrivalRate,
        perInstanceRate: relation.capacity.perInstanceRate,
        backlog: relation.backlog,
        backlogGrowth: relation.backlogGrowth,
        quietForSec: quietFor(frames, `rel.${action.relationId}.backlog`, Date.now()),
        min: action.min,
        max: action.max,
        maxStep: action.maxStep,
        targetUtilization: action.targetUtilization,
        drainSec: action.drainSec,
        scaleDownAfterSec: action.scaleDownAfterSec,
      });
      const desired = decision.desired;
      if (decision.direction === 'hold' || desired === null) {
        return { reasonKey: decision.reasonKey, params: decision.params, execute: null };
      }
      return { reasonKey: decision.reasonKey, params: decision.params, execute: () => scaleWorker(action.workerId, desired) };
    }
    case 'notify': {
      const message = deploy ? fillDeployValues(action.message, deploy) : action.message;
      return {
        reasonKey: 'flow.reason.notify',
        params: { message },
        execute: async () => {
          await notify({
            projectId,
            kind: 'flow.acted',
            severity: action.severity,
            titleKey: 'notif.flow.message.title',
            bodyKey: 'notif.flow.message.body',
            params: { flow: flowName, message },
            link: `/p/${projectSlug}/flows`,
          });
          return { notified: true };
        },
      };
    }
    case 'webhook':
      return {
        reasonKey: 'flow.reason.webhook',
        params: { url: new URL(action.url).host },
        execute: async () => {
          const response = await fetch(action.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ source: 'wizmoni', flow: flowName, project: projectSlug, at: new Date().toISOString() }),
            signal: AbortSignal.timeout(10_000),
          });
          if (!response.ok) throw new Error(`webhook answered ${response.status}`);
          return { status: response.status };
        },
      };
    case 'backup':
      return {
        reasonKey: 'flow.reason.backup',
        params: {},
        execute: async () => ({ runId: await runPolicy(action.policyId, 'flow') }),
      };
    case 'pipeline': {
      const repository = await prisma.codeRepository.findFirst({ where: { id: action.repositoryId, projectId }, select: { owner: true, name: true, defaultBranch: true } });
      if (!repository) return { reasonKey: 'flow.reason.pipelineMissing', params: {}, execute: null };
      const params = { workflow: workflowFile(action.workflow), repository: `${repository.owner}/${repository.name}`, ref: action.ref ?? repository.defaultBranch ?? 'main' };
      const needsDeploy = Object.values(action.inputs).some(usesDeployValues);
      if (needsDeploy && !deploy) return { reasonKey: 'flow.reason.pipelineNeedsDeploy', params, execute: null };
      const inputs = deploy ? Object.fromEntries(Object.entries(action.inputs).map(([key, value]) => [key, fillDeployValues(value, deploy)])) : action.inputs;
      return {
        reasonKey: 'flow.reason.pipeline',
        params,
        execute: async () => {
          const sent = await startWorkflow(projectId, { repositoryId: action.repositoryId, workflow: action.workflow, ref: action.ref, inputs }, null).catch(readable);
          return { runId: sent.runId, ref: sent.ref, url: sent.url };
        },
      };
    }
    case 'rollback': {
      const fromTrigger = action.linkId === ROLLBACK_FROM_TRIGGER ? await linkFromCause(projectId, cause) : null;
      if (action.linkId === ROLLBACK_FROM_TRIGGER && !fromTrigger) return { reasonKey: 'flow.reason.rollbackNoLink', params: {}, execute: null };
      const linkId = fromTrigger?.linkId ?? action.linkId;
      const plan = await rollbackPlan(projectId, linkId).catch(() => null);
      if (!plan) return { reasonKey: 'flow.reason.rollbackMissing', params: {}, execute: null };
      if (plan.choice.state !== 'ready') return { reasonKey: plan.choice.state === 'expired' ? 'flow.reason.rollbackExpired' : 'flow.reason.rollbackNone', params: { resource: plan.resource.name }, execute: null };
      if (fromTrigger?.runId && plan.choice.current.runId !== fromTrigger.runId) return { reasonKey: 'flow.reason.rollbackStale', params: { resource: plan.resource.name }, execute: null };
      const target = plan.choice.target;
      const current = plan.choice.current;
      return {
        reasonKey: 'flow.reason.rollback',
        params: { resource: plan.resource.name, revision: (target.revision ?? '').slice(0, 7) || '—', number: target.number },
        execute: async () => {
          const done = await rollbackDeploy(projectId, linkId, null, { currentRunId: current.runId, targetRunId: target.runId }).catch(readable);
          return { runId: done.runId, revision: done.revision };
        },
      };
    }
    case 'slo_limit': {
      const slo = await prisma.slo.findFirst({ where: { id: action.sloId, projectId }, select: { name: true, indicator: true } });
      const indicator = slo ? readIndicator(slo.indicator) : null;
      if (!slo || indicator?.kind !== 'threshold') return { reasonKey: 'flow.reason.sloLimitMissing', params: {}, execute: null };
      const average = await averageOf(action.sourceId, action.key, action.windowSec, Date.now()).catch(() => null);
      const decision = adaptiveLimit({ average, current: indicator.value, factor: action.factor, min: action.min, max: action.max, minChangePct: action.minChangePct, fallback: action.fallback });
      const params = {
        slo: slo.name,
        previous: indicator.value,
        next: decision.next ?? '—',
        average: average === null ? '—' : round(average),
        windowMin: round(action.windowSec / 60, 1),
        change: decision.changePct ?? '—',
        threshold: action.minChangePct,
      };
      if (decision.next === null) return { reasonKey: 'flow.reason.sloLimitNoData', params, execute: null };
      if (!decision.change) return { reasonKey: decision.source === 'fallback' ? 'flow.reason.sloLimitFallbackHeld' : 'flow.reason.sloLimitSteady', params, execute: null };
      const next = decision.next;
      return {
        reasonKey: decision.source === 'fallback' ? 'flow.reason.sloLimitFallback' : 'flow.reason.sloLimit',
        params,
        execute: async () => {
          const done = await setSloLimit(projectId, action.sloId, next).catch(readable);
          return { previous: done.previous, next: done.next, average, source: decision.source, at: new Date().toISOString() };
        },
      };
    }
    case 'resize': {
      const derived = peekLive(action.workerId)?.derived as WorkerDerived | ApiDerived | null | undefined;
      const current = derived?.platformInfo;
      const shape = `${action.cpu} CPU · ${action.memory}`;
      if (current?.cpuLimit === action.cpu && current?.memoryLimit === action.memory) {
        return { reasonKey: 'flow.reason.shapeSteady', params: { shape }, execute: null };
      }
      return {
        reasonKey: 'flow.reason.resize',
        params: { current: current?.cpuLimit || current?.memoryLimit ? `${current?.cpuLimit ?? '—'} CPU · ${current?.memoryLimit ?? '—'}` : '—', desired: shape },
        execute: () => resizeWorker(action.workerId, { cpu: action.cpu, memory: action.memory }),
      };
    }
  }
}

/**
 * Look at a flow once: is the trigger's moment now, does the condition hold, is it out
 * of cooldown — then act, or, in dry-run, record what it would have done.
 */
export async function runFlow(flowId: string, cause: FlowCause): Promise<FlowResult | null> {
  if (running.has(flowId)) return null;
  running.add(flowId);
  try {
    const flow = await prisma.flow.findUnique({ where: { id: flowId }, include: { project: true } });
    if (!flow) return null;
    if (!flow.enabled && cause.type !== 'manual') return null;

    const now = Date.now();
    const record = async (outcome: FlowOutcome, reasonKey: string, detail: Record<string, unknown>): Promise<FlowResult> => {
      await prisma.flowRun.create({
        data: { flowId, projectId: flow.projectId, outcome, reasonKey, detail: { cause: cause.type, ...detail } as object },
      });
      await prisma.flow.update({
        where: { id: flowId },
        data: { lastRunAt: new Date(now), ...(outcome === 'ACTED' ? { lastActedAt: new Date(now) } : {}) },
      });
      return { outcome, reasonKey, detail };
    };

    const action = actionSchema.safeParse(flow.action);
    if (!action.success) return record('FAILED', 'flow.reason.invalid', { error: action.error.message });

    if (cause.type !== 'manual' && cooldownActive(flow.lastActedAt?.getTime() ?? null, flow.cooldownSec, now)) {
      await prisma.flow.update({ where: { id: flowId }, data: { lastRunAt: new Date(now) } });
      return { outcome: 'SKIPPED', reasonKey: 'flow.reason.cooldown', detail: {} };
    }

    let conditionValue: number | null = null;
    if (flow.condition) {
      const condition = conditionSchema.safeParse(flow.condition);
      if (!condition.success) return record('FAILED', 'flow.reason.invalid', { error: condition.error.message });
      const skip = async (reasonKey: string, detail: Record<string, unknown>): Promise<FlowResult> => {
        await prisma.flow.update({ where: { id: flowId }, data: { lastRunAt: new Date(now) } });
        return { outcome: 'SKIPPED', reasonKey, detail };
      };
      if (isSloCondition(condition.data)) {
        const budget = await sloBudget(flow.projectId, condition.data.sloId, now);
        const remainingPct = budget && budget.remaining !== null ? round(budget.remaining * 100, 1) : null;
        conditionValue = remainingPct;
        if (remainingPct === null || remainingPct < condition.data.minRemainingPct) {
          return skip(budget ? 'flow.reason.sloGateClosed' : 'flow.reason.sloGateMissing', { value: remainingPct, params: { slo: budget?.name ?? '—', remaining: remainingPct ?? '—', min: condition.data.minRemainingPct } });
        }
      } else {
        const result = evaluateCondition(condition.data, await framesOf(condition.data.resourceId), now);
        conditionValue = result.value;
        if (!result.holds) return skip('flow.reason.conditionFalse', { value: result.value });
      }
    }

    const plan = await planAction(action.data, flow.name, flow.projectId, flow.project.slug, cause);
    const detail = { action: action.data.type, params: plan.params, conditionValue };
    if (!plan.execute) return record('SKIPPED', plan.reasonKey, detail);

    if (flow.dryRun) {
      const result = await record('DRY_RUN', plan.reasonKey, detail);
      await notify({
        projectId: flow.projectId,
        kind: 'flow.dry_run',
        severity: 'INFO',
        titleKey: 'notif.flow.dryRun.title',
        bodyKey: plan.reasonKey,
        params: { flow: flow.name, ...plan.params },
        link: `/p/${flow.project.slug}/flows`,
      });
      return result;
    }

    try {
      const outcome = await plan.execute();
      const userId = cause.type === 'manual' ? cause.userId : null;
      await audit('flow.acted', { flow: flow.name, action: action.data.type, ...plan.params, outcome }, { projectId: flow.projectId, userId });
      const result = await record('ACTED', plan.reasonKey, { ...detail, outcome });
      await notify({
        projectId: flow.projectId,
        kind: 'flow.acted',
        severity: action.data.type === 'notify' ? action.data.severity : 'WARN',
        titleKey: 'notif.flow.acted.title',
        bodyKey: plan.reasonKey,
        params: { flow: flow.name, ...plan.params },
        link: `/p/${flow.project.slug}/flows`,
      });
      return result;
    } catch (failure) {
      const message = describeError(failure);
      const result = await record('FAILED', 'flow.reason.failed', { ...detail, error: message });
      await notify({
        projectId: flow.projectId,
        kind: 'flow.failed',
        severity: 'CRIT',
        titleKey: 'notif.flow.failed.title',
        bodyKey: 'notif.flow.failed.body',
        params: { flow: flow.name, error: message.slice(0, 300) },
        link: `/p/${flow.project.slug}/flows`,
      });
      return result;
    }
  } finally {
    running.delete(flowId);
  }
}

export function parseTrigger(value: unknown): FlowTrigger | null {
  const parsed = triggerSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function onFindingRaised(finding: Finding): Promise<void> {
  const flows = await prisma.flow.findMany({ where: { projectId: finding.projectId, enabled: true } });
  for (const flow of flows) {
    const trigger = parseTrigger(flow.trigger);
    if (trigger?.type !== 'finding') continue;
    if (trigger.ruleKeys.length && !trigger.ruleKeys.includes(finding.ruleKey)) continue;
    if (!atLeast(finding.severity, trigger.minSeverity)) continue;
    void runFlow(flow.id, { type: 'finding', findingId: finding.id });
  }
}

onFinding((finding) => onFindingRaised(finding));

async function onRegressionConfirmed(event: RegressionEvent): Promise<void> {
  const flows = await prisma.flow.findMany({ where: { projectId: event.projectId, enabled: true } });
  for (const flow of flows) {
    const trigger = parseTrigger(flow.trigger);
    if (trigger?.type !== 'regression') continue;
    if (trigger.resourceIds.length && !trigger.resourceIds.includes(event.resourceId)) continue;
    void runFlow(flow.id, { type: 'regression', deployId: event.deployId, resourceId: event.resourceId });
  }
}

onRegression((event) => onRegressionConfirmed(event));

async function onDeployLanded(event: DeployEvent): Promise<void> {
  const flows = await prisma.flow.findMany({ where: { projectId: event.projectId, enabled: true } });
  for (const flow of flows) {
    const trigger = parseTrigger(flow.trigger);
    if (trigger?.type !== 'deploy') continue;
    if (trigger.resourceIds.length && (!event.resourceId || !trigger.resourceIds.includes(event.resourceId))) continue;
    void runFlow(flow.id, { type: 'deploy', deployId: event.deployId, resourceId: event.resourceId });
  }
}

onDeploy((event) => onDeployLanded(event));
