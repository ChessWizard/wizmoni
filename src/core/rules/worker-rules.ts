import { mean } from '../metrics/flatten';
import type { WorkerDerived } from '../workers/derive';
import { CONFIRM_GAP, CONFIRM_STATE } from '../insights/confirm';
import { platformGap } from './failure';
import type { RuleDefinition, RuleHit } from './types';
import { lastValues, sustainedMin as sustained } from './types';
import { readinessReason } from '../workers/instances';

function worker(derived: unknown): WorkerDerived | null {
  return derived && (derived as { kind?: string }).kind === 'worker' ? (derived as WorkerDerived) : null;
}

function service(derived: unknown): WorkerDerived | null {
  const current = worker(derived);
  return current && !current.platformInfo.job ? current : null;
}

export const capacityShort: RuleDefinition<{ _: boolean }> = {
  key: 'worker.capacity.short',
  appliesTo: 'worker',
  category: 'capacity',
  defaults: { _: true },
  fixes: 3,
  evaluate({ derived }) {
    const current = service(derived);
    if (!current || current.instances === null) return [];
    const hits: RuleHit[] = [];
    for (const item of current.consumes) {
      const required = item.capacity.requiredInstances;
      if (required === null || item.capacity.requiredIsUpperBound) continue;
      if (required <= current.instances && !item.capacity.exceedsMax) continue;
      hits.push({
        subject: `relation:${item.relationId}`,
        severity: item.capacity.exceedsMax ? 'CRIT' : 'WARN',
        params: {
          consumer: `${item.stream}/${item.consumer || item.subject}`,
          required,
          instances: current.instances,
          max: current.platformInfo.maxInstances ?? '—',
        },
        evidence: {
          arrivalRate: item.arrivalRate,
          perInstanceRate: item.capacity.perInstanceRate,
          rateSource: item.capacity.rateSource,
          utilization: item.capacity.utilization,
        },
      });
    }
    return hits;
  },
};

export const noInstances: RuleDefinition<{ _: boolean }> = {
  key: 'worker.no_instances',
  appliesTo: 'worker',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = service(derived);
    if (!current || current.instances !== 0 || current.throughput.backlog === 0) return [];
    if (current.platform !== 'none' && !current.platformInfo.reachable) return [];
    return [
      {
        subject: 'instances',
        severity: 'CRIT',
        params: { backlog: current.throughput.backlog },
        evidence: { source: current.instancesSource, backlog: current.throughput.backlog },
      },
    ];
  },
};

export const cpuThrottled: RuleDefinition<{ _: boolean }> = {
  key: 'worker.cpu_throttled',
  appliesTo: 'worker',
  category: 'performance',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = worker(derived);
    if (!current || current.platformInfo.cpuThrottled !== true) return [];
    if (current.consumes.length === 0 && current.produces.length === 0) return [];
    return [{ subject: 'platform', severity: 'WARN', params: {}, evidence: { platform: current.platform } }];
  },
};

/**
 * Messages coming in and nothing going out to a stream the worker writes. A dead-letter
 * stream is left out, since it is quiet whenever nothing fails, and so is a window with too
 * little input for silence to mean anything: at a few messages a minute an output stream is
 * often empty between two samples.
 */
export const outputSilent: RuleDefinition<{ windowFrames: number; minMessages: number }> = {
  key: 'worker.output.silent',
  appliesTo: 'worker',
  category: 'availability',
  defaults: { windowFrames: 6, minMessages: 20 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = service(derived);
    if (!current || current.consumes.length === 0) return [];
    const input = mean(lastValues(history, 'worker.arrival_rate', params.windowFrames));
    if (!input || input <= 0) return [];
    const window = history.slice(-params.windowFrames);
    const spanSec = window.length > 1 ? (window[window.length - 1].at - window[0].at) / 1000 : 0;
    if (input * spanSec < params.minMessages) return [];
    const hits: RuleHit[] = [];
    for (const item of current.produces) {
      if (item.isDlq) continue;
      const output = lastValues(history, `out.${item.relationId}.pub_rate`, params.windowFrames);
      if (output.length < params.windowFrames || output.some((value) => value > 0)) continue;
      hits.push({
        subject: `relation:${item.relationId}`,
        severity: 'CRIT',
        params: { stream: item.stream, input: Math.round(input * 10) / 10 },
        evidence: { inputRate: input, stream: item.stream },
      });
    }
    return hits;
  },
};

export const platformUnreachable: RuleDefinition<{ _: boolean }> = {
  key: 'worker.platform.unreachable',
  appliesTo: 'worker',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_GAP,
  whenFailed: true,
  evaluate({ derived, error, reach }) {
    return platformGap(worker(derived), error, reach);
  },
};

/** Memory close to the limit for several collections: the next spike is an out-of-memory kill. */
export const memoryHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'worker.memory.high',
  appliesTo: 'worker',
  category: 'performance',
  defaults: { warnPct: 85, critPct: 95, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = worker(derived);
    if (!current) return [];
    const lowest = sustained(history, 'platform.memory', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'platform',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), limit: current.platformInfo.memoryLimit ?? '—' },
        evidence: { memoryLimit: current.platformInfo.memoryLimit, instances: current.instances },
      },
    ];
  },
};

/** CPU busy for every collection in the window: the instances cannot do more work. */
export const cpuHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'worker.cpu.high',
  appliesTo: 'worker',
  category: 'performance',
  defaults: { warnPct: 85, critPct: 95, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = worker(derived);
    if (!current) return [];
    const lowest = sustained(history, 'platform.cpu', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'platform',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), limit: current.platformInfo.cpuLimit ?? '—', instances: current.instances ?? '—' },
        evidence: { cpuLimit: current.platformInfo.cpuLimit, backlog: current.throughput.backlog },
      },
    ];
  },
};

/** Instances restarting: crashes, failed health checks or out-of-memory kills. */
export const restarting: RuleDefinition<{ windowFrames: number; minRestarts: number; critRestarts: number }> = {
  key: 'worker.restarts',
  appliesTo: 'worker',
  category: 'availability',
  defaults: { windowFrames: 30, minRestarts: 2, critRestarts: 5 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = service(derived);
    if (!current) return [];
    const recent = lastValues(history, 'platform.restarts', params.windowFrames);
    if (recent.length < 2) return [];
    const count = recent[recent.length - 1] - recent[0];
    if (count < params.minRestarts) return [];
    return [
      {
        subject: 'platform',
        severity: count >= params.critRestarts ? 'CRIT' : 'WARN',
        params: { count, total: current.platformInfo.restarts ?? count },
        evidence: { restarts: recent },
      },
    ];
  },
};

/** At the platform's maximum with work waiting: autoscaling has nowhere left to go. */
export const atMaxInstances: RuleDefinition<{ _: boolean }> = {
  key: 'worker.at_max',
  appliesTo: 'worker',
  category: 'capacity',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = service(derived);
    const max = current?.platformInfo.maxInstances ?? null;
    if (!current || current.instances === null || max === null || max <= 0 || current.instances < max) return [];
    const busy = current.throughput.backlog > 0 || current.consumes.some((item) => (item.capacity.utilization ?? 0) >= 0.9);
    if (!busy) return [];
    return [
      {
        subject: 'instances',
        severity: 'CRIT',
        params: { instances: current.instances, max, backlog: current.throughput.backlog },
        evidence: { utilization: current.consumes.map((item) => item.capacity.utilization) },
      },
    ];
  },
};

/** The platform says the current revision or replicas are not ready to serve. */
export const notReady: RuleDefinition<{ forFrames: number }> = {
  key: 'worker.not_ready',
  appliesTo: 'worker',
  category: 'availability',
  defaults: { forFrames: 2 },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived, history, params }) {
    const current = service(derived);
    if (!current || current.platformInfo.ready !== false) return [];
    const recent = lastValues(history, 'platform.ready', params.forFrames);
    if (recent.length < params.forFrames || recent.some((value) => value > 0)) return [];
    return [
      {
        subject: 'platform',
        severity: 'CRIT',
        params: readinessReason(current.platformInfo),
        evidence: { revision: current.platformInfo.revision, instances: current.instances, note: current.platformInfo.note ?? null },
      },
    ];
  },
};

/** A relation pointing at a consumer or stream NATS no longer has: the worker's figures stop meaning anything. */
export const relationMissing: RuleDefinition<{ _: boolean }> = {
  key: 'worker.relation.missing',
  appliesTo: 'worker',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = worker(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const item of current.consumes.filter((entry) => !entry.found && entry.mode === 'durable')) {
      hits.push({ subject: `relation:${item.relationId}`, severity: 'WARN', params: { target: `${item.stream}/${item.consumer}` }, evidence: { stream: item.stream, consumer: item.consumer } });
    }
    for (const item of current.produces.filter((entry) => !entry.found)) {
      hits.push({ subject: `relation:${item.relationId}`, severity: 'WARN', params: { target: item.stream }, evidence: { stream: item.stream } });
    }
    return hits;
  },
};

/** Far more instances than the measured traffic needs: capacity paid for and not used. */
export const overProvisioned: RuleDefinition<{ factor: number; windowFrames: number }> = {
  key: 'worker.overprovisioned',
  appliesTo: 'worker',
  category: 'capacity',
  defaults: { factor: 3, windowFrames: 30 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = service(derived);
    if (!current || current.instances === null || current.instances <= 1 || current.consumes.length === 0) return [];
    if (current.consumes.some((item) => item.capacity.requiredInstances === null || item.capacity.requiredIsUpperBound || item.capacity.rateSource === 'lower-bound')) return [];
    const peaks = current.consumes.map((item) => Math.max(item.capacity.requiredInstances ?? 0, ...lastValues(history, `rel.${item.relationId}.required_instances`, params.windowFrames)));
    const required = Math.max(1, ...peaks, current.platformInfo.minInstances ?? 1);
    if (required * params.factor > current.instances) return [];
    return [
      {
        subject: 'instances',
        severity: 'INFO',
        params: { instances: current.instances, required },
        evidence: { peaks, minInstances: current.platformInfo.minInstances },
      },
    ];
  },
};

export const jobFailed: RuleDefinition<{ _: boolean }> = {
  key: 'worker.job_failed',
  appliesTo: 'worker',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = worker(derived);
    const job = current?.platformInfo.job;
    if (!job || job.lastState !== 'failed') return [];
    return [{ subject: 'platform', severity: 'CRIT', params: { execution: job.lastFinished ?? '—' }, evidence: { execution: job.lastFinished } }];
  },
};

export const WORKER_RULES = [
  capacityShort,
  noInstances,
  cpuThrottled,
  outputSilent,
  platformUnreachable,
  memoryHigh,
  cpuHigh,
  restarting,
  atMaxInstances,
  notReady,
  jobFailed,
  relationMissing,
  overProvisioned,
];
