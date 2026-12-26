'use client';

import { useState, useTransition } from 'react';
import type { IngestScope } from '@/core/ingest/tokens';
import { INGEST_SCOPES, TOKEN_EXPIRY_DAYS } from '@/core/ingest/tokens';
import type { TraceSettings } from '@/core/traces/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { IngestTokenRow } from '@/services/ingest/tokens';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { useNow } from '@/shared/lib/clock';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { OtlpSnippet } from '@/features/traces/components/traces-view';
import { createIngestTokenAction, revokeIngestTokenAction, saveTraceSettingsAction } from '../ingest-actions';

function tokenState(row: IngestTokenRow, now: number): { tone: 'ok' | 'warn' | 'crit' | 'muted'; key: MessageKey } {
  if (row.revokedAt) return { tone: 'muted', key: 'ingest.state.revoked' };
  if (row.expiresAt && row.expiresAt <= now) return { tone: 'crit', key: 'ingest.state.expired' };
  if (row.expiresAt && row.expiresAt - now < 14 * 86_400_000) return { tone: 'warn', key: 'ingest.state.expiring' };
  return { tone: 'ok', key: 'ingest.state.active' };
}

function NewToken({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<IngestScope[]>(['traces', 'deploys']);
  const [expires, setExpires] = useState<string>('90');
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const create = () =>
    start(async () => {
      setError(null);
      const result = await createIngestTokenAction(projectId, { name, scopes, expiresInDays: expires === 'never' ? null : Number(expires) });
      if ('error' in result) setError(result.error);
      else setToken(result.token);
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('ingest.newToken')}
      footer={
        token ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('ingest.done')}
          </button>
        ) : (
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={create}>
              <Icon name="key" size={14} />
              {t('ingest.create')}
            </button>
          </div>
        )
      }
    >
      {token ? (
        <div className="stack">
          <Notice tone="warn">{t('ingest.shownOnce')}</Notice>
          <div className="cmd">
            <pre className="code">{token}</pre>
            <CopyButton text={token} />
          </div>
        </div>
      ) : (
        <div className="form">
          <div className="field">
            <label className="label" htmlFor="token-name">
              {t('ingest.field.name')}
            </label>
            <input id="token-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder={t('ingest.field.namePlaceholder')} />
          </div>
          <div className="field">
            <span className="label">{t('ingest.field.scopes')}</span>
            <div className="row wrap" style={{ gap: 12 }}>
              {INGEST_SCOPES.map((scope) => (
                <label key={scope} className="check small">
                  <input type="checkbox" checked={scopes.includes(scope)} onChange={(event) => setScopes(event.target.checked ? [...scopes, scope] : scopes.filter((item) => item !== scope))} />
                  {t(`ingest.scope.${scope}` as MessageKey)}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label className="label" htmlFor="token-expiry">
              {t('ingest.field.expires')}
            </label>
            <SelectBox id="token-expiry" className="select" value={expires} onChange={(event) => setExpires(event.target.value)}>
              {TOKEN_EXPIRY_DAYS.map((days) => (
                <option key={days} value={String(days)}>
                  {t('slo.days', { n: days })}
                </option>
              ))}
              <option value="never">{t('ingest.never')}</option>
            </SelectBox>
            <span className="hint">{t('ingest.field.expiresHint')}</span>
          </div>
          {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        </div>
      )}
    </Modal>
  );
}

function TraceSettingsForm({ projectId, initial, resources, services }: { projectId: string; initial: TraceSettings; resources: { id: string; name: string }[]; services: string[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [sampleRate, setSampleRate] = useState(String(Math.round(initial.sampleRate * 1000) / 10));
  const [slowMs, setSlowMs] = useState(String(initial.slowMs));
  const [retentionDays, setRetentionDays] = useState(String(initial.retentionDays));
  const [mapping, setMapping] = useState<{ service: string; resourceId: string }[]>(() => {
    const rows = Object.entries(initial.services).map(([service, resourceId]) => ({ service, resourceId }));
    const known = new Set(rows.map((row) => row.service));
    return [...rows, ...services.filter((service) => !known.has(service) && !resources.some((resource) => resource.name === service)).map((service) => ({ service, resourceId: '' }))];
  });
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setMessage(null);
      const result = await saveTraceSettingsAction(projectId, {
        enabled,
        sampleRate: Number(sampleRate) / 100,
        slowMs: Number(slowMs),
        retentionDays: Number(retentionDays),
        services: Object.fromEntries(mapping.filter((row) => row.service.trim() && row.resourceId).map((row) => [row.service.trim(), row.resourceId])),
      });
      setMessage('error' in result ? { tone: 'crit', text: t(result.error as MessageKey) } : { tone: 'ok', text: t('form.saved') });
    });
  return (
    <div className="form">
      <label className="check small">
        <input type="checkbox" checked={enabled} disabled={!allowed('settings.ingest')} onChange={(event) => setEnabled(event.target.checked)} />
        {t('traces.settings.enabled')}
      </label>
      <div className="form-grid">
        <div className="field">
          <label className="label" htmlFor="trace-sample">
            {t('traces.settings.sampleRate')}
          </label>
          <input id="trace-sample" className="input" type="number" min={0} max={100} step={0.1} value={sampleRate} disabled={!allowed('settings.ingest')} onChange={(event) => setSampleRate(event.target.value)} />
          <span className="hint">{t('traces.settings.sampleRateHint')}</span>
        </div>
        <div className="field">
          <label className="label" htmlFor="trace-slow">
            {t('traces.settings.slowMs')}
          </label>
          <input id="trace-slow" className="input" type="number" min={1} max={600000} value={slowMs} disabled={!allowed('settings.ingest')} onChange={(event) => setSlowMs(event.target.value)} />
          <span className="hint">{t('traces.settings.slowMsHint')}</span>
        </div>
        <div className="field">
          <label className="label" htmlFor="trace-retention">
            {t('traces.settings.retention')}
          </label>
          <input id="trace-retention" className="input" type="number" min={1} max={90} value={retentionDays} disabled={!allowed('settings.ingest')} onChange={(event) => setRetentionDays(event.target.value)} />
          <span className="hint">{t('traces.settings.retentionHint')}</span>
        </div>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <span className="label">{t('traces.settings.mapping')}</span>
        <span className="hint">{t('traces.settings.mappingHint')}</span>
        {mapping.map((row, index) => (
          <div key={index} className="row" style={{ gap: 6 }}>
            <input className="input mono" style={{ width: 220 }} value={row.service} disabled={!allowed('settings.ingest')} onChange={(event) => setMapping(mapping.map((item, at) => (at === index ? { ...item, service: event.target.value } : item)))} placeholder="service.name" />
            <SelectBox className="select" style={{ flex: 1 }} value={row.resourceId} disabled={!allowed('settings.ingest')} onChange={(event) => setMapping(mapping.map((item, at) => (at === index ? { ...item, resourceId: event.target.value } : item)))}>
              <option value="">{t('traces.settings.unmapped')}</option>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
            {allowed('settings.ingest') ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setMapping(mapping.filter((_, at) => at !== index))} aria-label={t('common.remove')}>
                <Icon name="x" size={13} />
              </button>
            ) : null}
          </div>
        ))}
        {allowed('settings.ingest') ? (
          <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setMapping([...mapping, { service: '', resourceId: '' }])}>
            <Icon name="plus" size={13} />
            {t('traces.settings.addMapping')}
          </button>
        ) : null}
      </div>
      {allowed('settings.ingest') ? (
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
          {message ? <span className={message.tone === 'ok' ? 'small' : 'error-text small'}>{message.text}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function IngestPanel({
  projectId,
  tokens,
  settings,
  resources,
  services,
  endpoints,
}: {
  projectId: string;
  tokens: IngestTokenRow[];
  settings: TraceSettings;
  resources: { id: string; name: string }[];
  services: string[];
  endpoints: { traces: string | null; deploys: string | null };
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const [creating, setCreating] = useState(false);
  return (
    <div className="stack-lg">
      <Panel
        title={t('ingest.tokens')}
        icon="key"
        actions={
          allowed('settings.ingest') ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
              <Icon name="plus" size={14} />
              {t('ingest.newToken')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('ingest.lede')}</p>
        {!tokens.length ? (
          <Empty title={t('ingest.empty')} body={t('ingest.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ingest.field.name')}</th>
                  <th>{t('ingest.field.scopes')}</th>
                  <th>{t('ingest.lastUsed')}</th>
                  <th>{t('ingest.field.expires')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tokens.map((row) => {
                  const state = tokenState(row, now);
                  return (
                    <tr key={row.id} style={{ opacity: row.revokedAt ? 0.6 : 1 }}>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Chip tone={state.tone}>{t(state.key)}</Chip>
                          <b className="small">{row.name}</b>
                        </div>
                        <div className="xs mono faint">{row.prefix}…</div>
                      </td>
                      <td className="small">{row.scopes.map((scope) => t(`ingest.scope.${scope}` as MessageKey)).join(', ')}</td>
                      <td className="small">{row.lastUsedAt ? format.ago(row.lastUsedAt) : t('ingest.neverUsed')}</td>
                      <td className="small">{row.expiresAt ? format.dateTime(row.expiresAt) : t('ingest.never')}</td>
                      <td>
                        {allowed('settings.ingest') && !row.revokedAt ? (
                          <ConfirmButton label={t('ingest.revoke')} icon="x" small variant="ghost" title={t('ingest.revokeTitle', { name: row.name })} body={t('ingest.revokeBody')} confirmLabel={t('ingest.revoke')} onConfirm={() => revokeIngestTokenAction(projectId, row.id)} />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel title={t('traces.settings.title')} icon="trace">
        <p className="small muted">{t('traces.settings.lede')}</p>
        <TraceSettingsForm projectId={projectId} initial={settings} resources={resources} services={services} />
      </Panel>
      <Panel title={t('traces.setup.title')} icon="code">
        <OtlpSnippet endpoint={endpoints.traces} />
      </Panel>
      {creating ? <NewToken projectId={projectId} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
