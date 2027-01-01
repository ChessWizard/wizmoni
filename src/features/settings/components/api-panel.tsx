'use client';

import { useState, useTransition } from 'react';
import type { ApiScope, KeyKind, ScopeSet } from '@/core/api/keys';
import { API_SCOPES, KEY_EXPIRY_DAYS, KEY_NAME_MAX, SCOPE_SETS } from '@/core/api/keys';
import { plainOrigin } from '@/core/api/origins';
import { sdkHref } from '@/core/sdk/links';
import { INSTALL_COMMAND, SDK_HOME, clientSnippet } from '@/core/webchat/snippets';
import { useCanOpen } from '@/features/access/components/access-provider';
import type { ApiKeyRow } from '@/services/api/keys';
import type { ApiServers } from '@/services/api/servers';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton, CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { createApiKeyAction, revokeApiKeyAction, updateApiKeyAction } from '../api-actions';

type Bots = { id: string; name: string }[];

export interface ApiPanelData {
  keys: ApiKeyRow[];
  bots: Bots;
  servers: ApiServers;
  url: string | null;
  version: string;
  grantable: ApiScope[];
}

const SETS = ['chat', 'whatsapp', 'slack', 'meet', 'read', 'all'] as const satisfies readonly ScopeSet[];
const DAY_MS = 86_400_000;

const lines = (text: string) =>
  text
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter(Boolean);
const scopeLabel = (scope: string) => `apiKeys.scope.${scope.replace(':', '.')}` as MessageKey;
const sameSet = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((value) => right.includes(value));

function setOf(scopes: readonly string[]): ScopeSet | null {
  return SETS.find((name) => sameSet(SCOPE_SETS[name], scopes)) ?? null;
}

function KeyForm({ data, row, onClose }: { data: ApiPanelData; row: ApiKeyRow | null; onClose: () => void }) {
  const t = useTranslator();
  const [kind, setKind] = useState<KeyKind>(row?.kind ?? 'publishable');
  const [name, setName] = useState(row?.name ?? '');
  const [allBots, setAllBots] = useState(row ? row.allBots : data.bots.length < 2);
  const [botIds, setBotIds] = useState<string[]>(row?.botIds ?? []);
  const [scopes, setScopes] = useState<string[]>(row?.scopes ?? [...SCOPE_SETS.chat]);
  const [origins, setOrigins] = useState((row?.origins ?? []).join('\n'));
  const [networks, setNetworks] = useState((row?.networks ?? []).join('\n'));
  const [expires, setExpires] = useState('never');
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const free = (scope: string) => data.grantable.includes(scope as ApiScope) || Boolean(row?.scopes.includes(scope));
  const chosen = setOf(scopes);
  const open = lines(origins).filter(plainOrigin);

  const save = () =>
    start(async () => {
      setError(null);
      const input = { kind, name, allBots, botIds, scopes, origins: lines(origins), networks: lines(networks), expiresInDays: expires === 'never' ? null : Number(expires) };
      if (row) {
        const result = await updateApiKeyAction(row.id, input);
        if (result && 'error' in result) setError(result.error);
        else onClose();
        return;
      }
      const result = await createApiKeyAction(input);
      if ('error' in result) setError(result.error);
      else setMade(result.key);
    });

  if (made) {
    return (
      <Modal
        open
        onClose={onClose}
        title={t('apiKeys.madeTitle')}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('apiKeys.done')}
          </button>
        }
      >
        <div className="stack">
          <Notice tone={kind === 'secret' ? 'warn' : 'ok'}>{t(`apiKeys.made.${kind}`)}</Notice>
          <CommandBlock command={made} />
          {kind === 'secret' ? (
            <div className="stack-xs">
              <span className="small muted">{t('apiKeys.madeEnv')}</span>
              <CommandBlock command={`WIZMONI_API_URL=${data.url ?? 'https://wizmoni.example.com'}\nWIZMONI_SECRET_KEY=${made}`} />
            </div>
          ) : null}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t(row ? 'apiKeys.edit' : 'apiKeys.new')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" form="api-key-form" className="btn btn-primary" disabled={pending}>
            <Icon name={row ? 'check' : 'key'} size={14} />
            {t(row ? 'common.save' : 'apiKeys.create')}
          </button>
        </>
      }
    >
      <form
        id="api-key-form"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="field">
          <span className="label">{t('apiKeys.field.kind')}</span>
          {row ? <span className="small">{t(`apiKeys.kind.${kind}Label`)}</span> : <Segmented<KeyKind> value={kind} onChange={setKind} options={(['publishable', 'secret'] as const).map((value) => ({ value, label: t(`apiKeys.kind.${value}Label`) }))} />}
          <span className="hint">{t(`apiKeys.kind.${kind}Hint`)}</span>
        </div>
        <div className="field">
          <label htmlFor="api-key-name">{t('apiKeys.field.name')}</label>
          <input id="api-key-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={KEY_NAME_MAX} placeholder={t(`apiKeys.field.namePlaceholder.${kind}`)} required />
        </div>

        <div className="field">
          <span className="label">{t('apiKeys.field.bots')}</span>
          <Segmented value={allBots ? 'all' : 'some'} onChange={(value) => setAllBots(value === 'all')} options={(['all', 'some'] as const).map((value) => ({ value, label: t(`apiKeys.bots.${value}`) }))} />
          {allBots ? (
            <span className="hint">{t('apiKeys.bots.allHint')}</span>
          ) : data.bots.length ? (
            <div className="check-grid">
              {data.bots.map((bot) => (
                <label key={bot.id} className="check small">
                  <input type="checkbox" checked={botIds.includes(bot.id)} onChange={(event) => setBotIds((current) => (event.target.checked ? [...current, bot.id] : current.filter((id) => id !== bot.id)))} />
                  <span className="trunc">{bot.name}</span>
                </label>
              ))}
            </div>
          ) : (
            <span className="hint">{t('apiKeys.bots.none')}</span>
          )}
        </div>

        {kind === 'publishable' ? (
          <div className="field">
            <label htmlFor="api-key-origins">{t('apiKeys.field.origins')}</label>
            <textarea id="api-key-origins" className="input mono" rows={4} value={origins} onChange={(event) => setOrigins(event.target.value)} placeholder={'https://acme.com\nhttps://*.acme.com'} spellCheck={false} />
            <span className="hint">{t('apiKeys.field.originsHint')}</span>
            {open.length ? <span className="hint warn-text">{t('apiKeys.plainOrigin', { origin: open[0] })}</span> : null}
          </div>
        ) : (
          <>
            <div className="field">
              <span className="label">{t('apiKeys.field.scopes')}</span>
              <div className="bot-presets">
                {SETS.map((value) => (
                  <button key={value} type="button" className={`bot-preset${chosen === value ? ' is-on' : ''}`} aria-pressed={chosen === value} onClick={() => setScopes(SCOPE_SETS[value].filter(free))}>
                    <strong className="small">{t(`apiKeys.set.${value}`)}</strong>
                    <span className="xs muted">{t(`apiKeys.setHint.${value}`)}</span>
                  </button>
                ))}
              </div>
              <details className="stack-xs" open={chosen === null}>
                <summary className="small">{t('apiKeys.scopesOneByOne', { count: scopes.length, total: API_SCOPES.length })}</summary>
                <div className="check-grid">
                  {API_SCOPES.map((scope) => (
                    <label key={scope} className="check" title={free(scope) ? undefined : t('api.error.scopeAbove')}>
                      <input type="checkbox" checked={scopes.includes(scope)} disabled={!free(scope)} onChange={(event) => setScopes((current) => (event.target.checked ? [...current, scope] : current.filter((item) => item !== scope)))} />
                      <span className="check-two">
                        {t(scopeLabel(scope))}
                        <small className="mono">{scope}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </details>
            </div>
            <div className="field">
              <label htmlFor="api-key-networks">{t('apiKeys.field.networks')}</label>
              <textarea id="api-key-networks" className="input mono" rows={2} value={networks} onChange={(event) => setNetworks(event.target.value)} placeholder={'203.0.113.7\n203.0.113.0/24'} spellCheck={false} />
              <span className="hint">{t('apiKeys.field.networksHint')}</span>
            </div>
          </>
        )}

        {row ? null : (
          <div className="field">
            <label htmlFor="api-key-expiry">{t('apiKeys.field.expires')}</label>
            <SelectBox id="api-key-expiry" className="select" value={expires} onChange={(event) => setExpires(event.target.value)}>
              <option value="never">{t('apiKeys.never')}</option>
              {KEY_EXPIRY_DAYS.map((days) => (
                <option key={days} value={String(days)}>
                  {t('slo.days', { n: days })}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t(`apiKeys.field.expiresHint.${kind}`)}</span>
          </div>
        )}
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </form>
    </Modal>
  );
}

function stateTone(row: ApiKeyRow, now: number): 'ok' | 'warn' | 'crit' | 'muted' {
  if (row.state === 'revoked') return 'muted';
  if (row.state === 'expired') return 'crit';
  return row.expiresAt && row.expiresAt - now < 14 * DAY_MS ? 'warn' : 'ok';
}

function KeyRowView({ data, row, onEdit }: { data: ApiPanelData; row: ApiKeyRow; onEdit: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const set = setOf(row.scopes);
  const bots = row.allBots ? t('apiKeys.bots.all') : row.botIds.map((id) => data.bots.find((bot) => bot.id === id)?.name ?? t('apiKeys.bots.gone')).join(', ');
  const reach = row.kind === 'publishable' ? row.origins.join(', ') : row.scopes.map((scope) => t(scopeLabel(scope))).join(', ');
  return (
    <tr style={{ opacity: row.state === 'revoked' ? 0.6 : 1 }}>
      <td>
        <div className="row" style={{ gap: 6 }}>
          <Chip tone={stateTone(row, now)}>{t(`apiKeys.state.${row.state}`)}</Chip>
          <b className="small">{row.name}</b>
          {row.trial ? <Chip title={t('apiKeys.trialHint')}>{t('apiKeys.trial')}</Chip> : null}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <span className="xs mono faint">
            {row.prefix}…{row.last4}
          </span>
          {row.value && row.state === 'active' && !row.trial ? <CopyButton text={row.value} label="" /> : null}
        </div>
      </td>
      <td className="small">
        {t(`apiKeys.kind.${row.kind}`)}
        <div className="xs muted" title={reach}>
          {row.kind === 'publishable' ? (row.origins.length > 1 ? t('apiKeys.siteCount', { first: row.origins[0], count: row.origins.length - 1 }) : row.origins[0]) : set ? t(`apiKeys.set.${set}`) : t('apiKeys.scopeCount', { count: row.scopes.length })}
          {row.networks.length ? ` · ${t('apiKeys.networkCount', { count: row.networks.length })}` : ''}
        </div>
      </td>
      <td className="small">{bots}</td>
      <td className="small">
        {row.lastUsedAt ? t('apiKeys.usedAgo', { time: format.ago(row.lastUsedAt) }) : t('apiKeys.neverUsed')}
        <div className="xs muted">{row.createdBy ? t('apiKeys.madeBy', { name: row.createdBy, date: format.date(row.createdAt) }) : format.date(row.createdAt)}</div>
      </td>
      <td className="small">{row.expiresAt ? (row.trial ? format.dateTime(row.expiresAt) : format.date(row.expiresAt)) : t('apiKeys.never')}</td>
      <td>
        {row.state === 'revoked' ? null : (
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            {row.trial ? null : (
              <button type="button" className="btn btn-sm" onClick={onEdit}>
                {t('common.edit')}
              </button>
            )}
            <ConfirmButton
              label={t('apiKeys.revoke')}
              icon="x"
              small
              variant="danger"
              title={t('apiKeys.revokeTitle', { name: row.name })}
              body={t(`apiKeys.revokeBody.${row.kind}`)}
              confirmLabel={t('apiKeys.revoke')}
              onConfirm={async () => {
                const result = await revokeApiKeyAction(row.id);
                if (result && 'error' in result) throw new Error(t(result.error as MessageKey));
              }}
            />
          </div>
        )}
      </td>
    </tr>
  );
}

function KeysPanel({ data }: { data: ApiPanelData }) {
  const t = useTranslator();
  const [open, setOpen] = useState<{ row: ApiKeyRow | null } | null>(null);
  const [old, setOld] = useState(false);
  const keys = data.keys.filter((row) => !row.trial || row.state === 'active');
  const live = keys.filter((row) => row.state !== 'revoked');
  const rows = old ? keys : live;
  const add = (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen({ row: null })}>
      <Icon name="plus" size={14} />
      {t('apiKeys.new')}
    </button>
  );
  return (
    <Panel title={t('apiKeys.title')} icon="key" actions={add}>
      <div className="stack">
        <p className="small muted">{t('apiKeys.lede')}</p>
        {rows.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('apiKeys.col.key')}</th>
                  <th>{t('apiKeys.col.may')}</th>
                  <th>{t('apiKeys.field.bots')}</th>
                  <th>{t('apiKeys.col.used')}</th>
                  <th>{t('apiKeys.field.expires')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <KeyRowView key={row.id} data={data} row={row} onEdit={() => setOpen({ row })} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={t('apiKeys.empty')} body={t('apiKeys.emptyBody')} />
        )}
        {keys.length > live.length ? (
          <label className="check small">
            <input type="checkbox" checked={old} onChange={(event) => setOld(event.target.checked)} />
            {t('apiKeys.showRevoked', { count: keys.length - live.length })}
          </label>
        ) : null}
      </div>
      {open ? <KeyForm key={open.row?.id ?? 'new'} data={data} row={open.row} onClose={() => setOpen(null)} /> : null}
    </Panel>
  );
}

type Reached = { tone: 'ok' | 'crit'; text: string };

/** Asks the address from this browser, the way a visitor's page would, so a wrong proxy or certificate shows up here first. */
function CheckAddress({ url }: { url: string }) {
  const t = useTranslator();
  const [reached, setReached] = useState<Reached | null>(null);
  const [pending, start] = useTransition();
  const check = () =>
    start(async () => {
      setReached(null);
      if (window.location.protocol === 'https:' && url.startsWith('http://')) {
        setReached({ tone: 'crit', text: t('apiServer.check.mixed') });
        return;
      }
      try {
        const answer = await fetch(`${url}/v1/openapi.json`, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8_000) });
        const body: unknown = answer.ok ? await answer.json().catch(() => null) : null;
        const info = body && typeof body === 'object' && 'info' in body ? (body.info as { title?: string; version?: string }) : null;
        setReached(info?.title === 'wizmoni API' ? { tone: 'ok', text: t('apiServer.check.ok', { version: info.version ?? '' }) } : { tone: 'crit', text: t('apiServer.check.other') });
      } catch {
        setReached({ tone: 'crit', text: t('apiServer.check.failed') });
      }
    });
  return (
    <div className="row wrap">
      <button type="button" className="btn btn-sm" disabled={pending} onClick={check}>
        <Icon name={pending ? 'refresh' : 'globe'} size={14} className={pending ? 'spin' : undefined} />
        {t('apiServer.check')}
      </button>
      {reached ? <span className={reached.tone === 'ok' ? 'ok-text small' : 'error-text small'}>{reached.text}</span> : null}
    </div>
  );
}

function ServerPanel({ data }: { data: ApiPanelData }) {
  const t = useTranslator();
  const format = useFormat();
  const { servers, url, version } = data;
  const other = servers.versions.find((value) => value !== version);
  return (
    <Panel title={t('apiServer.title')} icon="server" actions={<Chip tone={servers.count ? 'ok' : 'crit'}>{t(servers.count ? 'apiServer.running' : 'apiServer.stopped')}</Chip>}>
      <div className="stack">
        <p className="small muted">{t('apiServer.lede')}</p>
        <Kv
          items={[
            [t('apiServer.address'), url ? <span className="mono" key="url">{url}/v1</span> : t('apiServer.unknown')],
            ...(servers.count ? ([[t('apiServer.copies'), String(servers.count)], [t('apiServer.version'), servers.versions.join(', ')], [t('apiServer.since'), servers.since ? format.dateTime(servers.since) : '']] as [string, string][]) : []),
          ]}
        />
        {servers.count ? null : (
          <Notice tone="warn">
            <div className="stack-xs">
              <span>{t('apiServer.none')}</span>
              <CommandBlock command="WIZMONI_API=on" />
              <span className="small">{t('apiServer.noneScale')}</span>
            </div>
          </Notice>
        )}
        {servers.strangers ? <Notice tone="crit">{t('apiServer.strangers', { count: servers.strangers })}</Notice> : null}
        {other ? <Notice tone="warn">{t('apiServer.otherVersion', { version: other, console: version })}</Notice> : null}
        {url ? null : <Notice tone="warn">{t('apiServer.noAddress')}</Notice>}
        {url && plainOrigin(url) ? <Notice tone="warn">{t('apiServer.plainHttp')}</Notice> : null}
        {url && servers.count ? <CheckAddress url={url} /> : null}
      </div>
    </Panel>
  );
}

function StartPanel({ data }: { data: ApiPanelData }) {
  const t = useTranslator();
  const canOpenSdk = useCanOpen('sdk');
  const url = data.url ?? 'https://wizmoni.example.com';
  return (
    <Panel
      title={t('apiSdk.title')}
      icon="code"
      actions={
        <>
          <a className="btn btn-sm btn-ghost" href={SDK_HOME} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} />
            {t('apiSdk.guide')}
          </a>
          {canOpenSdk ? (
            <ButtonLink href={sdkHref()} variant="primary" icon="code" small>
              {t('apiSdk.open')}
            </ButtonLink>
          ) : null}
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('apiSdk.lede')}</p>
        <CommandBlock command={INSTALL_COMMAND} />
        <CommandBlock command={`${clientSnippet(url)}\n\nconst answer = await wizmoni.bot(${`'${data.bots[0]?.id ?? 'bot_id'}'`}).ask('…');`} />
        <p className="small muted">{t('apiSdk.chat')}</p>
      </div>
    </Panel>
  );
}

/** Keys for programs that use the bots, and whether the server that answers them is up. */
export function ApiPanel({ data }: { data: ApiPanelData }) {
  return (
    <div className="stack-lg">
      <KeysPanel data={data} />
      <div className="split">
        <ServerPanel data={data} />
        <StartPanel data={data} />
      </div>
    </div>
  );
}
