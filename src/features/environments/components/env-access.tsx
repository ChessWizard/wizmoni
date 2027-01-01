'use client';

import { useState } from 'react';
import { ENV_TOKEN_DAYS } from '@/core/environments/model';
import type { PullAnswer } from '@/core/environments/pull';
import { PULL_PATH, nginxLocation } from '@/core/environments/pull';
import { isCloudId } from '@/core/providers/registry';
import type { EnvironmentView, EnvironmentsData, StoreView, TokenView } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { BASE_PATH } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { useConsoleOrigin } from '@/shared/lib/origin';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton, CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { TechLogo } from '@/shared/ui/tech-logos';
import { checkPullAddressAction, checkStoreAction, createEnvTokenAction, deleteStoreAction, revokeEnvTokenAction } from '../actions';
import { askPull } from '../pull-check';
import type { Flash } from './env-bits';
import { ErrorLine, TYPE_ICON, useAgo, useCall, useDemand } from './env-bits';
import { StoreDialog } from './store-dialog';

function StoreCard({ data, store, onEdit, onFlash }: { data: EnvironmentsData; store: StoreView; onEdit: () => void; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const ago = useAgo();
  const demand = useDemand();
  const { pending, failure, call } = useCall();
  const check = () =>
    call(
      () => checkStoreAction(data.project.id, store.id),
      () => onFlash({ tone: 'ok', text: t('env.store.reachable') }),
    );
  return (
    <article className="env-store">
      <span className="env-target-mark">{isCloudId(store.kind) ? <TechLogo tech={store.kind} size={20} /> : <Icon name="lock" size={20} />}</span>
      <div className="grow">
        <div className="row wrap">
          <strong>{store.name}</strong>
          <Chip>{t(`env.store.kind.${store.kind}`)}</Chip>
          {store.error ? <Chip tone="crit">{t('env.store.unreachable')}</Chip> : store.checkedAt ? <Chip tone="ok">{t('env.store.ok')}</Chip> : null}
        </div>
        <p className="xs muted mono break">{store.place}</p>
        <p className="xs muted">
          {store.environments.length ? t('env.store.usedBy', { names: store.environments.join(', '), count: store.values }) : t('env.store.unused')}
          {store.checkedAt ? ` · ${t('env.target.checked', { time: ago(store.checkedAt) })}` : ''}
        </p>
        <ErrorLine error={failure?.error ?? store.error} detail={failure?.detail} />
      </div>
      {data.rights.stores ? (
        <div className="row wrap">
          <button type="button" className="btn btn-sm" disabled={pending} onClick={check}>
            <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
            {t('env.store.check')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onEdit}>
            {t('common.edit')}
          </button>
          <ConfirmButton
            small
            variant="ghost"
            icon="trash"
            label={t('common.remove')}
            title={t('env.store.delete.title', { name: store.name })}
            body={t('env.store.delete.body')}
            confirmLabel={t('env.store.delete.confirm')}
            onConfirm={async () => {
              await demand(() => deleteStoreAction(data.project.id, store.id));
              onFlash({ tone: 'ok', text: t('env.store.deleted') });
            }}
          />
        </div>
      ) : null}
    </article>
  );
}

const FORMATS = ['dotenv', 'docker', 'shell', 'json'] as const;
type PullFormat = (typeof FORMATS)[number];

function commandOf(pull: string, token: string, format: PullFormat): string {
  const call = `curl -fsS -H "Authorization: Bearer ${token}" "${pull || 'https://<wizmoni>/api/env/pull'}?format=${format}"`;
  if (format === 'shell') return `set -a; eval "$(${call})"; set +a`;
  if (format === 'docker') return `umask 077 && ${call} -o app.env && docker run --env-file app.env …`;
  return `umask 077 && ${call} -o ${format === 'json' ? 'env.json' : '.env'}`;
}

/** Asks the address as a server would, without a key: from this browser when it is the address in use, otherwise from wizmoni itself. */
function PullCheck({ data, address }: { data: EnvironmentsData; address: string }) {
  const t = useTranslator();
  const [answer, setAnswer] = useState<PullAnswer | null>(null);
  const { pending, failure, call } = useCall();
  const check = () => {
    setAnswer(null);
    call(() => (address.startsWith(`${window.location.origin}/`) ? askPull(address) : checkPullAddressAction(data.project.id)), setAnswer);
  };
  return (
    <>
      <div className="row wrap">
        <button type="button" className="btn btn-sm" disabled={pending || !address} onClick={check}>
          <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
          {t('env.token.check')}
        </button>
        <span className="xs muted mono break">{address}</span>
      </div>
      {answer?.state === 'ok' ? <Notice tone="ok">{t('env.token.checkOk')}</Notice> : null}
      {answer?.state === 'lost' ? <Notice tone="warn">{t('env.token.checkLost')}</Notice> : null}
      {answer?.state === 'foreign' ? (
        <>
          <Notice tone="warn">{t('env.token.checkForeign', { status: answer.status })}</Notice>
          <CommandBlock command={nginxLocation(BASE_PATH)} />
        </>
      ) : null}
      <ErrorLine {...(failure ?? { error: null })} />
    </>
  );
}

function PullHelp({ data, token }: { data: EnvironmentsData; token: string }) {
  const t = useTranslator();
  const origin = useConsoleOrigin(null);
  const address = data.pull || (origin ? `${origin}${PULL_PATH}` : '');
  const [format, setFormat] = useState<PullFormat>('dotenv');
  return (
    <div className="stack">
      <Segmented value={format} onChange={setFormat} options={FORMATS.map((item) => ({ value: item, label: t(`env.token.format.${item}`) }))} />
      <CommandBlock command={commandOf(address, token, format)} />
      <p className="xs muted">{t(`env.token.format.${format}Hint`)}</p>
      {!data.pull ? <p className="xs muted">{t('env.token.noUrl')}</p> : null}
      <PullCheck data={data} address={address} />
    </div>
  );
}

function TokenDialog({ data, first, onClose, onDone }: { data: EnvironmentsData; first: string; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [environmentId, setEnvironmentId] = useState(first);
  const [name, setName] = useState('');
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [networks, setNetworks] = useState('');
  const [days, setDays] = useState<string>('90');
  const [token, setToken] = useState<string | null>(null);
  const { pending, failure, call } = useCall();
  const environment = data.environments.find((item) => item.id === environmentId);
  const make = () =>
    call(
      () =>
        createEnvTokenAction(data.project.id, environmentId, {
          name,
          keys: picking ? picked : [],
          networks: networks.split(/[\s,]+/).filter(Boolean),
          expiresInDays: days ? (Number(days) as 30 | 90 | 180 | 365) : null,
        }),
      (answer) => setToken(answer.token),
    );
  if (token) {
    return (
      <Modal
        open
        onClose={() => onDone(null)}
        size="lg"
        title={t('env.token.ready')}
        footer={
          <button type="button" className="btn btn-primary" onClick={() => onDone(null)}>
            {t('env.token.saved')}
          </button>
        }
      >
        <div className="stack">
          <Notice tone="warn">{t('env.token.once')}</Notice>
          <div className="env-token">
            <code className="break">{token}</code>
            <CopyButton text={token} />
          </div>
          <h4 className="env-section">{t('env.token.use')}</h4>
          <PullHelp data={data} token={token} />
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('env.token.new')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !name.trim() || !environmentId || (picking && !picked.length)} onClick={make}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('env.token.create')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('env.token.lede')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="token-environment">{t('env.token.environment')}</label>
            <SelectBox
              id="token-environment"
              className="select"
              value={environmentId}
              onChange={(event) => {
                setEnvironmentId(event.target.value);
                setPicked([]);
              }}
            >
              {data.environments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor="token-days">{t('env.token.expires')}</label>
            <SelectBox id="token-days" className="select" value={days} onChange={(event) => setDays(event.target.value)}>
              {ENV_TOKEN_DAYS.map((item) => (
                <option key={item} value={item}>
                  {t('env.token.days', { count: item })}
                </option>
              ))}
              <option value="">{t('env.token.never')}</option>
            </SelectBox>
          </div>
          <div className="field full">
            <label htmlFor="token-name">{t('env.token.name')}</label>
            <input id="token-name" className="input" value={name} maxLength={80} autoFocus placeholder={t('env.token.namePlaceholder')} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="field full">
            <label htmlFor="token-networks">{t('env.token.networks')}</label>
            <input id="token-networks" className="input mono" value={networks} placeholder="10.0.0.0/16, 203.0.113.7" spellCheck={false} onChange={(event) => setNetworks(event.target.value)} />
            <span className="xs muted">{t('env.token.networksHint')}</span>
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={picking} onChange={(event) => setPicking(event.target.checked)} />
          {t('env.token.some')}
        </label>
        {picking ? (
          <ul className="env-picks">
            {environment?.entries.map((entry) => (
              <li key={entry.id}>
                <label className="check">
                  <input type="checkbox" checked={picked.includes(entry.key)} onChange={(event) => setPicked((current) => (event.target.checked ? [...current, entry.key] : current.filter((key) => key !== entry.key)))} />
                  <Icon name={TYPE_ICON[entry.type]} size={13} />
                  <span className="mono small break">{entry.key}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <ErrorLine {...(failure ?? { error: null })} />
      </div>
    </Modal>
  );
}

function TokenRow({ data, token, onFlash }: { data: EnvironmentsData; token: TokenView; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const ago = useAgo();
  const demand = useDemand();
  const off = token.revokedAt !== null || token.expired;
  const environment = data.environments.find((item) => item.id === token.environmentId);
  return (
    <li className={cn('env-token-row', off && 'is-off')}>
      <div className="grow">
        <div className="row wrap">
          <strong>{token.name}</strong>
          <code className="xs">{token.prefix}…</code>
          <Chip>{environment?.name ?? ''}</Chip>
          {token.revokedAt !== null ? <Chip>{t('env.token.revokedChip')}</Chip> : token.expired ? <Chip tone="crit">{t('env.age.expired')}</Chip> : token.expiresAt === null ? <Chip tone="warn">{t('env.token.noExpiry')}</Chip> : null}
        </div>
        <p className="xs muted">
          {token.keys.length ? t('env.token.keys', { count: token.keys.length }) : t('env.token.allKeys')} · {token.networks.length ? token.networks.join(', ') : t('env.token.anywhere')}
        </p>
        <p className="xs muted">
          {token.lastUsedAt ? t('env.token.lastUsed', { time: ago(token.lastUsedAt), address: token.lastUsedFrom ?? '—', count: token.uses }) : t('env.token.unused')}
          {token.expiresAt && !off ? ` · ${t('env.token.until', { date: format.date(token.expiresAt) })}` : ''}
        </p>
      </div>
      {!off && data.rights.tokens ? (
        <ConfirmButton
          small
          variant="ghost"
          icon="x"
          label={t('env.token.revoke')}
          title={t('env.token.revokeTitle', { name: token.name })}
          body={t('env.token.revokeBody')}
          confirmLabel={t('env.token.revoke')}
          onConfirm={async () => {
            await demand(() => revokeEnvTokenAction(data.project.id, token.id));
            onFlash({ tone: 'ok', text: t('env.token.revoked') });
          }}
        />
      ) : null}
    </li>
  );
}

export function EnvAccess({ data, environment, onFlash }: { data: EnvironmentsData; environment: EnvironmentView | null; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const [store, setStore] = useState<StoreView | 'new' | null>(null);
  const [making, setMaking] = useState(false);
  const builtin = data.environments.filter((item) => item.storeId === null).map((item) => item.name);
  return (
    <>
      <Panel
        title={t('env.store.title')}
        icon="lock"
        actions={
          data.rights.stores ? (
            <button type="button" className="btn btn-sm" onClick={() => setStore('new')}>
              <Icon name="plus" size={14} />
              {t('env.store.new')}
            </button>
          ) : null
        }
      >
        <div className="stack">
          <p className="small muted">{t('env.store.lede')}</p>
          <article className="env-store">
            <span className="env-target-mark">
              <Icon name="database" size={20} />
            </span>
            <div className="grow">
              <div className="row wrap">
                <strong>{t('env.store.builtin')}</strong>
                <Chip tone="ok">{t('env.store.always')}</Chip>
              </div>
              <p className="xs muted">{t('env.store.builtinHint')}</p>
              <p className="xs muted">{builtin.length ? t('env.store.usedByBuiltin', { names: builtin.join(', ') }) : t('env.store.unused')}</p>
            </div>
          </article>
          {data.stores.map((item) => (
            <StoreCard key={item.id} data={data} store={item} onEdit={() => setStore(item)} onFlash={onFlash} />
          ))}
        </div>
      </Panel>
      <Panel
        title={t('env.token.title')}
        icon="key"
        actions={
          data.rights.tokens && data.environments.length ? (
            <button type="button" className="btn btn-sm" onClick={() => setMaking(true)}>
              <Icon name="plus" size={14} />
              {t('env.token.new')}
            </button>
          ) : null
        }
      >
        <div className="stack">
          <p className="small muted">{t('env.token.about')}</p>
          {data.tokens.length ? (
            <ul className="env-tokens">
              {data.tokens.map((token) => (
                <TokenRow key={token.id} data={data} token={token} onFlash={onFlash} />
              ))}
            </ul>
          ) : (
            <p className="small muted">{t('env.token.none')}</p>
          )}
          <details className="env-details">
            <summary>{t('env.token.how')}</summary>
            <PullHelp data={data} token="$WIZMONI_ENV_KEY" />
          </details>
        </div>
      </Panel>
      {store ? (
        <StoreDialog
          data={data}
          store={store === 'new' ? null : store}
          onClose={() => setStore(null)}
          onDone={(flash) => {
            setStore(null);
            onFlash(flash);
          }}
        />
      ) : null}
      {making ? (
        <TokenDialog
          data={data}
          first={environment?.id ?? ''}
          onClose={() => setMaking(false)}
          onDone={(flash) => {
            setMaking(false);
            if (flash) onFlash(flash);
          }}
        />
      ) : null}
    </>
  );
}
