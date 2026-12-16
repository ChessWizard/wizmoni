import { compareVersions } from '../nats/monitor';
import type { NatsDerived } from '../nats/derive';
import { mean } from '../metrics/flatten';
import type { ForecastParams } from './forecast';
import { FORECAST_DEFAULTS, forecastTo, trendEvidence } from './forecast';
import { CONFIRM_REPEAT, CONFIRM_STATE } from '../insights/confirm';
import { failureParams } from '../insights/reach';
import { downRule, unreadableRule } from './failure';
import type { RuleDefinition, RuleHit } from './types';
import { lastValues } from './types';

function nats(derived: unknown): NatsDerived | null {
  return derived && (derived as { kind?: string }).kind === 'nats' ? (derived as NatsDerived) : null;
}

const GB = 1024 ** 3;
const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

export const natsDown: RuleDefinition<{ _: boolean }> = downRule('nats', 2, ({ derived, reach }) => {
  const server = nats(derived);
  if (!server || server.server.healthy) return [];
  const reason = server.server.healthError ?? 'healthz';
  return [{ subject: 'server', severity: 'CRIT', params: failureParams(reason, 'server', reach), evidence: { healthz: reason } }];
});

export const natsUnreadable = unreadableRule('nats', 3);

export const jetstreamOff: RuleDefinition<{ _: boolean }> = {
  key: 'nats.jetstream.off',
  appliesTo: 'nats',
  category: 'configuration',
  defaults: { _: true },
  fixes: 1,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server || server.jetstream.enabled) return [];
    return [{ subject: 'jetstream', severity: 'WARN', params: {}, evidence: { storageMax: server.jetstream.storageMax } }];
  },
};

export const storageUsage: RuleDefinition<{ warnPct: number; critPct: number }> = {
  key: 'nats.storage.usage',
  appliesTo: 'nats',
  category: 'capacity',
  defaults: { warnPct: 70, critPct: 85 },
  fixes: 3,
  evaluate({ derived, params }) {
    const server = nats(derived);
    if (!server || server.jetstream.storagePct === null) return [];
    const pct = server.jetstream.storagePct * 100;
    if (pct < params.warnPct) return [];
    return [
      {
        subject: 'jetstream',
        severity: pct >= params.critPct ? 'CRIT' : 'WARN',
        params: {
          pct: round(pct),
          usedGb: round(server.jetstream.storageUsed / GB, 2),
          maxGb: round(server.jetstream.storageMax / GB, 2),
        },
        evidence: { storageUsed: server.jetstream.storageUsed, storageMax: server.jetstream.storageMax },
      },
    ];
  },
};

/** At the rate of the recent past JetStream reaches max_storage soon; publishes then fail with "insufficient resources". */
export const storageForecast: RuleDefinition<ForecastParams> = {
  key: 'nats.storage.forecast',
  appliesTo: 'nats',
  category: 'capacity',
  defaults: FORECAST_DEFAULTS,
  fixes: 3,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server || server.jetstream.storageMax <= 0) return [];
    const forecast = forecastTo(history, 'js.storage', server.jetstream.storageMax, params);
    if (!forecast) return [];
    return [
      {
        subject: 'jetstream',
        severity: forecast.hours <= params.critHours ? 'CRIT' : 'WARN',
        params: {
          hours: round(forecast.hours),
          rate: round((forecast.trend.slope * 3600) / GB, 2),
          usedGb: round(server.jetstream.storageUsed / GB, 2),
          maxGb: round(server.jetstream.storageMax / GB, 2),
          window: Math.round(forecast.trend.spanSec / 60),
        },
        evidence: { storageUsed: server.jetstream.storageUsed, storageMax: server.jetstream.storageMax, trend: trendEvidence(forecast.trend) },
      },
    ];
  },
};

export const storageProjection: RuleDefinition<{ warnRatio: number; critRatio: number; windowFrames: number }> = {
  key: 'nats.storage.projection',
  appliesTo: 'nats',
  category: 'capacity',
  defaults: { warnRatio: 0.8, critRatio: 1, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, params, history }) {
    const server = nats(derived);
    if (!server || server.jetstream.storageMax <= 0) return [];
    const smoothed = mean(lastValues(history, 'js.projected_storage', params.windowFrames));
    const projected = smoothed ?? server.jetstream.projectedStorage;
    if (projected === null) return [];
    const ratio = projected / server.jetstream.storageMax;
    if (ratio < params.warnRatio) return [];
    const top = [...server.streams]
      .filter((stream) => stream.projectedBytes !== null)
      .sort((a, b) => (b.projectedBytes ?? 0) - (a.projectedBytes ?? 0))
      .slice(0, 5)
      .map((stream) => ({ stream: stream.name, projectedBytes: stream.projectedBytes, maxAgeSec: stream.maxAgeSec }));
    return [
      {
        subject: 'jetstream',
        severity: ratio >= params.critRatio ? 'CRIT' : 'WARN',
        params: {
          projectedGb: round(projected / GB, 2),
          maxGb: round(server.jetstream.storageMax / GB, 2),
          pct: round(ratio * 100),
        },
        evidence: { projected, storageMax: server.jetstream.storageMax, streams: top },
      },
    ];
  },
};

const VOLATILE_DIR = /^\/(tmp|var\/tmp|dev\/shm|run)(\/|$)/;

export const volatileStore: RuleDefinition<{ _: boolean }> = {
  key: 'nats.store.volatile',
  appliesTo: 'nats',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server || !server.jetstream.storeDir || !VOLATILE_DIR.test(server.jetstream.storeDir)) return [];
    return [
      {
        subject: 'jetstream',
        severity: 'CRIT',
        params: { dir: server.jetstream.storeDir },
        evidence: { storeDir: server.jetstream.storeDir, syncIntervalSec: server.jetstream.syncIntervalSec },
      },
    ];
  },
};

export const slowConsumers: RuleDefinition<{ windowFrames: number }> = {
  key: 'nats.slow_consumers',
  appliesTo: 'nats',
  category: 'performance',
  defaults: { windowFrames: 30 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const values = lastValues(history, 'server.slow_consumers', params.windowFrames);
    if (values.length < 2) return [];
    const increase = values[values.length - 1] - values[0];
    if (increase <= 0) return [];
    const backedUp = server.connections
      .filter((connection) => connection.pendingBytes > 0)
      .map((connection) => ({ name: connection.name, ip: connection.ip, pendingBytes: connection.pendingBytes }));
    return [
      {
        subject: 'server',
        severity: 'WARN',
        params: { count: increase, total: server.server.slowConsumers },
        evidence: { increase, total: server.server.slowConsumers, backedUp },
      },
    ];
  },
};

export const versionMin: RuleDefinition<{ minVersion: string }> = {
  key: 'nats.version.min',
  appliesTo: 'nats',
  category: 'configuration',
  defaults: { minVersion: '2.11.0' },
  fixes: 1,
  evaluate({ derived, params }) {
    const server = nats(derived);
    if (!server || !server.server.version) return [];
    if (compareVersions(server.server.version, params.minVersion) >= 0) return [];
    return [
      {
        subject: 'server',
        severity: 'INFO',
        params: { version: server.server.version, minVersion: params.minVersion },
        evidence: { version: server.server.version, go: server.server.go },
      },
    ];
  },
};

export const monitorPublic: RuleDefinition<{ _: boolean }> = {
  key: 'nats.monitor.public',
  appliesTo: 'nats',
  category: 'security',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived, resource }) {
    const server = nats(derived);
    if (!server || server.server.monitorPublic !== true) return [];
    const config = resource.config as { monitorUrl?: string };
    return [{ subject: 'monitor', severity: 'WARN', params: { url: config.monitorUrl ?? '' }, evidence: {} }];
  },
};

export const plaintextClient: RuleDefinition<{ _: boolean }> = {
  key: 'nats.client.plaintext',
  appliesTo: 'nats',
  category: 'security',
  defaults: { _: true },
  fixes: 1,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server || server.server.monitorPublic !== true || server.server.tlsRequired) return [];
    return [
      {
        subject: 'client',
        severity: 'INFO',
        params: {},
        evidence: { authRequired: server.server.authRequired, tlsRequired: server.server.tlsRequired },
      },
    ];
  },
};

export const streamNoByteLimit: RuleDefinition<{ warnShare: number }> = {
  key: 'stream.no_byte_limit',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'capacity',
  defaults: { warnShare: 0.25 },
  fixes: 2,
  evaluate({ derived, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const stream of server.streams) {
      if (stream.maxBytes > 0 || stream.maxMsgs > 0) continue;
      const share =
        stream.projectedBytes !== null && server.jetstream.storageMax > 0
          ? stream.projectedBytes / server.jetstream.storageMax
          : null;
      hits.push({
        subject: `stream:${stream.name}`,
        severity: share !== null && share >= params.warnShare ? 'WARN' : 'INFO',
        params: {
          stream: stream.name,
          maxAgeH: round(stream.maxAgeSec / 3600),
          projectedGb: stream.projectedBytes === null ? '—' : round(stream.projectedBytes / GB, 2),
        },
        evidence: { maxAgeSec: stream.maxAgeSec, projectedBytes: stream.projectedBytes, share },
      });
    }
    return hits;
  },
};

export const dlqActivity: RuleDefinition<{ windowFrames: number }> = {
  key: 'stream.dlq.activity',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'performance',
  defaults: { windowFrames: 30 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const stream of server.streams.filter((item) => item.isDlq && item.messages > 0)) {
      const recent = mean(lastValues(history, `stream.${stream.name}.pub_rate`, params.windowFrames)) ?? 0;
      hits.push({
        subject: `stream:${stream.name}`,
        severity: recent > 0 ? 'WARN' : 'INFO',
        params: { stream: stream.name, messages: stream.messages, perHour: round(recent * 3600) },
        evidence: { messages: stream.messages, pubRate: recent, oldestAgeSec: stream.oldestAgeSec },
      });
    }
    return hits;
  },
};

export const consumerSaturated: RuleDefinition<{ critRatio: number; forFrames: number }> = {
  key: 'consumer.saturated',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'performance',
  defaults: { critRatio: 0.9, forFrames: 2 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      if (consumer.saturation === null || consumer.saturation < params.critRatio) continue;
      const recent = lastValues(history, `consumer.${consumer.key}.saturation`, params.forFrames);
      if (recent.length >= params.forFrames && recent.some((value) => value < params.critRatio * 100)) continue;
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: 'CRIT',
        params: { consumer: consumer.key, ackPending: consumer.ackPending, max: consumer.maxAckPending },
        evidence: {
          pending: consumer.pending,
          ackPending: consumer.ackPending,
          maxAckPending: consumer.maxAckPending,
          ackRate: consumer.ackRate,
          arrivalRate: consumer.arrivalRate,
          instances: consumer.instances,
          ackWaitSec: consumer.ackWaitSec,
        },
      });
    }
    return hits;
  },
};

export const backlogGrowing: RuleDefinition<{ windowFrames: number; minGrowing: number; minBacklog: number; critBacklog: number }> = {
  key: 'consumer.backlog.growing',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'performance',
  defaults: { windowFrames: 6, minGrowing: 4, minBacklog: 100, critBacklog: 10_000 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      if (consumer.backlog < params.minBacklog) continue;
      const growth = lastValues(history, `consumer.${consumer.key}.backlog_growth`, params.windowFrames);
      const growing = growth.filter((value) => value > 0).length;
      if (growing < params.minGrowing) continue;
      const perMinute = (mean(growth) ?? 0) * 60;
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: consumer.backlog >= params.critBacklog ? 'CRIT' : 'WARN',
        params: { consumer: consumer.key, backlog: consumer.backlog, perMinute: round(perMinute) },
        evidence: {
          backlog: consumer.backlog,
          growthPerSec: mean(growth),
          ackRate: consumer.ackRate,
          arrivalRate: consumer.arrivalRate,
        },
      });
    }
    return hits;
  },
};

export const consumerUnbound: RuleDefinition<{ _: boolean }> = {
  key: 'consumer.unbound',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server) return [];
    return server.consumers
      .filter((consumer) => consumer.push && consumer.pushBound === false && consumer.backlog > 0)
      .map((consumer) => ({
        subject: `consumer:${consumer.key}`,
        severity: 'CRIT' as const,
        params: { consumer: consumer.key, backlog: consumer.backlog },
        evidence: { deliverSubject: consumer.deliverSubject, deliverGroup: consumer.deliverGroup, backlog: consumer.backlog },
      }));
  },
};

/** The frames of the last `seconds`, oldest first, and how much time they span. */
function framesWithin(history: { at: number; values: Record<string, number> }[], now: number, seconds: number) {
  const frames = history.filter((frame) => frame.at >= now - seconds * 1000);
  const spanSec = frames.length >= 2 ? ((frames[frames.length - 1] as { at: number }).at - (frames[0] as { at: number }).at) / 1000 : 0;
  return { frames, spanSec };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/**
 * Redelivery that costs something. NATS redelivers a message when the consumer does not
 * acknowledge it within ack_wait, and when the application asks for it (a nak, usually
 * with a delay, to retry later). A bounded policy that retries a few messages while the
 * consumer keeps up is the retry working as designed (`consumer.retrying`); this rule
 * fires only when redelivery is a real share of the work, when it keeps growing, or when
 * nothing bounds it, and only with enough deliveries in the window to judge a share.
 */
export const redelivery: RuleDefinition<{ windowFrames: number; minDeliveries: number; maxAmplification: number; minRedelivered: number; persistFrames: number }> = {
  key: 'consumer.redelivery',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'performance',
  defaults: { windowFrames: 12, minDeliveries: 30, maxAmplification: 1.5, minRedelivered: 10, persistFrames: 12 },
  fixes: 4,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      if (consumer.ackPolicy.toLowerCase() === 'none') continue;
      const prefix = `consumer.${consumer.key}`;
      const delivered = sum(lastValues(history, `${prefix}.delivered_delta`, params.windowFrames));
      const settled = sum(lastValues(history, `${prefix}.settled_delta`, params.windowFrames));
      const amplification = delivered >= params.minDeliveries && settled > 0 ? delivered / settled : null;
      const marked = lastValues(history, `${prefix}.redelivered`, params.persistFrames);
      const persistent = marked.length >= params.persistFrames && marked.every((value) => value > 0);
      const unbounded = consumer.maxDeliver <= 0;
      const share = amplification !== null && amplification >= params.maxAmplification;
      const many = persistent && consumer.redelivered >= params.minRedelivered;
      const looping = unbounded && persistent;
      if (!share && !many && !looping) continue;
      const cause = looping ? 'loop' : share ? 'share' : 'many';
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: looping && consumer.redelivered >= params.minRedelivered ? 'CRIT' : 'WARN',
        params: {
          consumer: consumer.key,
          redelivered: consumer.redelivered,
          amplification: amplification === null ? '—' : round(amplification, 2),
          retryPct: amplification === null ? '—' : Math.round((1 - 1 / amplification) * 100),
          maxDeliver: unbounded ? '∞' : consumer.maxDeliver,
          ackWaitSec: round(consumer.ackWaitSec, 0),
          cause: `msg:rule.consumer.redelivery.cause.${cause}`,
        },
        evidence: { redelivered: consumer.redelivered, deliveredInWindow: delivered, settledInWindow: settled, amplification, ackWaitSec: consumer.ackWaitSec, maxDeliver: consumer.maxDeliver, headHeld: consumer.headHeld },
      });
    }
    return hits;
  },
};

/**
 * Retries within the consumer's own limits, while it keeps delivering and its backlog does
 * not grow: worth seeing, not worth waking anyone for, so it is informational.
 */
export const consumerRetrying: RuleDefinition<{ windowFrames: number }> = {
  key: 'consumer.retrying',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'performance',
  defaults: { windowFrames: 6 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      if (consumer.redelivered <= 0 || consumer.maxDeliver <= 0) continue;
      const growth = lastValues(history, `consumer.${consumer.key}.backlog_growth`, params.windowFrames);
      if (growth.filter((value) => value > 0).length > params.windowFrames / 2) continue;
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: 'INFO',
        params: { consumer: consumer.key, redelivered: consumer.redelivered, maxDeliver: consumer.maxDeliver },
        evidence: { redelivered: consumer.redelivered, ackPending: consumer.ackPending, maxDeliver: consumer.maxDeliver, ackWaitSec: consumer.ackWaitSec, headHeld: consumer.headHeld },
      });
    }
    return hits;
  },
};

/**
 * A consumer that has work and delivers none of it. Messages waiting in ack-pending are not
 * enough: they may be in flight or waiting for a delayed retry, and a quiet hour may simply
 * bring no new ones. It is stalled only when undelivered messages wait (or every slot of
 * max_ack_pending is held) and the server has delivered nothing at all, not even a retry,
 * for the whole window, which the server's own last-delivery time must confirm. Unbound push
 * consumers are `consumer.unbound`.
 */
export const consumerStalled: RuleDefinition<{ stallSec: number; critSec: number }> = {
  key: 'consumer.stalled',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'availability',
  defaults: { stallSec: 300, critSec: 900 },
  fixes: 4,
  evaluate({ now, derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      if (consumer.push && consumer.pushBound === false) continue;
      const held = consumer.saturation !== null && consumer.saturation >= 1;
      if (consumer.pending <= 0 && !held) continue;
      if (consumer.lastActiveAgeSec !== null && consumer.lastActiveAgeSec < params.stallSec) continue;
      const prefix = `consumer.${consumer.key}`;
      const { frames, spanSec } = framesWithin(history, now, params.stallSec);
      if (frames.length < 3 || spanSec < params.stallSec * 0.8) continue;
      const quiet = frames.every((frame) => frame.values[`${prefix}.delivered_delta`] === 0 && (frame.values[`${prefix}.settled_delta`] ?? 0) === 0);
      const waiting = frames.every((frame) => (frame.values[`${prefix}.pending`] ?? 0) > 0 || (frame.values[`${prefix}.saturation`] ?? 0) >= 100);
      if (!quiet || !waiting) continue;
      const stalledSec = consumer.lastActiveAgeSec ?? spanSec;
      const reason = held ? 'held' : !consumer.push && consumer.waiting === 0 ? 'noFetch' : 'notDelivering';
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: stalledSec >= params.critSec ? 'CRIT' : 'WARN',
        params: {
          consumer: consumer.key,
          pending: consumer.pending,
          ackPending: consumer.ackPending,
          minutes: Math.max(1, Math.round(stalledSec / 60)),
          reason: `msg:rule.consumer.stalled.reason.${reason}`,
        },
        evidence: {
          pending: consumer.pending,
          ackPending: consumer.ackPending,
          maxAckPending: consumer.maxAckPending,
          redelivered: consumer.redelivered,
          waitingPulls: consumer.waiting,
          pushBound: consumer.pushBound,
          lastDeliveryAgeSec: consumer.lastActiveAgeSec,
          ackFloorAgeSec: consumer.ackFloorAgeSec,
          reason,
        },
      });
    }
    return hits;
  },
};

const minutes = (seconds: number) => Math.round(seconds / 60);

/** The server's own CPU, as a share of the cores it may use, high for every collection in the window. */
export const serverCpuHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'nats.cpu.high',
  appliesTo: 'nats',
  category: 'performance',
  defaults: { warnPct: 75, critPct: 90, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const cores = Math.max(1, server.server.gomaxprocs || server.server.cores || 1);
    const recent = lastValues(history, 'server.cpu', params.windowFrames);
    if (recent.length < params.windowFrames) return [];
    const lowest = Math.min(...recent) / cores;
    if (lowest < params.warnPct) return [];
    return [
      {
        subject: 'server',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: round(lowest), cores },
        evidence: { cpu: recent, cores, connections: server.server.connections, inMsgsRate: server.server.inMsgsRate },
      },
    ];
  },
};

/** JetStream answering its API with errors, steadily rather than once. */
export const jetstreamApiErrors: RuleDefinition<{ minPerMinute: number; windowFrames: number }> = {
  key: 'nats.jetstream.api_errors',
  appliesTo: 'nats',
  category: 'availability',
  defaults: { minPerMinute: 1, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server || !server.jetstream.enabled) return [];
    const recent = lastValues(history, 'js.api_errors_rate', params.windowFrames);
    if (recent.length < params.windowFrames) return [];
    const perMinute = (mean(recent) ?? 0) * 60;
    const held = recent.filter((rate) => rate * 60 >= params.minPerMinute).length;
    if (perMinute < params.minPerMinute || held * 2 < recent.length) return [];
    return [
      {
        subject: 'jetstream',
        severity: 'WARN',
        params: { perMinute: round(perMinute), total: server.jetstream.apiErrors },
        evidence: { apiErrors: server.jetstream.apiErrors, apiTotal: server.jetstream.apiTotal, ratePerSec: recent },
      },
    ];
  },
};

/** The server started again since the last collection: a crash, a deploy or a host restart. */
export const serverRestarted: RuleDefinition<{ _: boolean }> = {
  key: 'nats.restarted',
  appliesTo: 'nats',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server || !server.server.restarted) return [];
    return [
      {
        subject: 'server',
        severity: 'WARN',
        params: { uptimeMin: minutes(server.server.uptimeSec ?? 0), version: server.server.version },
        evidence: { startedAt: server.server.startedAt, uptimeSec: server.server.uptimeSec },
      },
    ];
  },
};

/** A stream close to its own size or message limit, where the discard policy starts dropping or refusing. */
export const streamNearLimit: RuleDefinition<{ warnPct: number; critPct: number }> = {
  key: 'stream.near_limit',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 95 },
  fixes: 3,
  evaluate({ derived, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const stream of server.streams) {
      const shares = [stream.maxBytes > 0 ? stream.bytes / stream.maxBytes : 0, stream.maxMsgs > 0 ? stream.messages / stream.maxMsgs : 0];
      const pct = Math.max(...shares) * 100;
      if (pct < params.warnPct) continue;
      const refuses = stream.discard.toLowerCase() === 'new';
      hits.push({
        subject: `stream:${stream.name}`,
        severity: refuses || pct >= params.critPct ? 'CRIT' : 'WARN',
        params: { stream: stream.name, pct: round(pct), discard: refuses ? 'new' : 'old' },
        evidence: { bytes: stream.bytes, maxBytes: stream.maxBytes, messages: stream.messages, maxMsgs: stream.maxMsgs, discard: stream.discard },
      });
    }
    return hits;
  },
};

/** Messages keep arriving in a stream that no consumer reads. */
export const streamNoConsumers: RuleDefinition<{ windowFrames: number }> = {
  key: 'stream.no_consumers',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'configuration',
  defaults: { windowFrames: 6 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const stream of server.streams) {
      if (stream.isDlq || stream.consumerCount > 0 || stream.messages === 0) continue;
      const recent = lastValues(history, `stream.${stream.name}.pub_rate`, params.windowFrames);
      if (recent.length < params.windowFrames || (mean(recent) ?? 0) <= 0) continue;
      hits.push({
        subject: `stream:${stream.name}`,
        severity: 'WARN',
        params: { stream: stream.name, rate: round(mean(recent) ?? 0, 2), messages: stream.messages },
        evidence: { pubRate: recent, messages: stream.messages, bytes: stream.bytes },
      });
    }
    return hits;
  },
};

/** A stream kept only in memory: a restart empties it. */
export const streamMemoryStorage: RuleDefinition<{ _: boolean }> = {
  key: 'stream.memory_storage',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server) return [];
    return server.streams
      .filter((stream) => stream.storage.toLowerCase() === 'memory' && stream.messages > 0)
      .map((stream) => ({
        subject: `stream:${stream.name}`,
        severity: 'WARN' as const,
        params: { stream: stream.name, messages: stream.messages },
        evidence: { storage: stream.storage, replicas: stream.replicas },
      }));
  },
};

/** Consumers that redeliver a message for ever: one message nobody can process loops without end. */
export const unlimitedRedelivery: RuleDefinition<{ _: boolean }> = {
  key: 'consumer.max_deliver.unlimited',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const server = nats(derived);
    if (!server) return [];
    const unlimited = server.consumers.filter((consumer) => consumer.ackPolicy.toLowerCase() !== 'none' && consumer.maxDeliver <= 0).map((consumer) => consumer.key);
    if (!unlimited.length) return [];
    return [
      {
        subject: 'consumers',
        severity: 'WARN',
        params: { count: unlimited.length, consumers: unlimited.slice(0, 5).join(', ') + (unlimited.length > 5 ? ', …' : '') },
        evidence: { consumers: unlimited },
      },
    ];
  },
};

/** A backlog that will take longer to drain than the stream keeps messages: the oldest ones expire unread. */
export const consumerExpiryRisk: RuleDefinition<{ warnShare: number }> = {
  key: 'consumer.expiry_risk',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'durability',
  defaults: { warnShare: 0.5 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, params }) {
    const server = nats(derived);
    if (!server) return [];
    const streams = new Map(server.streams.map((stream) => [stream.name, stream]));
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      const stream = streams.get(consumer.stream);
      if (!stream || stream.maxAgeSec <= 0 || stream.retention.toLowerCase() !== 'limits') continue;
      if (consumer.backlog <= 0 || consumer.drainEtaSec === null) continue;
      const share = consumer.drainEtaSec / stream.maxAgeSec;
      if (share < params.warnShare) continue;
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: share >= 1 ? 'CRIT' : 'WARN',
        params: { consumer: consumer.key, etaMin: minutes(consumer.drainEtaSec), maxAgeMin: minutes(stream.maxAgeSec), backlog: consumer.backlog },
        evidence: { drainEtaSec: consumer.drainEtaSec, maxAgeSec: stream.maxAgeSec, ackRate: consumer.ackRate, arrivalRate: consumer.arrivalRate },
      });
    }
    return hits;
  },
};

/** A backlog that drains, but slowly enough that customers notice the delay. */
export const consumerDrainSlow: RuleDefinition<{ warnMin: number; critMin: number; minBacklog: number }> = {
  key: 'consumer.drain.slow',
  appliesTo: 'nats',
  scope: 'channel',
  category: 'performance',
  defaults: { warnMin: 15, critMin: 60, minBacklog: 100 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, params }) {
    const server = nats(derived);
    if (!server) return [];
    const hits: RuleHit[] = [];
    for (const consumer of server.consumers) {
      if (consumer.drainEtaSec === null || consumer.backlog < params.minBacklog) continue;
      const eta = consumer.drainEtaSec / 60;
      if (eta < params.warnMin) continue;
      hits.push({
        subject: `consumer:${consumer.key}`,
        severity: eta >= params.critMin ? 'CRIT' : 'WARN',
        params: { consumer: consumer.key, etaMin: Math.round(eta), backlog: consumer.backlog },
        evidence: { drainEtaSec: consumer.drainEtaSec, ackRate: consumer.ackRate, arrivalRate: consumer.arrivalRate, instances: consumer.instances },
      });
    }
    return hits;
  },
};


/**
 * The server is part of a NATS cluster but is watched on its own: its streams and consumers are
 * read from it alone, so what other servers lead is not judged here and the subscribers on the
 * other servers are not counted. Grouping its servers into a cluster reads each once, from its leader.
 */
export const natsClusterUngrouped: RuleDefinition<{ _: boolean }> = {
  key: 'nats.cluster.ungrouped',
  appliesTo: 'nats',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived, resource }) {
    const server = nats(derived);
    if (!server || resource.clusterId || server.server.routes === 0) return [];
    return [
      {
        subject: 'cluster',
        severity: 'INFO',
        params: { cluster: server.server.clusterName || '—', routes: server.server.routes },
        evidence: { clusterName: server.server.clusterName, routes: server.server.routes, metaLeader: server.server.meta?.leader ?? null },
      },
    ];
  },
};

export const NATS_RULES = [
  natsDown,
  natsUnreadable,
  jetstreamOff,
  storageUsage,
  storageProjection,
  storageForecast,
  volatileStore,
  slowConsumers,
  versionMin,
  monitorPublic,
  plaintextClient,
  streamNoByteLimit,
  dlqActivity,
  consumerSaturated,
  backlogGrowing,
  consumerUnbound,
  redelivery,
  consumerRetrying,
  consumerStalled,
  serverCpuHigh,
  jetstreamApiErrors,
  serverRestarted,
  streamNearLimit,
  streamNoConsumers,
  streamMemoryStorage,
  unlimitedRedelivery,
  consumerExpiryRisk,
  consumerDrainSlow,
  natsClusterUngrouped,
];
