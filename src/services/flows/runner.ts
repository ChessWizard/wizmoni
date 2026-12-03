import type { Finding, FlowOutcome } from '@prisma/client';
import { autoscaleDecision, cooldownActive, evaluateCondition, quietFor } from '@/core/flows/evaluate';
import type { FlowAction, FlowCondition, FlowTrigger } from '@/core/flows/types';
import { actionSchema, conditionSchema, triggerSchema } from '@/core/flows/types';
import { atLeast } from '@/core/rules/types';
import type { ApiDerived } from '@/core/apis/derive';
import type { WorkerDerived } from '@/core/workers/derive';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { runPolicy } from '@/services/backups/runner';
import { onFinding } from '@/services/insights/findings';
import { peekLive } from '@/services/live/cache';
import { recentFrames } from '@/services/metrics/store';
import { notify } from '@/services/notifications/notify';
import { resizeWorker, scaleWorker } from '@/services/platforms/workers';
import { describeError } from '@/core/format/errors';

export type FlowCause =
  | { type: 'interval' }
  | { type: 'schedule' }
  | { type: 'finding'; findingId: string }
  | { type: 'external' }
  | { type: 'manual'; userId: string };

export interface FlowResult {
  outcome: FlowOutcome;
  reasonKey: string;
  detail: Record<string, unknown>;
}

const running = new Set<string>();

async function framesOf(resourceId: string) {
  const live = peekLive(resourceId);
  if (live?.history.length) return live.history;
  return recentFrames(resourceId, 120);
}

interface Plan {
  reasonKey: string;
  params: Record<string, string | number>;
  execute: (() => Promise<Record<string, unknown>>) | null;
}

async function planAction(action: FlowAction, flowName: string, projectId: string, projectSlug: string): Promise<Plan> {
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
    case 'notify':
      return {
        reasonKey: 'flow.reason.notify',
        params: { message: action.message },
        execute: async () => {
          await notify({
            projectId,
            kind: 'flow.acted',
            severity: action.severity,
            titleKey: 'notif.flow.message.title',
            bodyKey: 'notif.flow.message.body',
            params: { flow: flowName, message: action.message },
            link: `/p/${projectSlug}/flows`,
          });
          return { notified: true };
        },
      };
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
      const result = evaluateCondition(condition.data as FlowCondition, await framesOf(condition.data.resourceId), now);
      conditionValue = result.value;
      if (!result.holds) {
        await prisma.flow.update({ where: { id: flowId }, data: { lastRunAt: new Date(now) } });
        return { outcome: 'SKIPPED', reasonKey: 'flow.reason.conditionFalse', detail: { value: result.value } };
      }
    }

    const plan = await planAction(action.data, flow.name, flow.projectId, flow.project.slug);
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
