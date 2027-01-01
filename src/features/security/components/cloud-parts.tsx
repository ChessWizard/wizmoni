'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import useSWR from 'swr';
import type { SecurityEvent, SecurityEventKind } from '@/core/cloudsec/events';
import { EVENT_KINDS } from '@/core/cloudsec/events';
import { repairFacts } from '@/core/cloudsec/repairs';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import type { FetchError } from '@/shared/lib/fetcher';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { TableSkeleton } from '@/shared/ui/skeleton';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { GuardView, RepairRow } from '@/services/cloudsec';
import { undoCloudAction } from '../cloud-actions';
import type { CloudPlace } from './cloud-repairs';
import { RepairButtons, RepairCommands } from './cloud-repairs';
import { useDynamic } from './scan-bits';

const EVENTS_SHOWN = 50;
const EVENT_ICON: Record<SecurityEventKind, IconName> = { access: 'users', keys: 'key', network: 'globe', data: 'database', logging: 'logs', signIn: 'lock' };
const PERIODS = ['7', '30'] as const;

export function readFailure(error: FetchError): { error: string; params?: Record<string, string | number> } {
  try {
    const said = JSON.parse(error.message) as { error?: string; params?: Record<string, string | number> };
    return { error: said.error ?? error.message, params: said.params };
  } catch {
    return { error: error.message };
  }
}

/** Settings of the account that keep a whole kind of mistake from happening again. */
export function CloudGuards({ guards, at }: { guards: readonly GuardView[]; at: CloudPlace }) {
  const t = useTranslator();
  return (
    <div className="stack">
      <p className="small muted">{t('cloudsec.guards.lede')}</p>
      <ul className="sec-spots">
        {guards.map((guard) => {
          const title = t(`cloudsec.guard.${guard.id}.title` as MessageKey);
          const about = t(`cloudsec.guard.${guard.id}.text` as MessageKey);
          return (
            <li key={guard.id} className="sec-spot">
              <div className="stack-xs grow">
                <span className="row wrap" style={{ gap: 6 }}>
                  <b className="small">{title}</b>
                  <Chip tone={guard.on ? 'ok' : guard.on === null ? 'muted' : 'warn'}>{t(guard.on ? 'cloudsec.guard.on' : guard.on === null ? 'cloudsec.guard.unknown' : 'cloudsec.guard.off')}</Chip>
                </span>
                <span className="small muted">{about}</span>
                {guard.repair ? <RepairCommands offers={[guard.repair]} /> : null}
              </div>
              {guard.repair ? <RepairButtons at={at} issue={`guard|${guard.id}`} offers={[guard.repair]} name={title} about={about} /> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EventsTable({ events }: { events: readonly SecurityEvent[] }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="table-wrap">
      <table className="table compact">
        <thead>
          <tr>
            <th>{t('cloudsec.events.when')}</th>
            <th>{t('cloudsec.events.what')}</th>
            <th>{t('cloudsec.events.target')}</th>
            <th>{t('cloudsec.events.who')}</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id}>
              <td className="nowrap" title={format.dateTime(event.at)}>
                {format.ago(event.at)}
              </td>
              <td>
                <span className="row" style={{ gap: 6 }}>
                  <Icon name={EVENT_ICON[event.kind]} size={14} />
                  <span className="break">{event.what}</span>
                  {event.ok === false ? <Chip tone="crit">{t('cloudsec.events.refused')}</Chip> : null}
                </span>
                {event.detail ? <span className="xs muted break">{event.detail}</span> : null}
              </td>
              <td className="break mono xs">{event.target || '—'}</td>
              <td>
                <span className="break">{event.who || '—'}</span>
                {event.from ? <span className="xs muted mono"> {event.from}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Who lately changed a right, a key, a firewall or the recording itself, as the cloud's own audit trail tells it. */
export function CloudEvents({ projectId, account }: { projectId: string; account: string }) {
  const t = useTranslator();
  const say = useDynamic();
  const [days, setDays] = useState<(typeof PERIODS)[number]>('7');
  const [kind, setKind] = useState<SecurityEventKind | ''>('');
  const [most, setMost] = useState(EVENTS_SHOWN);
  const { data, error, isLoading } = useSWR<{ events: SecurityEvent[] }, FetchError>(`/api/projects/${projectId}/security/cloud/events?account=${encodeURIComponent(account)}&days=${days}`, fetchJson, { revalidateOnFocus: false });
  const failure = error ? readFailure(error) : null;
  const events = (data?.events ?? []).filter((event) => !kind || event.kind === kind);
  return (
    <div className="stack">
      <p className="small muted">{t('cloudsec.events.lede')}</p>
      <div className="sec-filters">
        <Segmented value={days} options={PERIODS.map((value) => ({ value, label: t('security.scan.lookbackDays', { count: Number(value) }) }))} onChange={setDays} />
        <SelectBox className="select" aria-label={t('cloudsec.events.kind')} value={kind} onChange={(event) => setKind(event.target.value as SecurityEventKind | '')}>
          <option value="">{t('cloudsec.events.every')}</option>
          {EVENT_KINDS.map((item) => (
            <option key={item} value={item}>
              {t(`cloudsec.event.${item}`)}
            </option>
          ))}
        </SelectBox>
      </div>
      {failure ? <Notice tone="crit">{say(failure.error, failure.params, failure.error)}</Notice> : null}
      {isLoading ? <TableSkeleton rows={6} columns={4} /> : null}
      {data && !events.length ? <Empty title={t('cloudsec.events.none')} /> : null}
      {events.length ? <EventsTable events={events.slice(0, most)} /> : null}
      {events.length > most ? (
        <button type="button" className="btn btn-sm sec-add" onClick={() => setMost(most + EVENTS_SHOWN)}>
          <Icon name="down" size={14} />
          {t('cloudsec.more', { count: events.length - most })}
        </button>
      ) : null}
    </div>
  );
}

/** Everything wizmoni changed in the accounts of the project, whoever confirmed it, with the way back. */
export function CloudLog({ rows, at }: { rows: readonly RepairRow[]; at: CloudPlace }) {
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const say = useDynamic();
  const allowed = useAllowed();
  if (!rows.length) return <Empty title={t('cloudsec.log.none')} body={t('cloudsec.log.noneBody')} />;
  const undo = (row: RepairRow) => async () => {
    const outcome = await undoCloudAction(at.projectId, row.id);
    if ('error' in outcome) throw new Error(say(outcome.error, outcome.params, outcome.error));
    at.onDone(outcome);
    router.refresh();
  };
  return (
    <ul className="sec-spots">
      {rows.map((row) => {
        const label = t(`cloudsec.fix.${repairFacts(row.repair).words}.label`);
        const name = row.repair.endsWith('.guard.on') ? t(`cloudsec.guard.${row.name}.title` as MessageKey) : row.name;
        return (
          <li key={row.id} className="sec-spot">
            <span className="sec-spot-mark">
              <TechLogo tech={row.cloud} size={20} />
            </span>
            <div className="stack-xs grow">
              <span className="small break">
                <b>{label}</b> · {name}
              </span>
              <span className="xs muted break">{t('cloudsec.log.by', { by: row.by, at: format.dateTime(row.at), account: [row.account, row.region].filter(Boolean).join(' · ') })}</span>
              {row.undoneAt ? <span className="xs muted">{t('cloudsec.log.undone', { by: row.undoneBy, at: format.dateTime(row.undoneAt) })}</span> : null}
            </div>
            {row.undoable && allowed('security.cloud.change') ? <ConfirmButton small icon="undo" label={t('cloudsec.undo.label')} title={t('cloudsec.undo.title', { name })} body={t('cloudsec.undo.confirm', { label })} confirmLabel={t('cloudsec.undo.label')} onConfirm={undo(row)} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
