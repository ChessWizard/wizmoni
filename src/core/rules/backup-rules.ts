import { savesData } from '../backups/coverage';
import type { ResourceDerived } from '../resources/derived';
import type { RuleDefinition, RuleHit } from './types';

/**
 * What a resource holds that a backup would keep, as measured: JetStream streams, Redis keys,
 * ClickHouse table data. Null when it holds nothing measurable or is not a data store.
 */
export function heldData(derived: ResourceDerived | null): { streams?: number; keys?: number; bytes?: number } | null {
  switch (derived?.kind) {
    case 'nats':
      return derived.streams.length ? { streams: derived.streams.length, bytes: derived.jetstream.storageUsed } : null;
    case 'cluster':
      return derived.nats?.streams.length ? { streams: derived.nats.streams.length } : null;
    case 'redis':
      return derived.keyspace.keys ? { keys: derived.keyspace.keys } : null;
    case 'clickhouse':
    case 'postgres':
      return derived.storage.bytes ? { bytes: derived.storage.bytes } : null;
    case 'zitadel':
      return derived.counts.organizations ? { keys: derived.counts.organizations } : null;
    default:
      return null;
  }
}

/** A data store with no enabled backup policy, although wizmoni has a strategy that fits it. */
export const backupUnprotected: RuleDefinition<{ _: boolean }> = {
  key: 'backup.unprotected',
  appliesTo: 'any',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ resource, derived, backups }) {
    if (!backups || !backups.strategies.length) return [];
    if (resource.kind === 'nats' && resource.clusterId) return [];
    if (backups.policies.some((policy) => policy.enabled && savesData(policy.strategy))) return [];
    const held = heldData(derived);
    if (!held) return [];
    return [
      {
        subject: 'backups',
        severity: 'INFO',
        params: { strategies: backups.strategies.join(', ') },
        evidence: { held, strategies: backups.strategies, disabledPolicies: backups.policies.map((policy) => policy.name) },
      },
    ];
  },
};

/** An enabled policy whose latest runs all failed: there is no recent copy to restore from. */
export const backupFailing: RuleDefinition<{ warnRuns: number; critRuns: number }> = {
  key: 'backup.failing',
  appliesTo: 'any',
  category: 'durability',
  defaults: { warnRuns: 2, critRuns: 3 },
  fixes: 3,
  evaluate({ backups, params }) {
    const hits: RuleHit[] = [];
    for (const policy of backups?.policies ?? []) {
      if (!policy.enabled || policy.shared) continue;
      const finished = policy.runs.filter((run) => run.status !== 'RUNNING');
      const failedRuns = finished.findIndex((run) => run.status !== 'FAILED');
      const failed = failedRuns === -1 ? finished.length : failedRuns;
      if (failed < params.warnRuns) continue;
      const error = finished[0]?.error ?? '';
      const lastSuccess = finished.find((run) => run.status === 'SUCCEEDED')?.at ?? null;
      hits.push({
        subject: `policy:${policy.id}`,
        severity: failed >= params.critRuns ? 'CRIT' : 'WARN',
        params: { policy: policy.name, runs: failed, error: error.split('\n')[0] || '—' },
        evidence: { policy: policy.name, strategy: policy.strategy, failedRuns: failed, lastError: error, lastSuccessAt: lastSuccess === null ? null : new Date(lastSuccess).toISOString() },
      });
    }
    return hits;
  },
};

export const BACKUP_RULES = [backupUnprotected, backupFailing];
