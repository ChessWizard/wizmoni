import type { Finding, FlowOutcome } from '@prisma/client';
import { adaptiveLimit, autoscaleDecision, cooldownActive, evaluateCondition, quietFor } from '@/core/flows/evaluate';
import type { AttackValues, DeployValues, FlowAction, FlowTrigger } from '@/core/flows/types';
import { ROLLBACK_FROM_TRIGGER, actionSchema, conditionSchema, fillAttackValues, fillDeployValues, isSloCondition, triggerSchema, usesAttackValues, usesDeployValues } from '@/core/flows/types';
import { readIndicator } from '@/core/slo/model';
import { atLeast } from '@/core/rules/types';
import type { Campaign } from '@/core/security/campaigns';
import { ATTACK_GROUP, ATTACK_STAGES } from '@/core/security/attacks';
import { plainAddress } from '@/core/security/block-refusal';
import { placeTitle } from '@/core/security/block-places';
import { scanNameParam, scanScopeSchema } from '@/core/security/scans';
import type { ApiDerived } from '@/core/apis/derive';
import type { WorkerDerived } from '@/core/workers/derive';
import { sameShape } from '@/core/workers/quantity';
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
import type { RegressionEvent } from '@/services/delivery/events';
import { onRegression } from '@/services/delivery/events';
import type { ScanReport } from '@/services/security/engine';
import { onScanFinished, runningScan, startProfile, startScan } from '@/services/security/engine';
import { newInScan } from '@/services/security/alerts';
import { activeAttacks, attackById } from '@/services/security/attacks';
import type { AttackRow } from '@/services/security/attacks';
import { BlockError } from '@/services/security/block-places';
import { blockAddresses, planBlocks } from '@/services/security/blocks';
import type { AttackFacts } from '@/services/security/facts';
import { attackFacts, attackValues, scanFacts } from '@/services/security/facts';
import { campaignOf, onAttack, onSpread } from '@/services/security/watch';
import { assistantSettings } from '@/services/settings/settings';
import { DEFAULT_LOCALE, isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';

export type FlowCause =
  | { type: 'interval' }
  | { type: 'schedule' }
  | { type: 'finding'; findingId: string }
  | { type: 'regression'; deployId: string; resourceId: string }
  | { type: 'deploy'; deployId: string; resourceId: string | null }
  | { type: 'attack'; attackId: string; change: 'started' | 'escalated' | 'spread' }
  | { type: 'scan'; runId: string }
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
  if (error instanceof BlockError) throw new Error(translateDynamic('en', error.key, error.params, error.key));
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

async function localeForText() {
  const language = (await assistantSettings().catch(() => null))?.auto.language ?? DEFAULT_LOCALE;
  return isLocale(language) ? language : DEFAULT_LOCALE;
}

async function causeFacts(projectId: string, cause: FlowCause): Promise<{ facts: AttackFacts; values: AttackValues } | null> {
  if (cause.type !== 'attack') return null;
  const facts = await attackFacts(projectId, cause.attackId);
  return facts ? { facts, values: attackValues(facts, await localeForText()) } : null;
}

interface Attacker {
  address: string;
  requests: number;
  attack: AttackRow;
}

async function attackersOf(projectId: string, cause: FlowCause, minRequests: number): Promise<Attacker[]> {
  const attacks = cause.type === 'attack' ? [await attackById(projectId, cause.attackId)].flatMap((attack) => attack ?? []) : (await activeAttacks(projectId)).filter((attack) => atLeast(attack.severity, 'WARN'));
  const all = new Map<string, Attacker>();
  for (const attack of attacks) {
    for (const source of attack.sources) {
      const before = all.get(source.address);
      if (!before || before.requests < source.requests) all.set(source.address, { address: source.address, requests: source.requests, attack });
    }
  }
  return [...all.values()].filter((item) => item.requests >= minRequests).sort((a, b) => b.requests - a.requests);
}

async function webhookBody(projectId: string, cause: FlowCause, facts: AttackFacts | null): Promise<Record<string, unknown>> {
  if (facts) return { attack: facts };
  if (cause.type === 'scan') return { scan: await scanFacts(projectId, cause.runId, await localeForText()) };
  if (cause.type !== 'finding') return {};
  const finding = await prisma.finding.findFirst({ where: { id: cause.findingId, projectId }, include: { resource: { select: { name: true, kind: true } } } });
  if (!finding) return {};
  return {
    finding: {
      id: finding.id,
      rule: finding.ruleKey,
      title: translateDynamic(await localeForText(), `rule.${finding.ruleKey}.title`, undefined, finding.ruleKey),
      severity: finding.severity,
      subject: finding.subject,
      resource: finding.resource,
      firstSeenAt: finding.firstSeenAt.toISOString(),
    },
  };
}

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
  const [deploy, attack] = await Promise.all([deployValues(projectId, cause), causeFacts(projectId, cause)]);
  const filled = (text: string) => (attack ? fillAttackValues(deploy ? fillDeployValues(text, deploy) : text, attack.values) : deploy ? fillDeployValues(text, deploy) : text);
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
      const message = filled(action.message);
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
            link: attack ? `/p/${projectSlug}/security/attacks/${attack.facts.id}` : `/p/${projectSlug}/flows`,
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
            body: JSON.stringify({ source: 'wizmoni', flow: flowName, project: projectSlug, at: new Date().toISOString(), cause: cause.type, ...(await webhookBody(projectId, cause, attack?.facts ?? null)) }),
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
      if (!attack && Object.values(action.inputs).some(usesAttackValues)) return { reasonKey: 'flow.reason.pipelineNeedsAttack', params, execute: null };
      const inputs = Object.fromEntries(Object.entries(action.inputs).map(([key, value]) => [key, filled(value)]));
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
      if (current && sameShape({ cpu: current.cpuLimit, memory: current.memoryLimit }, action)) {
        return { reasonKey: 'flow.reason.shapeSteady', params: { shape }, execute: null };
      }
      return {
        reasonKey: 'flow.reason.resize',
        params: { current: current?.cpuLimit || current?.memoryLimit ? `${current?.cpuLimit ?? '—'} CPU · ${current?.memoryLimit ?? '—'}` : '—', desired: shape },
        execute: () => resizeWorker(action.workerId, { cpu: action.cpu, memory: action.memory }),
      };
    }
    case 'block': {
      const attackers = new Map((await attackersOf(projectId, cause, action.minRequests)).map((attacker) => [plainAddress(attacker.address), attacker]));
      const plan = await planBlocks(projectId, [...attackers.keys()], { placeIds: action.placeIds });
      if (!plan.places.length) return { reasonKey: 'flow.reason.blockNotReady', params: {}, execute: null };
      const free = plan.blocks.filter((block) => !block.refusal).map((block) => block.address);
      const chosen = free.slice(0, action.most);
      if (!chosen.length) return { reasonKey: attackers.size ? 'flow.reason.blockRefused' : 'flow.reason.blockNone', params: { min: action.minRequests, count: attackers.size }, execute: null };
      const hours = action.hours ?? plan.settings.hours;
      const locale = await localeForText();
      const say = (key: string, params?: Record<string, string | number>) => translateDynamic(locale, key, params, key);
      const names = plan.places.map((place) => placeTitle(place, say));
      const shown = chosen.slice(0, 5);
      const params = { count: chosen.length, addresses: chosen.length > shown.length ? `${shown.join(', ')} +${chosen.length - shown.length}` : shown.join(', '), hours, method: names.join(', ') };
      return {
        reasonKey: hours ? 'flow.reason.block' : 'flow.reason.blockForever',
        params,
        execute: async () => {
          const about = (address: string) => {
            const attack = attackers.get(address)?.attack;
            return attack ? { reason: say(`attack.type.${attack.type}`), attackId: attack.id } : undefined;
          };
          const outcome = await blockAddresses(projectId, { addresses: chosen, hours, reason: '', origin: 'flow', by: flowName, placeIds: action.placeIds, about });
          const [refusal] = outcome.refused;
          if (refusal && !outcome.added.length && !outcome.extended.length) readable(new BlockError(refusal.key, refusal.params));
          const problems = outcome.places.flatMap((place) => (place.state.problem ? [{ place: placeTitle(place, say), problem: say(place.state.problem.key, place.state.problem.params) }] : []));
          if (problems.length && problems.length === outcome.places.length) throw new Error(problems.map((item) => `${item.place}: ${item.problem}`).join('\n'));
          return { blocked: [...outcome.added, ...outcome.extended], places: names, failed: outcome.refused.map((item) => ({ address: item.address, error: say(item.key, item.params) })), problems };
        },
      };
    }
    case 'scan': {
      const profile = action.profileId ? await prisma.securityScanProfile.findFirst({ where: { id: action.profileId, projectId }, select: { id: true, name: true } }) : null;
      if (action.profileId && !profile) return { reasonKey: 'flow.reason.scanMissing', params: {}, execute: null };
      if (runningScan(projectId)) return { reasonKey: 'flow.reason.scanBusy', params: {}, execute: null };
      const resource = attack?.facts.resource ?? null;
      return {
        reasonKey: profile ? 'flow.reason.scan' : resource ? 'flow.reason.scanResource' : 'flow.reason.scanProject',
        params: { name: profile ? scanNameParam(profile.name) : '', resource: resource?.name ?? '' },
        execute: async () => {
          const started = profile
            ? await startProfile(projectId, profile.id, 'flow', null)
            : await startScan({ projectId, name: flowName, scope: scanScopeSchema.parse({ resourceIds: resource ? [resource.id] : [] }), trigger: 'flow' });
          return { scanId: started?.runId ?? null };
        },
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

    const unhurried = cause.type === 'attack' && action.data.type === 'block';
    if (cause.type !== 'manual' && !unhurried && cooldownActive(flow.lastActedAt?.getTime() ?? null, flow.cooldownSec, now)) {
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
      if (outcome.unchanged === true) return record('SKIPPED', 'flow.reason.unchanged', { ...detail, outcome });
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

const lanes = new Map<string, Promise<unknown>>();
const LANE_WAIT_MS = 60_000;

async function whenFree(flowId: string): Promise<void> {
  const until = Date.now() + LANE_WAIT_MS;
  while (running.has(flowId) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 250));
}

function runInTurn(flowId: string, cause: FlowCause): Promise<unknown> {
  const before = lanes.get(flowId) ?? Promise.resolve();
  const next = before
    .then(() => whenFree(flowId))
    .then(() => runFlow(flowId, cause))
    .catch(() => undefined);
  lanes.set(flowId, next);
  void next.then(() => {
    if (lanes.get(flowId) === next) lanes.delete(flowId);
  });
  return next;
}

export function flowsSettled(): Promise<unknown> {
  return Promise.all(lanes.values());
}

async function onAttackSeen(projectId: string, attack: Campaign, resourceId: string, change: 'started' | 'escalated' | 'spread'): Promise<void> {
  const flows = await prisma.flow.findMany({ where: { projectId, enabled: true } });
  for (const flow of flows) {
    const trigger = parseTrigger(flow.trigger);
    if (trigger?.type !== 'attack') continue;
    if (trigger.groups.length && !trigger.groups.includes(ATTACK_GROUP[attack.type])) continue;
    if (trigger.resourceIds.length && !trigger.resourceIds.includes(resourceId)) continue;
    if (!atLeast(attack.severity, trigger.minSeverity)) continue;
    if (ATTACK_STAGES.indexOf(attack.stage) < ATTACK_STAGES.indexOf(trigger.minStage)) continue;
    if (change === 'spread' && (flow.action as { type?: string } | null)?.type !== 'block') continue;
    void runInTurn(flow.id, { type: 'attack', attackId: attack.id, change });
  }
}

onAttack((change) => onAttackSeen(change.projectId, campaignOf(change.attack), change.attack.resourceId, change.change), 'flows');
onSpread((spread) => onAttackSeen(spread.projectId, campaignOf(spread.attack), spread.attack.resourceId, 'spread'), 'flows');

export async function onScanDone(report: ScanReport): Promise<void> {
  if (report.run.trigger === 'flow') return;
  const flows = await prisma.flow.findMany({ where: { projectId: report.run.projectId, enabled: true } });
  for (const flow of flows) {
    const trigger = parseTrigger(flow.trigger);
    if (trigger?.type !== 'scan') continue;
    if (trigger.profileIds.length && (!report.run.profileId || !trigger.profileIds.includes(report.run.profileId))) continue;
    if (!newInScan(report, trigger.minSeverity).length) continue;
    void runInTurn(flow.id, { type: 'scan', runId: report.run.id });
  }
}

onScanFinished((report) => onScanDone(report), 'flows');

const DEPLOY_FRESH_MS = 3 * 3_600_000;
const DEPLOY_SETTLE_MS = 2_000;

/** Starts the flows of new deploys. A deploy is recorded by whichever process hears of it first, so they are picked up from the database, each one once. */
export async function deployTriggerTick(now = Date.now()): Promise<number> {
  const fresh = new Date(now - DEPLOY_FRESH_MS);
  const landed = await prisma.deployMarker.findMany({
    where: { flowsAt: null, createdAt: { gte: fresh, lte: new Date(now - DEPLOY_SETTLE_MS) }, at: { gte: fresh } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 100,
    select: { id: true, projectId: true, resourceId: true },
  });
  let taken = 0;
  for (const deploy of landed) {
    const { count } = await prisma.deployMarker.updateMany({ where: { id: deploy.id, flowsAt: null }, data: { flowsAt: new Date(now) } });
    if (!count) continue;
    taken += 1;
    const flows = await prisma.flow.findMany({ where: { projectId: deploy.projectId, enabled: true } });
    for (const flow of flows) {
      const trigger = parseTrigger(flow.trigger);
      if (trigger?.type !== 'deploy') continue;
      if (trigger.resourceIds.length && (!deploy.resourceId || !trigger.resourceIds.includes(deploy.resourceId))) continue;
      void runInTurn(flow.id, { type: 'deploy', deployId: deploy.id, resourceId: deploy.resourceId });
    }
  }
  return taken;
}
