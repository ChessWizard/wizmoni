import type { ClickHouseCounters } from '@/core/clickhouse/derive';
import type { PostgresCounters } from '@/core/postgres/derive';
import type { NatsCounters } from '@/core/nats/derive';
import type { ProxyCounters } from '@/core/proxies/derive';
import type { RedisCounters } from '@/core/redis/derive';
import type { ZitadelCounters } from '@/core/zitadel/derive';
import type { ResourceDerived } from '@/core/resources/derived';
import type { HistoryFrame } from '@/core/rules/types';
import type { PlatformInfo } from '@/core/workers/derive';
import type { ResourceKind } from '@/core/resources/kinds';

/**
 * What the collectors last saw, kept in memory so screens refresh without a database
 * read and rules can look back over the last few minutes. It lives on globalThis because
 * route handlers and the scheduler can otherwise get separate copies of this module.
 */
export type LiveStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface LiveEntry {
  resourceId: string;
  projectId: string;
  kind: ResourceKind;
  name: string;
  status: LiveStatus;
  derived: ResourceDerived | null;
  /** What the engine, cluster or cloud says about where a server runs, kept as long as the server itself does not answer. */
  place?: PlatformInfo | null;
  counters: NatsCounters | RedisCounters | ClickHouseCounters | PostgresCounters | ProxyCounters | ZitadelCounters | null;
  /**
   * For a NATS server: subject → ids of the connections subscribed to it, from its last
   * connection list. Kept in memory only, for the cluster that counts a consumer's instances
   * across all its servers; null when the list could not be read.
   */
  subscribers?: Record<string, number[]> | null;
  error: string | null;
  collectedAt: number | null;
  lastSuccessAt: number | null;
  latencyMs: number | null;
  history: HistoryFrame[];
  historyLoaded: boolean;
  running: boolean;
  stateWrittenAt: number | null;
  stateSignature: string | null;
}

export const HISTORY_LIMIT = 360;

const store = globalThis as typeof globalThis & { __wizmoniLive?: Map<string, LiveEntry> };
const entries: Map<string, LiveEntry> = store.__wizmoniLive ?? new Map();
store.__wizmoniLive = entries;

export function liveEntry(resource: { id: string; projectId: string; kind: ResourceKind; name: string }): LiveEntry {
  let entry = entries.get(resource.id);
  if (!entry) {
    entry = {
      resourceId: resource.id,
      projectId: resource.projectId,
      kind: resource.kind,
      name: resource.name,
      status: 'UNKNOWN',
      derived: null,
      counters: null,
      error: null,
      collectedAt: null,
      lastSuccessAt: null,
      latencyMs: null,
      history: [],
      historyLoaded: false,
      running: false,
      stateWrittenAt: null,
      stateSignature: null,
    };
    entries.set(resource.id, entry);
  }
  entry.name = resource.name;
  return entry;
}

export function peekLive(resourceId: string): LiveEntry | undefined {
  return entries.get(resourceId);
}

export function forgetLive(resourceId: string): void {
  entries.delete(resourceId);
}

export function pushHistory(entry: LiveEntry, frame: HistoryFrame): void {
  entry.history.push(frame);
  if (entry.history.length > HISTORY_LIMIT) entry.history.splice(0, entry.history.length - HISTORY_LIMIT);
}
