'use client';

import { useState } from 'react';
import type { DeliveryView, EntryView, EnvironmentsData, RequestView } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { cancelRequestAction, decideRequestAction } from '../actions';
import { DeliveryDialog } from './delivery-dialog';
import type { Flash } from './env-bits';
import { ErrorLine, NameList, TargetMark, useAgo, useCall } from './env-bits';

const SHOWN = 300;
const STATUS_TONE: Record<RequestView['status'], Tone> = { OPEN: 'info', APPLIED: 'ok', REJECTED: 'muted', CANCELLED: 'muted', FAILED: 'crit' };

function RequestText({ request, held = [] }: { request: RequestView; held?: readonly EntryView[] }) {
  const t = useTranslator();
  const { summary } = request;
  const settings = summary.value !== null && summary.names.length === 1 ? [{ name: summary.names[0], value: summary.value }] : summary.settings;
  const told = new Set(settings.map((item) => item.name));
  const names = summary.names.filter((name) => !told.has(name));
  return (
    <>
      <p className="small">{t(`env.request.${summary.op}`, { name: request.requestedBy, target: summary.target ?? '', from: summary.from ?? '', version: summary.version ?? 0 })}</p>
      {settings.length ? (
        <dl className="env-request-values">
          {settings.map((item) => {
            const before = held.find((entry) => entry.key === item.name)?.value ?? null;
            return (
              <div key={item.name}>
                <dt className="break">{item.name}</dt>
                <dd className="break">
                  {before !== null && before !== item.value ? (
                    <>
                      <del>{before.slice(0, SHOWN) || t('env.value.empty')}</del>
                      {' → '}
                    </>
                  ) : null}
                  {item.value || t('env.value.empty')}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {names.length ? <NameList names={names} max={8} /> : null}
      {summary.facts.map((fact) => (
        <span key={fact} className="xs muted">
          {t(`env.request.fact.${fact}`)}
        </span>
      ))}
      {summary.op === 'deliver' && summary.restarts ? <span className="xs muted">{t('env.request.restarts')}</span> : null}
      {request.note ? <p className="small env-quote">{request.note}</p> : null}
    </>
  );
}

function OpenRequest({ data, request, onFlash }: { data: EnvironmentsData; request: RequestView; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const ago = useAgo();
  const [note, setNote] = useState('');
  const [looking, setLooking] = useState(false);
  const { pending, failure, call } = useCall();
  const environment = data.environments.find((item) => item.targets.some((target) => target.id === request.summary.targetId));
  const target = environment?.targets.find((item) => item.id === request.summary.targetId);
  const mayLook = target && request.summary.op === 'deliver' && data.rights.sync && (!target.secrets || data.rights.secretsView);
  const act = (ask: () => ReturnType<typeof decideRequestAction>) => call(ask, (answer) => (answer ? onFlash({ tone: 'ok', text: t(answer.ok as MessageKey) }) : undefined));
  return (
    <li className="env-request">
      <div className="env-request-main">
        <div className="row wrap">
          <Chip tone="accent">{request.environment}</Chip>
          <span className="xs muted">{ago(request.requestedAt)}</span>
        </div>
        <RequestText request={request} held={data.environments.find((item) => item.id === request.environmentId)?.entries} />
        {mayLook ? (
          <button type="button" className="btn btn-sm" onClick={() => setLooking(true)}>
            <Icon name="search" size={14} />
            {t('env.request.look')}
          </button>
        ) : null}
        {looking && environment && target ? <DeliveryDialog data={data} environment={environment} target={target} readOnly onClose={() => setLooking(false)} onDone={() => setLooking(false)} /> : null}
        <ErrorLine {...(failure ?? { error: null })} />
      </div>
      {request.decidable ? (
        <div className="env-request-act">
          <input className="input input-sm" value={note} maxLength={500} aria-label={t('env.request.note')} placeholder={t('env.request.note')} onChange={(event) => setNote(event.target.value)} />
          <div className="row">
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => act(() => decideRequestAction(data.project.id, request.id, false, note))}>
              {t('env.request.reject')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => act(() => decideRequestAction(data.project.id, request.id, true, note))}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
              {t('env.request.approve')}
            </button>
          </div>
        </div>
      ) : (
        <div className="env-request-act">
          <span className="xs muted">{request.mine ? t('env.request.waitingOther') : t('env.request.notYours')}</span>
          {request.mine ? (
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => act(() => cancelRequestAction(data.project.id, request.id))}>
              {t('env.request.cancel')}
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}

export function EnvApprovals({ data, onFlash }: { data: EnvironmentsData; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const open = data.requests.filter((request) => request.status === 'OPEN');
  const past = data.requests.filter((request) => request.status !== 'OPEN');
  const guarded = data.environments.some((environment) => environment.protected);
  return (
    <>
      <Panel title={t('env.request.open')} icon="clock">
        {open.length ? (
          <ul className="env-requests">
            {open.map((request) => (
              <OpenRequest key={request.id} data={data} request={request} onFlash={onFlash} />
            ))}
          </ul>
        ) : (
          <Empty title={t('env.request.none')} body={guarded ? t('env.request.noneHint') : t('env.request.unprotected')} />
        )}
      </Panel>
      {past.length ? (
        <Panel title={t('env.request.past')} icon="check">
          <ul className="env-requests">
            {past.map((request) => (
              <li key={request.id} className="env-request">
                <div className="env-request-main">
                  <div className="row wrap">
                    <Chip tone={STATUS_TONE[request.status]}>{t(`env.request.status.${request.status}`)}</Chip>
                    <Chip>{request.environment}</Chip>
                    <span className="xs muted">{format.dateTime(request.decidedAt ?? request.requestedAt)}</span>
                  </div>
                  <RequestText request={request} />
                  {request.decidedBy ? (
                    <p className="xs muted">
                      {t('env.request.by', { name: request.decidedBy })}
                      {request.decisionNote ? ` · ${request.decisionNote}` : ''}
                    </p>
                  ) : null}
                  <ErrorLine error={request.error} />
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}

const DELIVERY_TONE = { SUCCEEDED: 'ok', FAILED: 'crit', RUNNING: 'info' } as const satisfies Record<string, Tone>;

function DeliveryRow({ delivery }: { delivery: DeliveryView }) {
  const t = useTranslator();
  const format = useFormat();
  const of = (action: string) => delivery.changes.filter((change) => change.action === action).map((change) => change.name);
  const status = delivery.status in DELIVERY_TONE ? (delivery.status as keyof typeof DELIVERY_TONE) : 'RUNNING';
  return (
    <li className="env-delivery">
      <span className="env-target-mark">
        <TargetMark kind={delivery.kind} />
      </span>
      <div className="grow">
        <div className="row wrap">
          <strong>{delivery.target}</strong>
          <Chip>{delivery.environment}</Chip>
          <Chip tone={DELIVERY_TONE[status]}>{t(`env.delivery.${status}`)}</Chip>
        </div>
        {(['add', 'change', 'remove'] as const).map((action) =>
          of(action).length ? (
            <div key={action} className="env-target-line">
              <span className="xs muted">{t(`env.did.${action}`)}</span>
              <NameList names={of(action)} max={6} />
            </div>
          ) : null,
        )}
        {delivery.previous.length ? <p className="xs muted">{t('env.delivery.previous', { names: delivery.previous.join(', ') })}</p> : null}
        <ErrorLine error={delivery.error} />
      </div>
      <div className="env-delivery-when xs muted">
        <span>{format.dateTime(delivery.startedAt)}</span>
        {delivery.actor ? <span>{delivery.actor}</span> : null}
      </div>
    </li>
  );
}

export function EnvActivity({ data }: { data: EnvironmentsData }) {
  const t = useTranslator();
  return (
    <Panel title={t('env.delivery.title')} icon="send">
      {data.deliveries.length ? (
        <ul className="env-deliveries">
          {data.deliveries.map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} />
          ))}
        </ul>
      ) : (
        <Empty title={t('env.delivery.none')} body={t('env.delivery.noneHint')} />
      )}
    </Panel>
  );
}
