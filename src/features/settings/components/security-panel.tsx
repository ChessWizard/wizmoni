'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { AuditExportConfig, AuditExportInput, AuditExportKind, SyslogFacility } from '@/core/audit/export';
import { AUDIT_EXPORT_KINDS, SYSLOG_FACILITIES, exportCloud, secretUse } from '@/core/audit/export';
import type { PasswordMode, SsoProvider, SsoRole } from '@/core/auth/sso';
import { PASSWORD_MODES, SSO_ROLES } from '@/core/auth/sso';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import type { AuditExportRow, ExportCredential } from '@/services/audit/export';
import type { SsoView } from '@/services/auth/sso';
import type { SecurityActionResult } from '../security-actions';
import { deleteAuditExportAction, runAuditExportAction, saveAuditExportAction, saveSsoAction, testAuditExportAction, testSsoAction, toggleAuditExportAction } from '../security-actions';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

const PENDING_CAP = 10_000;

function Result({ result }: { result: SecurityActionResult | null }) {
  const t = useTranslator();
  if (!result) return null;
  if ('error' in result) {
    return (
      <div className="small error-text">
        {t(result.error as MessageKey)}
        {result.detail ? <span className="mono xs"> · {result.detail}</span> : null}
      </div>
    );
  }
  return <div className="small ok-text">{t(result.ok as MessageKey, { detail: result.detail ?? '', count: result.count ?? 0 })}</div>;
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="stack" style={{ gap: 2 }}>
      <span className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span>{label}</span>
      </span>
      {hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

function SsoPanel({ view, redirectUri, stable }: { view: SsoView; redirectUri: string; stable: boolean }) {
  const t = useTranslator();
  const router = useRouter();
  const [form, setForm] = useState({ ...view, clientSecret: '' });
  const [result, setResult] = useState<SecurityActionResult | null>(null);
  const [testResult, setTestResult] = useState<SecurityActionResult | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  const save = () =>
    start(async () => {
      const outcome = await saveSsoAction({
        enabled: form.enabled,
        provider: form.provider,
        issuer: form.issuer,
        clientId: form.clientId,
        clientSecret: form.clientSecret,
        domains: form.domains,
        autoCreate: form.autoCreate,
        defaultRole: form.defaultRole,
        roleClaim: form.roleClaim,
        roleMap: form.roleMap,
        syncRoles: form.syncRoles,
        passwordLogin: form.passwordLogin,
        label: form.label,
      });
      setResult(outcome);
      if ('ok' in outcome) {
        setForm((current) => ({ ...current, clientSecret: '', hasSecret: current.hasSecret || Boolean(current.clientSecret) }));
        router.refresh();
      }
    });

  return (
    <Panel title={t('sso.title')} icon="key" bodyClassName="stack" actions={<Chip tone={view.enabled ? 'ok' : 'muted'}>{view.enabled ? t('sso.on') : t('sso.off')}</Chip>}>
      <p className="small muted">{t('sso.lede')}</p>
      {!stable ? <Notice tone="warn">{t('sso.unstableUrl')}</Notice> : null}
      <div className="field">
        <span className="label">{t('sso.redirect')}</span>
        <div className="row" style={{ gap: 8 }}>
          <code className="mono small" style={{ wordBreak: 'break-all' }}>
            {redirectUri}
          </code>
          <CopyButton text={redirectUri} />
        </div>
        <span className="hint">{form.provider === 'google' ? t('sso.redirectHintGoogle') : t('sso.redirectHintOidc')}</span>
      </div>
      <Check checked={form.enabled} onChange={(value) => set('enabled', value)} label={t('sso.enabled')} hint={t('sso.enabledHint')} />
      <div className="field">
        <span className="label">{t('sso.provider')}</span>
        <Segmented<SsoProvider> value={form.provider} onChange={(value) => set('provider', value)} options={[{ value: 'google', label: t('sso.provider.google') }, { value: 'oidc', label: t('sso.provider.oidc') }]} />
      </div>
      {form.provider === 'oidc' ? (
        <div className="field">
          <label htmlFor="sso-issuer">{t('sso.issuer')}</label>
          <div className="row" style={{ gap: 8 }}>
            <input id="sso-issuer" className="input" value={form.issuer} placeholder="https://login.example.com/realms/ops" onChange={(event) => set('issuer', event.target.value)} />
            <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setTestResult(await testSsoAction(form.provider, form.issuer)))}>
              {t('sso.test')}
            </button>
          </div>
          <span className="hint">{t('sso.issuerHint')}</span>
          <Result result={testResult} />
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setTestResult(await testSsoAction('google', '')))}>
            {t('sso.test')}
          </button>
          <Result result={testResult} />
        </div>
      )}
      <div className="grid cols-2">
        <div className="field">
          <label htmlFor="sso-client">{t('sso.clientId')}</label>
          <input id="sso-client" className="input mono" value={form.clientId} onChange={(event) => set('clientId', event.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="sso-secret">{t('sso.clientSecret')}</label>
          <PasswordInput id="sso-secret" className="input" value={form.clientSecret} placeholder={form.hasSecret ? t('sso.secretStored') : ''} onChange={(event) => set('clientSecret', event.target.value)} autoComplete="new-password" />
        </div>
      </div>
      <div className="field">
        <label htmlFor="sso-domains">{t('sso.domains')}</label>
        <input id="sso-domains" className="input" value={form.domains} placeholder="example.com, example.com.tr" onChange={(event) => set('domains', event.target.value)} />
        <span className="hint">{form.provider === 'google' ? t('sso.domainsHintGoogle') : t('sso.domainsHint')}</span>
      </div>
      <div className="grid cols-2">
        <Check checked={form.autoCreate} onChange={(value) => set('autoCreate', value)} label={t('sso.autoCreate')} hint={t('sso.autoCreateHint')} />
        <div className="field">
          <label htmlFor="sso-role">{t('sso.defaultRole')}</label>
          <SelectBox id="sso-role" className="select" value={form.defaultRole} onChange={(event) => set('defaultRole', event.target.value as SsoRole)}>
            {SSO_ROLES.map((role) => (
              <option key={role} value={role}>
                {t(`role.${role}`)}
              </option>
            ))}
          </SelectBox>
        </div>
      </div>
      <details>
        <summary className="small">{t('sso.mapping')}</summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="field">
            <label htmlFor="sso-claim">{t('sso.roleClaim')}</label>
            <input id="sso-claim" className="input mono" value={form.roleClaim} placeholder="groups" onChange={(event) => set('roleClaim', event.target.value)} />
            <span className="hint">{t('sso.roleClaimHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="sso-map">{t('sso.roleMap')}</label>
            <textarea id="sso-map" className="input mono" rows={4} value={form.roleMap} placeholder={'ops-admins=ADMIN\nops-oncall=DEVELOPER'} onChange={(event) => set('roleMap', event.target.value)} />
            <span className="hint">{t('sso.roleMapHint')}</span>
          </div>
          <Check checked={form.syncRoles} onChange={(value) => set('syncRoles', value)} label={t('sso.syncRoles')} hint={t('sso.syncRolesHint')} />
        </div>
      </details>
      <div className="grid cols-2">
        <div className="field">
          <label htmlFor="sso-password">{t('sso.passwordLogin')}</label>
          <SelectBox id="sso-password" className="select" value={form.passwordLogin} onChange={(event) => set('passwordLogin', event.target.value as PasswordMode)}>
            {PASSWORD_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(`sso.passwordLogin.${mode}`)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('sso.passwordLoginHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="sso-label">{t('sso.label')}</label>
          <input id="sso-label" className="input" value={form.label} placeholder={form.provider === 'google' ? t('sso.signInGoogle') : t('sso.signIn')} onChange={(event) => set('label', event.target.value)} />
        </div>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
          {t('common.save')}
        </button>
        <Result result={result} />
      </div>
    </Panel>
  );
}

interface Draft {
  name: string;
  kind: AuditExportKind;
  enabled: boolean;
  start: 'now' | 'all';
  credentialId: string;
  bucket: string;
  prefix: string;
  account: string;
  container: string;
  project: string;
  dataset: string;
  table: string;
  location: string;
  url: string;
  format: 'ndjson' | 'json';
  headers: string;
  authHeader: string;
  authValue: string;
  secret: string;
  clearSecrets: boolean;
  index: string;
  sourcetype: string;
  source: string;
  host: string;
  port: string;
  tls: boolean;
  facility: SyslogFacility;
  appName: string;
  ca: string;
  caStored: boolean;
  caRemove: boolean;
}

function draftOf(row: AuditExportRow | null): Draft {
  const config = row?.config;
  const pick = <K extends AuditExportConfig['kind']>(kind: K) => (config?.kind === kind ? (config as Extract<AuditExportConfig, { kind: K }>) : null);
  const gcs = pick('gcs');
  const bigquery = pick('bigquery');
  const s3 = pick('s3');
  const azblob = pick('azblob');
  const webhook = pick('webhook');
  const splunk = pick('splunk');
  const syslog = pick('syslog');
  return {
    name: row?.name ?? '',
    kind: row?.kind ?? 'gcs',
    enabled: row?.enabled ?? true,
    start: 'now',
    credentialId: row?.credentialId ?? '',
    bucket: (gcs ?? s3)?.bucket ?? '',
    prefix: (gcs ?? s3 ?? azblob)?.prefix ?? 'wizmoni/audit',
    account: azblob?.account ?? '',
    container: azblob?.container ?? '',
    project: bigquery?.project ?? '',
    dataset: bigquery?.dataset ?? '',
    table: bigquery?.table ?? 'wizmoni_audit',
    location: bigquery?.location ?? '',
    url: webhook?.url ?? splunk?.url ?? '',
    format: webhook?.format ?? 'ndjson',
    headers: (webhook?.headers ?? []).map((header) => `${header.name}: ${header.value}`).join('\n'),
    authHeader: webhook?.authHeader ?? 'Authorization',
    authValue: '',
    secret: '',
    clearSecrets: false,
    index: splunk?.index ?? '',
    sourcetype: splunk?.sourcetype ?? 'wizmoni:audit',
    source: splunk?.source ?? 'wizmoni',
    host: syslog?.host ?? '',
    port: String(syslog?.port ?? 6514),
    tls: syslog?.tls ?? true,
    facility: syslog?.facility ?? 'audit',
    appName: syslog?.appName ?? 'wizmoni',
    ca: '',
    caStored: syslog?.ca === 'set',
    caRemove: false,
  };
}

function inputOf(draft: Draft, credentialId: string): AuditExportInput {
  const base = { name: draft.name, enabled: draft.enabled, secret: draft.secret, authValue: draft.authValue, clearSecrets: draft.clearSecrets, credentialId: exportCloud(draft.kind) ? credentialId || null : null, start: draft.start };
  switch (draft.kind) {
    case 'gcs':
      return { ...base, config: { kind: 'gcs', bucket: draft.bucket, prefix: draft.prefix } };
    case 's3':
      return { ...base, config: { kind: 's3', bucket: draft.bucket, prefix: draft.prefix } };
    case 'azblob':
      return { ...base, config: { kind: 'azblob', account: draft.account, container: draft.container, prefix: draft.prefix } };
    case 'bigquery':
      return { ...base, config: { kind: 'bigquery', project: draft.project, dataset: draft.dataset, table: draft.table, location: draft.location } };
    case 'webhook': {
      const headers = draft.headers
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const index = line.indexOf(':');
          return index > 0 ? { name: line.slice(0, index).trim(), value: line.slice(index + 1).trim() } : { name: line, value: '' };
        });
      return { ...base, config: { kind: 'webhook', url: draft.url, format: draft.format, headers, authHeader: draft.authHeader } };
    }
    case 'splunk':
      return { ...base, config: { kind: 'splunk', url: draft.url, index: draft.index, sourcetype: draft.sourcetype, source: draft.source } };
    case 'syslog':
      return { ...base, config: { kind: 'syslog', host: draft.host, port: draft.port, tls: draft.tls, facility: draft.facility, appName: draft.appName, ca: draft.ca.trim() ? draft.ca : draft.caStored && !draft.caRemove ? 'set' : '' } };
  }
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function ExportDialog({ row, credentials, onClose }: { row: AuditExportRow | null; credentials: ExportCredential[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => draftOf(row));
  const [result, setResult] = useState<SecurityActionResult | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const text = (key: keyof Draft, id: string, label: string, options: { hint?: string; placeholder?: string; mono?: boolean } = {}) => (
    <Field id={id} label={label} hint={options.hint}>
      <input id={id} className={`input${options.mono ? ' mono' : ''}`} value={String(draft[key])} placeholder={options.placeholder} onChange={(event) => set(key, event.target.value as never)} />
    </Field>
  );
  const secretKind = secretUse(draft.kind);
  const cloud = exportCloud(draft.kind);
  const usable = credentials.filter((credential) => credential.cloud === cloud);
  const credentialId = usable.find((credential) => credential.id === draft.credentialId)?.id ?? usable[0]?.id ?? '';
  const sameKind = row?.kind === draft.kind;
  const keptToken = sameKind && Boolean(row?.secrets.token) && !draft.clearSecrets;
  const keptAuth = sameKind && Boolean(row?.secrets.auth) && !draft.clearSecrets;

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={row ? t('auditExport.editTitle', { name: row.name }) : t('auditExport.addTitle')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const outcome = await saveAuditExportAction(inputOf(draft, credentialId), row?.id ?? null);
                setResult(outcome);
                if ('ok' in outcome) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {t('common.save')}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="grid cols-2">
          {text('name', 'export-name', t('auditExport.name'), { placeholder: 'siem-prod' })}
          <Field id="export-kind" label={t('auditExport.kind')}>
            <SelectBox id="export-kind" className="select" value={draft.kind} onChange={(event) => set('kind', event.target.value as AuditExportKind)}>
              {AUDIT_EXPORT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`auditExport.kind.${kind}`)}
                </option>
              ))}
            </SelectBox>
          </Field>
        </div>
        <p className="xs faint">{t(`auditExport.kindHint.${draft.kind}`)}</p>
        {cloud ? (
          <Field id="export-credential" label={t('auditExport.credential', { cloud: t(`provider.${cloud}`) })} hint={t(`auditExport.roleHint.${draft.kind as 'gcs' | 'bigquery' | 's3' | 'azblob'}`)}>
            {usable.length ? (
              <SelectBox id="export-credential" className="select" value={credentialId} onChange={(event) => set('credentialId', event.target.value)}>
                {usable.map((credential) => (
                  <option key={credential.id} value={credential.id}>
                    {credential.name} · {credential.project}
                  </option>
                ))}
              </SelectBox>
            ) : (
              <Notice tone="warn">{t('auditExport.noCredentials', { cloud: t(`provider.${cloud}`) })}</Notice>
            )}
          </Field>
        ) : null}
        {draft.kind === 'gcs' || draft.kind === 's3' ? (
          <div className="grid cols-2">
            {text('bucket', 'export-bucket', t('auditExport.bucket'), { placeholder: 'acme-audit-logs', mono: true })}
            {text('prefix', 'export-prefix', t('auditExport.prefix'), { hint: t('auditExport.prefixHint'), mono: true })}
          </div>
        ) : null}
        {draft.kind === 'azblob' ? (
          <div className="grid cols-2">
            {text('account', 'export-account', t('auditExport.account'), { placeholder: 'acmeaudit', mono: true })}
            {text('container', 'export-container', t('auditExport.container'), { placeholder: 'audit-logs', mono: true })}
            {text('prefix', 'export-prefix', t('auditExport.prefix'), { hint: t('auditExport.prefixHint'), mono: true })}
          </div>
        ) : null}
        {draft.kind === 'bigquery' ? (
          <div className="grid cols-2">
            {text('project', 'export-project', t('auditExport.project'), { placeholder: 'acme-security', mono: true })}
            {text('dataset', 'export-dataset', t('auditExport.dataset'), { placeholder: 'audit', mono: true })}
            {text('table', 'export-table', t('auditExport.table'), { hint: t('auditExport.tableHint'), mono: true })}
            {text('location', 'export-location', t('auditExport.location'), { placeholder: 'EU', mono: true })}
          </div>
        ) : null}
        {draft.kind === 'webhook' || draft.kind === 'splunk' ? text('url', 'export-url', t('auditExport.url'), { placeholder: draft.kind === 'splunk' ? 'https://splunk.example.com:8088/services/collector/event' : 'https://siem.example.com/ingest/wizmoni', hint: draft.kind === 'splunk' ? t('auditExport.urlHintSplunk') : undefined, mono: true }) : null}
        {draft.kind === 'webhook' ? (
          <>
            <Field id="export-format" label={t('auditExport.format')}>
              <Segmented<'ndjson' | 'json'> value={draft.format} onChange={(value) => set('format', value)} options={[{ value: 'ndjson', label: 'NDJSON' }, { value: 'json', label: t('auditExport.formatJson') }]} />
            </Field>
            <Field id="export-headers" label={t('auditExport.headers')} hint={t('auditExport.headersHint')}>
              <textarea id="export-headers" className="input mono" rows={3} value={draft.headers} placeholder="X-Source: wizmoni" onChange={(event) => set('headers', event.target.value)} />
            </Field>
            <div className="grid cols-2">
              {text('authHeader', 'export-auth-header', t('auditExport.authHeader'), { mono: true })}
              <Field id="export-auth-value" label={t('auditExport.authValue')} hint={t('auditExport.authHint')}>
                <PasswordInput id="export-auth-value" className="input" autoComplete="new-password" value={draft.authValue} placeholder={keptAuth ? t('auditExport.secretKept') : 'Bearer …'} onChange={(event) => set('authValue', event.target.value)} />
              </Field>
            </div>
          </>
        ) : null}
        {draft.kind === 'splunk' ? (
          <div className="grid cols-3">
            {text('index', 'export-index', t('auditExport.index'), { placeholder: 'security', mono: true })}
            {text('sourcetype', 'export-sourcetype', t('auditExport.sourcetype'), { mono: true })}
            {text('source', 'export-source', t('auditExport.source'), { mono: true })}
          </div>
        ) : null}
        {draft.kind === 'syslog' ? (
          <>
            <div className="grid cols-3">
              {text('host', 'export-host', t('auditExport.host'), { placeholder: 'syslog.example.com', mono: true })}
              {text('port', 'export-port', t('auditExport.port'), { hint: t('auditExport.portHint'), mono: true })}
              <Field id="export-facility" label={t('auditExport.facility')}>
                <SelectBox id="export-facility" className="select" value={draft.facility} onChange={(event) => set('facility', event.target.value as SyslogFacility)}>
                  {(Object.keys(SYSLOG_FACILITIES) as SyslogFacility[]).map((facility) => (
                    <option key={facility} value={facility}>
                      {facility} ({SYSLOG_FACILITIES[facility]})
                    </option>
                  ))}
                </SelectBox>
              </Field>
            </div>
            <div className="grid cols-2">
              <Check checked={draft.tls} onChange={(value) => set('tls', value)} label={t('auditExport.tls')} hint={t('auditExport.tlsHint')} />
              {text('appName', 'export-app', t('auditExport.appName'), { mono: true })}
            </div>
            {draft.tls ? (
              <Field id="export-ca" label={t('auditExport.ca')} hint={draft.caStored ? t('auditExport.caStored') : t('auditExport.caHint')}>
                <textarea id="export-ca" className="input mono" rows={3} value={draft.ca} placeholder="-----BEGIN CERTIFICATE-----" onChange={(event) => set('ca', event.target.value)} />
                {draft.caStored ? <Check checked={draft.caRemove} onChange={(value) => set('caRemove', value)} label={t('auditExport.caRemove')} /> : null}
              </Field>
            ) : null}
          </>
        ) : null}
        {secretKind ? (
          <Field id="export-secret" label={t(`auditExport.secret.${secretKind}`)} hint={t(`auditExport.secretHint.${secretKind}`)}>
            <PasswordInput id="export-secret" className="input" autoComplete="new-password" value={draft.secret} placeholder={keptToken ? t('auditExport.secretKept') : ''} onChange={(event) => set('secret', event.target.value)} />
          </Field>
        ) : null}
        {row && sameKind && (row.secrets.token || row.secrets.auth) ? <Check checked={draft.clearSecrets} onChange={(value) => set('clearSecrets', value)} label={t('auditExport.clearSecrets')} /> : null}
        <div className="grid cols-2">
          <Check checked={draft.enabled} onChange={(value) => set('enabled', value)} label={t('auditExport.enabled')} />
          {row ? null : (
            <Field id="export-start" label={t('auditExport.start')}>
              <Segmented<'now' | 'all'> value={draft.start} onChange={(value) => set('start', value)} options={[{ value: 'now', label: t('auditExport.start.now') }, { value: 'all', label: t('auditExport.start.all') }]} />
            </Field>
          )}
        </div>
        <Result result={result} />
      </div>
    </Modal>
  );
}

function ExportState({ row }: { row: AuditExportRow }) {
  const t = useTranslator();
  if (!row.enabled) return <Chip tone="muted">{t('auditExport.state.disabled')}</Chip>;
  if (row.failures > 0) return <Chip tone={row.failures >= 5 ? 'crit' : 'warn'}>{t('auditExport.state.failing', { count: row.failures })}</Chip>;
  if (!row.lastSuccessAt) return <Chip tone="info">{t('auditExport.state.waiting')}</Chip>;
  return <Chip tone="ok">{t('auditExport.state.ok')}</Chip>;
}

function ExportsPanel({ rows, credentials }: { rows: AuditExportRow[]; credentials: ExportCredential[] }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [editing, setEditing] = useState<AuditExportRow | 'new' | null>(null);
  const [message, setMessage] = useState<SecurityActionResult | null>(null);
  const act = async (job: () => Promise<SecurityActionResult>) => {
    const outcome = await job();
    setMessage(outcome);
    router.refresh();
  };

  return (
    <Panel
      title={t('auditExport.title')}
      icon="upload"
      actions={
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          <Icon name="plus" size={13} />
          {t('auditExport.add')}
        </button>
      }
    >
      <p className="small muted">{t('auditExport.lede')}</p>
      <Result result={message} />
      {rows.length === 0 ? (
        <Empty title={t('auditExport.empty')} body={t('auditExport.emptyBody')} />
      ) : (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('auditExport.col.name')}</th>
                <th>{t('auditExport.col.destination')}</th>
                <th>{t('auditExport.col.state')}</th>
                <th className="right">{t('auditExport.col.exported')}</th>
                <th className="right">{t('auditExport.col.pending')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div>{row.name}</div>
                    <div className="xs faint">{t(`auditExport.kind.${row.kind}`)}</div>
                  </td>
                  <td>
                    <div className="mono xs" style={{ wordBreak: 'break-all' }}>
                      {row.destination}
                    </div>
                    {row.credential ? <div className="xs faint">{t('auditExport.via', { name: row.credential })}</div> : null}
                    {row.lastError ? <div className="xs error-text">{row.lastError}</div> : null}
                  </td>
                  <td>
                    <ExportState row={row} />
                    <div className="xs faint">{row.lastSuccessAt ? t('auditExport.lastSuccess', { ago: format.ago(row.lastSuccessAt) }) : t('auditExport.never')}</div>
                  </td>
                  <td className="right num">{format.number(row.exported)}</td>
                  <td className="right num">{row.pending > PENDING_CAP ? `${format.number(PENDING_CAP)}+` : format.number(row.pending)}</td>
                  <td className="right">
                    <div className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                      <ActionButton small icon="play" action={() => act(() => runAuditExportAction(row.id))}>
                        {t('auditExport.runNow')}
                      </ActionButton>
                      <ActionButton small icon="send" action={() => act(() => testAuditExportAction(row.id))}>
                        {t('auditExport.test')}
                      </ActionButton>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                        {t('common.edit')}
                      </button>
                      <ActionButton small variant="ghost" action={() => act(() => toggleAuditExportAction(row.id, !row.enabled))}>
                        {row.enabled ? t('common.disable') : t('common.enable')}
                      </ActionButton>
                      <ConfirmButton
                        small
                        variant="danger"
                        icon="trash"
                        label={t('common.delete')}
                        title={t('auditExport.deleteTitle', { name: row.name })}
                        body={t('auditExport.deleteBody')}
                        confirmLabel={t('common.delete')}
                        onConfirm={() => act(() => deleteAuditExportAction(row.id))}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="xs faint">{t('auditExport.footer')}</p>
      {editing ? <ExportDialog row={editing === 'new' ? null : editing} credentials={credentials} onClose={() => setEditing(null)} /> : null}
    </Panel>
  );
}

export interface SecuritySettingsData {
  sso: SsoView;
  redirectUri: string;
  stable: boolean;
  exports: AuditExportRow[];
  credentials: ExportCredential[];
}

export function SecurityPanel({ data }: { data: SecuritySettingsData }) {
  return (
    <div className="stack-lg">
      <SsoPanel view={data.sso} redirectUri={data.redirectUri} stable={data.stable} />
      <ExportsPanel rows={data.exports} credentials={data.credentials} />
    </div>
  );
}
