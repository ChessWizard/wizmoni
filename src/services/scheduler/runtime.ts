import { isPolicyDue } from '@/core/backups/types';
import { cronDue, parseCron } from '@/core/flows/cron';
import { intervalDue } from '@/core/flows/evaluate';
import { clustersAwaitingMembers } from '@/core/clusters/derive';
import { prisma } from '@/services/db/client';
import { notifyOverdue, runPolicy } from '@/services/backups/runner';
import { collectResource } from '@/services/collectors/collect';
import { deployTriggerTick, parseTrigger, runFlow } from '@/services/flows/runner';
import { peekLive } from '@/services/live/cache';
import { enforceRetention, runRollups } from '@/services/metrics/maintenance';
import { metricStore } from '@/services/metrics/schema';
import { pruneNotifications } from '@/services/notifications/notify';
import { retentionSettings } from '@/services/settings/settings';
import { sweepAgentJobs } from '@/services/agent/jobs';
import { reviewTick } from '@/services/claude/analysis';
import { incidentTick } from '@/services/incidents/manager';
import { checkTick } from '@/services/checks/runner';
import { logMetricTick } from '@/services/logmetrics/runner';
import { sloTick } from '@/services/slo/evaluate';
import { statusTick } from '@/services/status/history';
import { flushTraceStats } from '@/services/traces/ingest';
import { traceRetentionTargets } from '@/services/traces/read';
import { enforceSpanRetention } from '@/services/traces/store';
import '@/services/deploys/record';
import '@/services/security/register';
import { chaosTick } from '@/services/planning/chaos';
import { testTick } from '@/services/tests/runner';
import { forecastTick } from '@/services/planning/forecast';
import { costAlertTick } from '@/services/costs/budgets';
import { savingsTick } from '@/services/costs/savings';
import { costTick } from '@/services/costs/sync';
import { exportTick } from '@/services/audit/export';
import { securityTick } from '@/services/security/scan';
import { blockTick } from '@/services/security/block-places';
import { recoverScans, scanTick, securityRetention } from '@/services/security/scans';
import { watchTick } from '@/services/security/watch';
import { deliveryTick } from '@/services/delivery/pipelines';
import { regressionTick } from '@/services/delivery/regression';
import { deployFlowTick } from '@/services/deployflow/runner';
import { deployScheduleTick } from '@/services/deployflow/schedules';
import { reportTick } from '@/services/reports/schedules';
import { periodicTick } from '@/services/claude/periodic';
import { knowledgeTick } from '@/services/knowledge/jobs';
import { helpIndexTick } from '@/services/help/semantic';
import { sourcesTick } from '@/services/bots/sources';
import { storageTick } from '@/services/bots/storage';
import { storeTick } from '@/services/bots/stores/sync';
import { environmentTick } from '@/services/environments/watch';
import { sweepFiles } from '@/services/files/store';
import { onpremTick } from '@/services/onprem/watch';

/**
 * The background work: collectors on each resource's interval, interval flows, backup
 * schedules, the assistant's periodic review, metric rollups and retention. One set of timers per process, kept on globalThis
 * so a dev reload does not start a second one.
 */
interface SchedulerState {
  started: boolean;
  timers: NodeJS.Timeout[];
  resources: { id: string; intervalSec: number; kind: string; clusterId: string | null; stackId: string | null }[];
  resourcesAt: number;
  inFlight: number;
  bootedAt: number;
}

const store = globalThis as typeof globalThis & { __wizmoniScheduler?: SchedulerState };
const MAX_PARALLEL = 8;
const CLUSTER_WAIT_MS = 120_000;

function state(): SchedulerState {
  store.__wizmoniScheduler ??= { started: false, timers: [], resources: [], resourcesAt: 0, inFlight: 0, bootedAt: Date.now() };
  return store.__wizmoniScheduler;
}

function log(message: string, error?: unknown): void {
  const detail = error instanceof Error ? `: ${error.message}` : '';
  console.error(`[wizmoni] ${message}${detail}`);
}

async function collectorTick(): Promise<void> {
  const current = state();
  if (Date.now() - current.resourcesAt > 10_000) {
    current.resources = await prisma.resource.findMany({ where: { enabled: true }, select: { id: true, intervalSec: true, kind: true, clusterId: true, stackId: true } });
    current.resourcesAt = Date.now();
  }
  const waiting = Date.now() - current.bootedAt < CLUSTER_WAIT_MS ? clustersAwaitingMembers(current.resources, (id) => Boolean(peekLive(id)?.collectedAt)) : null;
  for (const resource of current.resources) {
    if (current.inFlight >= MAX_PARALLEL) return;
    if (waiting?.has(resource.id)) continue;
    const live = peekLive(resource.id);
    if (live?.running) continue;
    if (live?.collectedAt && Date.now() - live.collectedAt < resource.intervalSec * 1000) continue;
    current.inFlight += 1;
    void collectResource(resource.id)
      .catch((error) => log(`collection of ${resource.id} failed`, error))
      .finally(() => {
        current.inFlight -= 1;
      });
  }
}

async function flowTick(): Promise<void> {
  const flows = await prisma.flow.findMany({ where: { enabled: true } });
  const now = Date.now();
  for (const flow of flows) {
    const trigger = parseTrigger(flow.trigger);
    if (trigger?.type === 'interval') {
      if (!intervalDue(flow.lastRunAt?.getTime() ?? null, trigger.everySec, now)) continue;
      void runFlow(flow.id, { type: 'interval' }).catch((error) => log(`flow ${flow.name} failed`, error));
    } else if (trigger?.type === 'schedule') {
      const spec = parseCron(trigger.cron);
      const since = Math.max(flow.lastRunAt?.getTime() ?? 0, flow.updatedAt.getTime());
      if (!spec || !cronDue(spec, trigger.timeZone, since, now)) continue;
      void runFlow(flow.id, { type: 'schedule' }).catch((error) => log(`flow ${flow.name} failed`, error));
    }
  }
}

async function backupTick(): Promise<void> {
  const policies = await prisma.backupPolicy.findMany({ where: { enabled: true } });
  const now = Date.now();
  for (const policy of policies) {
    if (!isPolicyDue(policy.lastRunAt?.getTime() ?? null, policy.everyMinutes, now)) continue;
    void runPolicy(policy.id, 'schedule').catch((error) => log(`backup ${policy.name} failed`, error));
  }
  await notifyOverdue(now).catch((error) => log('backup overdue check failed', error));
}

async function rollupTick(): Promise<void> {
  await runRollups();
}

async function retentionTick(): Promise<void> {
  const settings = await retentionSettings();
  await enforceRetention(settings).catch((error) => log('metric retention failed', error));
  await pruneNotifications(settings.notificationDays);
  await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await sweepAgentJobs().catch((error) => log('agent job sweep failed', error));
  await enforceSpanRetention(await traceRetentionTargets(), 7).catch((error) => log('trace retention failed', error));
  await securityRetention().catch((error) => log('security retention failed', error));
}

function every(ms: number, work: () => Promise<void>, firstDelayMs = ms): void {
  let busy = false;
  const runOnce = async () => {
    if (busy) return;
    busy = true;
    try {
      await work();
    } catch (error) {
      log('background job failed', error);
    } finally {
      busy = false;
    }
  };
  const first = setTimeout(() => {
    void runOnce();
    state().timers.push(setInterval(() => void runOnce(), ms));
  }, firstDelayMs);
  state().timers.push(first);
}

export function startScheduler(): void {
  const current = state();
  if (current.started) return;
  current.started = true;
  void metricStore().catch((error) => log('metric store is not ready', error));
  void recoverScans().catch((error) => log('interrupted security scans could not be closed', error));
  every(1_000, collectorTick, 2_000);
  every(5_000, flowTick, 15_000);
  every(5_000, async () => void (await deployTriggerTick()), 17_000);
  every(30_000, backupTick, 60_000);
  every(60_000, rollupTick, 20_000);
  every(60_000, () => reviewTick(), 90_000);
  every(15_000, () => incidentTick(), 25_000);
  every(5_000, () => checkTick(), 12_000);
  every(15_000, () => logMetricTick(), 40_000);
  every(60_000, () => sloTick(), 75_000);
  every(30_000, async () => {
    await flushTraceStats();
  }, 45_000);
  every(3_600_000, retentionTick, 120_000);
  every(10_000, () => chaosTick(), 20_000);
  every(15_000, () => testTick(), 35_000);
  every(10_000, async () => {
    await deployScheduleTick();
    await deployFlowTick();
  }, 30_000);
  every(3_600_000, () => forecastTick(), 300_000);
  every(600_000, () => costTick(), 180_000);
  every(3_600_000, () => costAlertTick(), 420_000);
  every(3_600_000, () => savingsTick(), 600_000);
  every(3_600_000, () => securityTick(), 540_000);
  every(30_000, () => scanTick(), 100_000);
  every(30_000, () => watchTick(), 70_000);
  every(60_000, () => blockTick(), 65_000);
  every(60_000, () => exportTick(), 75_000);
  every(10_000, () => deliveryTick(), 30_000);
  every(60_000, async () => void (await regressionTick()), 90_000);
  every(60_000, () => reportTick(), 50_000);
  every(300_000, () => periodicTick(), 240_000);
  every(3_600_000, () => statusTick(), 660_000);
  every(60_000, () => knowledgeTick(), 45_000);
  every(300_000, () => helpIndexTick(), 60_000);
  every(600_000, async () => void (await sourcesTick()), 150_000);
  every(600_000, () => environmentTick(), 330_000);
  every(3_600_000, async () => void (await sweepFiles()), 200_000);
  every(15_000, () => storeTick(), 28_000);
  every(600_000, async () => void (await storageTick()), 210_000);
  every(60_000, () => onpremTick(), 55_000);
  console.log('[wizmoni] background jobs started');
}
