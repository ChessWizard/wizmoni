import { CONFIRM_STATE } from '../insights/confirm';
import type { ResourceKind } from '../resources/kinds';
import type { PlatformInfo } from '../workers/derive';
import { memoryText, readinessReason } from '../workers/instances';
import type { HistoryFrame, RuleDefinition } from './types';
import { lastValues, sustainedMin } from './types';

function infoOf(derived: unknown): PlatformInfo | null {
  return (derived as { platformInfo?: PlatformInfo | null } | null)?.platformInfo ?? null;
}

export function restartsRule(kind: ResourceKind): RuleDefinition<{ windowFrames: number; minRestarts: number; critRestarts: number }> {
  return {
    key: `${kind}.restarts`,
    appliesTo: kind,
    category: 'availability',
    defaults: { windowFrames: 30, minRestarts: 2, critRestarts: 5 },
    fixes: 2,
    evaluate({ derived, history, params }) {
      const info = infoOf(derived);
      const recent = lastValues(history, 'platform.restarts', params.windowFrames);
      if (!info || recent.length < 2) return [];
      const count = recent[recent.length - 1] - recent[0];
      if (count < params.minRestarts) return [];
      return [{ subject: 'platform', severity: count >= params.critRestarts ? 'CRIT' : 'WARN', params: { count, total: info.restarts ?? count }, evidence: { restarts: recent } }];
    },
  };
}

export function hostMemoryRule(kind: ResourceKind, key = `${kind}.memory.high`): RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> {
  return {
    key,
    appliesTo: kind,
    category: 'capacity',
    defaults: { warnPct: 85, critPct: 95, windowFrames: 5 },
    fixes: 2,
    evaluate({ derived, history, params }) {
      const info = infoOf(derived);
      const lowest = sustainedMin(history, 'platform.memory', params.windowFrames);
      if (!info?.memoryLimit || lowest === null || lowest < params.warnPct) return [];
      return [{ subject: 'platform', severity: lowest >= params.critPct ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest), limit: info.memoryLimit }, evidence: { memoryLimit: info.memoryLimit, instances: info.instances } }];
    },
  };
}

export function notReadyRule(kind: ResourceKind): RuleDefinition<{ forFrames: number }> {
  return {
    key: `${kind}.not_ready`,
    appliesTo: kind,
    category: 'availability',
    defaults: { forFrames: 2 },
    fixes: 2,
    confirm: CONFIRM_STATE,
    evaluate({ derived, history, params }) {
      const info = infoOf(derived);
      if (!info || info.ready !== false) return [];
      const recent = lastValues(history, 'platform.ready', params.forFrames);
      if (recent.length < params.forFrames || recent.some((value) => value > 0)) return [];
      return [{ subject: 'platform', severity: 'CRIT', params: readinessReason(info), evidence: { revision: info.revision, note: info.note ?? null } }];
    },
  };
}

/** The storage of the machine or the managed database a server lives on, as its cloud measures it. */
export function hostDiskRule(kind: ResourceKind): RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> {
  return {
    key: `${kind}.host_disk.high`,
    appliesTo: kind,
    category: 'capacity',
    defaults: { warnPct: 80, critPct: 92, windowFrames: 3 },
    fixes: 3,
    evaluate({ derived, history, params }) {
      const disk = infoOf(derived)?.disk;
      const lowest = sustainedMin(history, 'platform.disk_pct', params.windowFrames);
      if (!disk || lowest === null || lowest < params.warnPct) return [];
      return [{ subject: 'disk', severity: lowest >= params.critPct ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest), used: memoryText(disk.used) ?? '—', size: memoryText(disk.size) ?? '—' }, evidence: { disk } }];
    },
  };
}

/** The rules of a server that runs in a container, a pod, on a machine or as a service wizmoni can ask: whether it is ready, restarts or runs out of memory or storage. */
export function hostRules(kind: ResourceKind): RuleDefinition[] {
  return [notReadyRule(kind), restartsRule(kind), hostMemoryRule(kind, `${kind}.host_memory.high`), hostDiskRule(kind)] as unknown as RuleDefinition[];
}

export interface RequestWindow {
  requests: number;
  failed: number;
  pct: number;
  minutes: number;
}

export function requestWindow(history: readonly HistoryFrame[], frames: number, rateKey: string, pctKey: string): RequestWindow | null {
  const window = history.slice(-frames);
  if (window.length < frames) return null;
  let requests = 0;
  let failed = 0;
  let measured = 0;
  for (let index = 1; index < window.length; index += 1) {
    const rate = window[index].values[rateKey];
    if (typeof rate !== 'number') continue;
    const count = rate * Math.min(120, Math.max(0, (window[index].at - window[index - 1].at) / 1000));
    const pct = window[index].values[pctKey];
    requests += count;
    if (typeof pct === 'number') {
      failed += (count * pct) / 100;
      measured += count;
    }
  }
  if (measured <= 0) return null;
  return { requests, failed, pct: (failed / measured) * 100, minutes: Math.max(1, Math.round((window[window.length - 1].at - window[0].at) / 60_000)) };
}
