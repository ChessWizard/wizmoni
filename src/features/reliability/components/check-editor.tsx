'use client';

import { useState, useTransition } from 'react';
import type { Assertion, AssertOp, AssertTarget, CheckKind, CheckResult, DnsCheck, Extract, HttpCheck, HttpStep, TcpCheck } from '@/core/checks/model';
import { ASSERT_OPS, CHECK_INTERVALS, CHECK_METHODS, DNS_TYPES, TARGETS_BY_KIND } from '@/core/checks/model';
import type { CheckRow } from '@/services/checks/manage';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { saveCheckAction, testCheckAction } from '../actions';
import { ResultView } from './shared';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

const EMPTY_STEP: HttpStep = { name: '', method: 'GET', url: 'https://', headers: [], body: '', followRedirects: true, assertions: [{ target: 'status', path: '', op: 'equals', value: '200-299' }], extract: [] };
const PATHED: AssertTarget[] = ['json', 'header'];
const NO_VALUE: AssertOp[] = ['exists', 'notExists'];

function AssertionRows({ kind, rows, onChange }: { kind: CheckKind; rows: Assertion[]; onChange: (rows: Assertion[]) => void }) {
  const t = useTranslator();
  const set = (index: number, patch: Partial<Assertion>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rows.map((row, index) => (
        <div key={index} className="row wrap" style={{ gap: 6 }}>
          <SelectBox className="select" style={{ width: 130 }} value={row.target} onChange={(event) => set(index, { target: event.target.value as AssertTarget })} aria-label={t('check.assert.target')}>
            {TARGETS_BY_KIND[kind].map((target) => (
              <option key={target} value={target}>
                {t(`check.target.${target}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          {PATHED.includes(row.target) ? (
            <input className="input mono" style={{ width: 170 }} value={row.path} onChange={(event) => set(index, { path: event.target.value })} placeholder={row.target === 'json' ? 'data.items[0].id' : 'content-type'} aria-label={t('check.assert.path')} />
          ) : null}
          <SelectBox className="select" style={{ width: 130 }} value={row.op} onChange={(event) => set(index, { op: event.target.value as AssertOp })} aria-label={t('check.assert.op')}>
            {ASSERT_OPS.map((op) => (
              <option key={op} value={op}>
                {t(`check.op.${op}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          {!NO_VALUE.includes(row.op) ? <input className="input mono" style={{ flex: 1, minWidth: 120 }} value={row.value} onChange={(event) => set(index, { value: event.target.value })} aria-label={t('check.assert.value')} /> : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(rows.filter((_, at) => at !== index))} aria-label={t('common.remove')}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...rows, { target: TARGETS_BY_KIND[kind][0], path: '', op: kind === 'http' ? 'equals' : 'below', value: '' }])}>
        <Icon name="plus" size={13} />
        {t('check.assert.add')}
      </button>
    </div>
  );
}

function StepEditor({ step, index, onChange, onRemove, removable }: { step: HttpStep; index: number; onChange: (step: HttpStep) => void; onRemove: () => void; removable: boolean }) {
  const t = useTranslator();
  const set = (patch: Partial<HttpStep>) => onChange({ ...step, ...patch });
  const setExtract = (at: number, patch: Partial<Extract>) => set({ extract: step.extract.map((row, position) => (position === at ? { ...row, ...patch } : row)) });
  return (
    <div className="step-card">
      <div className="row spread">
        <b className="small">{t('check.step', { n: index + 1 })}</b>
        {removable ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRemove}>
            <Icon name="trash" size={13} />
            {t('common.remove')}
          </button>
        ) : null}
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <input className="input" style={{ width: 160 }} value={step.name} onChange={(event) => set({ name: event.target.value })} placeholder={t('check.stepName')} aria-label={t('check.stepName')} />
        <SelectBox className="select" style={{ width: 110 }} value={step.method} onChange={(event) => set({ method: event.target.value as HttpStep['method'] })} aria-label={t('check.method')}>
          {CHECK_METHODS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </SelectBox>
        <input className="input mono" style={{ flex: 1, minWidth: 220 }} value={step.url} onChange={(event) => set({ url: event.target.value })} placeholder="https://api.example.com/health" aria-label="URL" />
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('check.headers')}</span>
        {step.headers.map((header, at) => (
          <div key={at} className="row" style={{ gap: 6 }}>
            <input className="input mono" style={{ width: 200 }} value={header.name} onChange={(event) => set({ headers: step.headers.map((row, position) => (position === at ? { ...row, name: event.target.value } : row)) })} placeholder="authorization" />
            <input className="input mono" style={{ flex: 1 }} value={header.value} onChange={(event) => set({ headers: step.headers.map((row, position) => (position === at ? { ...row, value: event.target.value } : row)) })} placeholder="Bearer {{secret.TOKEN}}" />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ headers: step.headers.filter((_, position) => position !== at) })} aria-label={t('common.remove')}>
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ headers: [...step.headers, { name: '', value: '' }] })}>
          <Icon name="plus" size={13} />
          {t('check.addHeader')}
        </button>
      </div>
      {step.method !== 'GET' && step.method !== 'HEAD' ? (
        <div className="field">
          <span className="label">{t('check.body')}</span>
          <textarea className="input mono" rows={4} value={step.body} onChange={(event) => set({ body: event.target.value })} placeholder={'{"to": "{{phone}}"}'} />
        </div>
      ) : null}
      <label className="check small">
        <input type="checkbox" checked={step.followRedirects} onChange={(event) => set({ followRedirects: event.target.checked })} />
        {t('check.followRedirects')}
      </label>
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('check.assertions')}</span>
        <AssertionRows kind="http" rows={step.assertions} onChange={(assertions) => set({ assertions })} />
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('check.extract')}</span>
        <span className="hint">{t('check.extractHint')}</span>
        {step.extract.map((row, at) => (
          <div key={at} className="row wrap" style={{ gap: 6 }}>
            <input className="input mono" style={{ width: 140 }} value={row.name} onChange={(event) => setExtract(at, { name: event.target.value })} placeholder="token" />
            <SelectBox className="select" style={{ width: 110 }} value={row.from} onChange={(event) => setExtract(at, { from: event.target.value as Extract['from'] })}>
              <option value="json">JSON</option>
              <option value="header">{t('check.target.header')}</option>
              <option value="body">{t('check.target.body')}</option>
            </SelectBox>
            <input className="input mono" style={{ flex: 1, minWidth: 140 }} value={row.path} onChange={(event) => setExtract(at, { path: event.target.value })} placeholder={row.from === 'json' ? 'data.token' : row.from === 'header' ? 'location' : 'id=(\\d+)'} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ extract: step.extract.filter((_, position) => position !== at) })} aria-label={t('common.remove')}>
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ extract: [...step.extract, { name: '', from: 'json', path: '' }] })}>
          <Icon name="plus" size={13} />
          {t('check.addExtract')}
        </button>
      </div>
    </div>
  );
}

export function CheckEditor({ project, row, resources, onClose }: { project: { id: string }; row: CheckRow | null; resources: { id: string; name: string }[]; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(row?.name ?? '');
  const [kind, setKind] = useState<CheckKind>(row?.kind ?? 'http');
  const [resourceId, setResourceId] = useState(row?.resourceId ?? '');
  const [http, setHttp] = useState<HttpCheck>(row?.kind === 'http' ? (row.config as HttpCheck) : { steps: [EMPTY_STEP], insecure: false });
  const [tcp, setTcp] = useState<TcpCheck>(row?.kind === 'tcp' ? (row.config as TcpCheck) : { host: '', port: 443, tls: true, serverName: '', insecure: false, assertions: [{ target: 'certDays', path: '', op: 'above', value: '14' }] });
  const [dns, setDns] = useState<DnsCheck>(row?.kind === 'dns' ? (row.config as DnsCheck) : { name: '', type: 'A', server: '', assertions: [] });
  const [secrets, setSecrets] = useState<{ name: string; value: string }[]>((row?.secretNames ?? []).map((secretName) => ({ name: secretName, value: '' })));
  const [intervalSec, setIntervalSec] = useState(row?.intervalSec ?? 60);
  const [timeoutMs, setTimeoutMs] = useState(row?.timeoutMs ?? 10_000);
  const [failAfter, setFailAfter] = useState(row?.failAfter ?? 2);
  const [severity, setSeverity] = useState<'WARN' | 'CRIT'>(row?.severity ?? 'CRIT');
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [pending, start] = useTransition();
  const existing = new Set(row?.secretNames ?? []);

  const input = () => ({
    name,
    resourceId: resourceId || null,
    kind,
    config: kind === 'http' ? http : kind === 'tcp' ? tcp : dns,
    secrets: secrets.filter((secret) => secret.name.trim()).map((secret) => ({ name: secret.name.trim(), value: secret.value })),
    intervalSec,
    timeoutMs,
    failAfter,
    severity,
    enabled,
  });

  const test = () =>
    start(async () => {
      setError(null);
      setResult(null);
      const outcome = await testCheckAction(project.id, row?.id ?? null, input());
      if ('error' in outcome) setError(outcome.error);
      else setResult(outcome.result);
    });

  const save = () =>
    start(async () => {
      setError(null);
      const outcome = await saveCheckAction(project.id, row?.id ?? null, input());
      if ('error' in outcome) setError(outcome.error);
      else onClose();
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? t('check.edit') : t('check.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn" disabled={pending} onClick={test}>
            <Icon name="play" size={14} />
            {t('check.test')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('check.editorLede')}</p>
        <div className="form-grid">
          <div className="field">
            <label className="label" htmlFor="check-name">
              {t('check.field.name')}
            </label>
            <input id="check-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
          </div>
          <div className="field">
            <label className="label" htmlFor="check-resource">
              {t('check.field.resource')}
            </label>
            <SelectBox id="check-resource" className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
              <option value="">{t('check.field.noResource')}</option>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('check.field.resourceHint')}</span>
          </div>
        </div>
        <div className="field">
          <span className="label">{t('check.field.kind')}</span>
          <Segmented<CheckKind> value={kind} options={(['http', 'tcp', 'dns'] as CheckKind[]).map((value) => ({ value, label: t(`check.kind.${value}` as MessageKey) }))} onChange={setKind} />
        </div>
        {kind === 'http' ? (
          <div className="stack" style={{ gap: 8 }}>
            <span className="hint">{t('check.httpHint')}</span>
            {http.steps.map((step, index) => (
              <StepEditor
                key={index}
                step={step}
                index={index}
                removable={http.steps.length > 1}
                onChange={(next) => setHttp({ ...http, steps: http.steps.map((item, at) => (at === index ? next : item)) })}
                onRemove={() => setHttp({ ...http, steps: http.steps.filter((_, at) => at !== index) })}
              />
            ))}
            <div className="row wrap" style={{ gap: 8 }}>
              {http.steps.length < 10 ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setHttp({ ...http, steps: [...http.steps, { ...EMPTY_STEP, assertions: [...EMPTY_STEP.assertions] }] })}>
                  <Icon name="plus" size={13} />
                  {t('check.addStep')}
                </button>
              ) : null}
              <label className="check small">
                <input type="checkbox" checked={http.insecure} onChange={(event) => setHttp({ ...http, insecure: event.target.checked })} />
                {t('check.insecure')}
              </label>
            </div>
          </div>
        ) : null}
        {kind === 'tcp' ? (
          <div className="stack" style={{ gap: 8 }}>
            <div className="form-grid">
              <div className="field">
                <label className="label" htmlFor="check-host">
                  {t('check.host')}
                </label>
                <input id="check-host" className="input mono" value={tcp.host} onChange={(event) => setTcp({ ...tcp, host: event.target.value })} placeholder="nats.internal" />
              </div>
              <div className="field">
                <label className="label" htmlFor="check-port">
                  {t('check.port')}
                </label>
                <input id="check-port" className="input" type="number" min={1} max={65535} value={tcp.port} onChange={(event) => setTcp({ ...tcp, port: Number(event.target.value) })} />
              </div>
            </div>
            <div className="row wrap" style={{ gap: 12 }}>
              <label className="check small">
                <input type="checkbox" checked={tcp.tls} onChange={(event) => setTcp({ ...tcp, tls: event.target.checked })} />
                {t('check.tls')}
              </label>
              {tcp.tls ? (
                <>
                  <input className="input mono" style={{ width: 220 }} value={tcp.serverName} onChange={(event) => setTcp({ ...tcp, serverName: event.target.value })} placeholder={t('check.serverName')} aria-label={t('check.serverName')} />
                  <label className="check small">
                    <input type="checkbox" checked={tcp.insecure} onChange={(event) => setTcp({ ...tcp, insecure: event.target.checked })} />
                    {t('check.insecure')}
                  </label>
                </>
              ) : null}
            </div>
            <span className="label">{t('check.assertions')}</span>
            <AssertionRows kind="tcp" rows={tcp.assertions} onChange={(assertions) => setTcp({ ...tcp, assertions })} />
          </div>
        ) : null}
        {kind === 'dns' ? (
          <div className="stack" style={{ gap: 8 }}>
            <div className="form-grid">
              <div className="field">
                <label className="label" htmlFor="check-dns-name">
                  {t('check.dnsName')}
                </label>
                <input id="check-dns-name" className="input mono" value={dns.name} onChange={(event) => setDns({ ...dns, name: event.target.value })} placeholder="api.example.com" />
              </div>
              <div className="field">
                <label className="label" htmlFor="check-dns-type">
                  {t('check.dnsType')}
                </label>
                <SelectBox id="check-dns-type" className="select" value={dns.type} onChange={(event) => setDns({ ...dns, type: event.target.value as DnsCheck['type'] })}>
                  {DNS_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </SelectBox>
              </div>
              <div className="field">
                <label className="label" htmlFor="check-dns-server">
                  {t('check.dnsServer')}
                </label>
                <input id="check-dns-server" className="input mono" value={dns.server} onChange={(event) => setDns({ ...dns, server: event.target.value })} placeholder="8.8.8.8" />
              </div>
            </div>
            <span className="label">{t('check.assertions')}</span>
            <span className="hint">{t('check.dnsHint')}</span>
            <AssertionRows kind="dns" rows={dns.assertions} onChange={(assertions) => setDns({ ...dns, assertions })} />
          </div>
        ) : null}
        <div className="stack" style={{ gap: 4 }}>
          <span className="label">{t('check.secrets')}</span>
          <span className="hint">{t('check.secretsHint')}</span>
          {secrets.map((secret, index) => (
            <div key={index} className="row" style={{ gap: 6 }}>
              <input className="input mono" style={{ width: 180 }} value={secret.name} onChange={(event) => setSecrets(secrets.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)))} placeholder="TOKEN" />
              <PasswordInput
                className="input mono"
                style={{ flex: 1 }}
                autoComplete="new-password"
                value={secret.value}
                onChange={(event) => setSecrets(secrets.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)))}
                placeholder={existing.has(secret.name) ? t('check.secretKept') : ''}
              />
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSecrets(secrets.filter((_, at) => at !== index))} aria-label={t('common.remove')}>
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setSecrets([...secrets, { name: '', value: '' }])}>
            <Icon name="key" size={13} />
            {t('check.addSecret')}
          </button>
        </div>
        <div className="form-grid">
          <div className="field">
            <label className="label" htmlFor="check-interval">
              {t('check.field.interval')}
            </label>
            <SelectBox id="check-interval" className="select" value={intervalSec} onChange={(event) => setIntervalSec(Number(event.target.value))}>
              {CHECK_INTERVALS.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds < 60 ? t('check.seconds', { n: seconds }) : t('check.minutes', { n: seconds / 60 })}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label className="label" htmlFor="check-timeout">
              {t('check.field.timeout')}
            </label>
            <input id="check-timeout" className="input" type="number" min={1000} max={60000} step={500} value={timeoutMs} onChange={(event) => setTimeoutMs(Number(event.target.value))} />
          </div>
          <div className="field">
            <label className="label" htmlFor="check-fail-after">
              {t('check.field.failAfter')}
            </label>
            <input id="check-fail-after" className="input" type="number" min={1} max={10} value={failAfter} onChange={(event) => setFailAfter(Number(event.target.value))} />
            <span className="hint">{t('check.field.failAfterHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('check.field.severity')}</span>
            <Segmented value={severity} options={[{ value: 'WARN', label: t('severity.WARN') }, { value: 'CRIT', label: t('severity.CRIT') }]} onChange={(value) => setSeverity(value as 'WARN' | 'CRIT')} />
          </div>
        </div>
        <label className="check small">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          {t('check.field.enabled')}
        </label>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        {result ? <ResultView result={result} /> : null}
      </div>
    </Modal>
  );
}
