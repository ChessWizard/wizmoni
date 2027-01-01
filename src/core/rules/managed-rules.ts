import { CONFIRM_STATE } from '../insights/confirm';
import type { PostgresDerived } from '../postgres/derive';
import type { ManagedDatabase } from '../postgres/managed';
import type { RuleDefinition } from './types';

function managedOf(derived: unknown): ManagedDatabase | null {
  const current = derived as PostgresDerived | null;
  return current?.kind === 'postgres' ? (current.platformInfo?.managed ?? null) : null;
}

/** The cloud keeps no automatic backups of a database it runs: a wrong DELETE or a lost disk cannot be undone. */
export const postgresBackupsOff: RuleDefinition<{ _: boolean }> = {
  key: 'postgres.managed.backups_off',
  appliesTo: 'postgres',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const managed = managedOf(derived);
    if (managed?.backups.enabled !== false) return [];
    return [{ subject: 'backups', severity: 'WARN', params: { service: `msg:postgres.managed.provider.${managed.provider}` }, evidence: { backups: managed.backups } }];
  },
};

/** Any address on the internet may try to sign in to the database. */
export const postgresOpenToAll: RuleDefinition<{ _: boolean }> = {
  key: 'postgres.managed.open_to_all',
  appliesTo: 'postgres',
  category: 'security',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const managed = managedOf(derived);
    if (!managed?.openToAll) return [];
    return [{ subject: 'network', severity: 'CRIT', params: { service: `msg:postgres.managed.provider.${managed.provider}`, tls: `msg:rule.postgres.managed.open_to_all.tls.${managed.requiresTls === false ? 'off' : 'on'}` }, evidence: { publicAccess: managed.publicAccess, openToAll: managed.openToAll, requiresTls: managed.requiresTls } }];
  },
};

/** The cloud will work on the database soon: a restart or a failover belongs to most of it. */
export const postgresMaintenance: RuleDefinition<{ noticeHours: number; warnHours: number }> = {
  key: 'postgres.managed.maintenance',
  appliesTo: 'postgres',
  category: 'availability',
  defaults: { noticeHours: 168, warnHours: 24 },
  fixes: 2,
  evaluate({ derived, now, params }) {
    const managed = managedOf(derived);
    const start = managed?.maintenance.start;
    if (!managed || !start) return [];
    const hours = (start - now) / 3_600_000;
    if (hours < -6 || hours > params.noticeHours) return [];
    return [
      {
        subject: 'maintenance',
        severity: hours <= params.warnHours ? 'WARN' : 'INFO',
        params: { start: new Date(start).toISOString().replace('T', ' ').slice(0, 16), hours: Math.max(0, Math.round(hours)), what: managed.maintenance.pending.join(', ') || '—' },
        evidence: { maintenance: managed.maintenance },
      },
    ];
  },
};

export const MANAGED_RULES = [postgresBackupsOff, postgresOpenToAll, postgresMaintenance] as unknown as RuleDefinition[];
