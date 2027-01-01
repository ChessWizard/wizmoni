'use client';

import type { ReactNode } from 'react';
import type { ManagedDatabase, ManagedDatabaseProvider } from '@/core/postgres/managed';
import type { InstanceState } from '@/core/workers/instances';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Kv, Panel } from '@/shared/ui/primitives';
import { TechLogo } from '@/shared/ui/tech-logos';

const LOGO = { cloud_sql: 'gcp', aws_rds: 'aws', azure_postgres: 'azure' } as const satisfies Record<ManagedDatabaseProvider, string>;

function toneOf(state: InstanceState): Tone {
  return state === 'running' ? 'ok' : state === 'failed' || state === 'stopped' || state === 'unhealthy' ? 'crit' : 'warn';
}

/** What the cloud that runs this database says about it: its size, its storage, its backups and who can reach it. */
export function ManagedPanel({ managed }: { managed: ManagedDatabase }) {
  const t = useTranslator();
  const format = useFormat();
  const { storage, backups, maintenance } = managed;
  const flag = (value: boolean | null, good = true): ReactNode => (value === null ? '—' : <Chip tone={value === good ? 'ok' : 'warn'}>{t(value ? 'postgres.managed.yes' : 'postgres.managed.no')}</Chip>);
  const share = storage.size && storage.used !== null ? storage.used / storage.size : null;
  const kept = backups.keptDays === null ? '' : t('postgres.managed.keptDays', { days: backups.keptDays });
  return (
    <Panel title={t('postgres.managed.title')} icon="cloud" actions={<TechLogo tech={LOGO[managed.provider]} size={18} />}>
      <div className="grid cols-2" style={{ gap: 16 }}>
        <Kv
          items={[
            [t('postgres.managed.service'), t(`postgres.managed.provider.${managed.provider}`)],
            [t('postgres.managed.state'), <Chip key="state" tone={toneOf(managed.state)}>{managed.stateText || '—'}</Chip>],
            ...(managed.message ? ([[t('postgres.managed.message'), managed.message]] as [string, ReactNode][]) : []),
            [t('postgres.managed.tier'), managed.tier ?? '—'],
            [t('postgres.managed.endpoint'), <span key="endpoint" className="mono xs break">{managed.endpoint ?? '—'}</span>],
            ...(managed.readEndpoint ? ([[t('postgres.managed.readEndpoint'), <span key="read" className="mono xs break">{managed.readEndpoint}</span>]] as [string, ReactNode][]) : []),
            [t('postgres.managed.ha'), flag(managed.highAvailability)],
            [t('postgres.managed.replicas'), managed.replicas === null ? '—' : format.number(managed.replicas)],
            [
              t('postgres.managed.storage'),
              <div key="storage" className="stack" style={{ gap: 4 }}>
                <span>
                  {storage.used === null ? format.bytes(storage.size) : t('machine.ofTotal', { used: format.bytes(storage.used), total: format.bytes(storage.size) })}
                  {storage.type ? <span className="faint"> · {storage.type}</span> : null}
                </span>
                {share === null ? null : <Meter ratio={share} />}
              </div>,
            ],
            [t('postgres.managed.grows'), storage.grows === null ? '—' : storage.grows && storage.most ? t('postgres.managed.growsTo', { size: format.bytes(storage.most) }) : flag(storage.grows)],
          ]}
        />
        <Kv
          items={[
            [t('postgres.managed.backups'), backups.enabled === null ? '—' : <span key="backups" className="row wrap" style={{ gap: 6 }}>{flag(backups.enabled)}{kept ? <span className="faint xs">{kept}</span> : null}</span>],
            ...(backups.restorableUntil ? ([[t('postgres.managed.restorable'), backups.restorableFrom ? `${format.dateTime(backups.restorableFrom)} – ${format.dateTime(backups.restorableUntil)}` : t('postgres.managed.until', { at: format.dateTime(backups.restorableUntil) })]] as [string, ReactNode][]) : []),
            [t('postgres.managed.public'), managed.publicAccess === null ? '—' : <span key="public" className="row wrap" style={{ gap: 6 }}>{flag(managed.publicAccess, false)}{managed.openToAll ? <Chip tone="crit">{t('postgres.managed.openToAll')}</Chip> : null}</span>],
            [t('postgres.managed.tls'), flag(managed.requiresTls)],
            [t('postgres.managed.encrypted'), flag(managed.encrypted)],
            [t('postgres.managed.protected'), flag(managed.deletionProtection)],
            [t('postgres.managed.window'), maintenance.window ?? '—'],
            [t('postgres.managed.pending'), maintenance.pending.length ? maintenance.pending.join(' · ') : t('postgres.managed.nothingPending')],
            ...(maintenance.start ? ([[t('postgres.managed.pendingAt'), format.dateTime(maintenance.start)]] as [string, ReactNode][]) : []),
          ]}
        />
      </div>
    </Panel>
  );
}
