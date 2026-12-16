'use client';

import { useState } from 'react';
import type { Assertion, AssertOp, AssertTarget } from '@/core/checks/model';
import { ASSERT_OPS, CHECK_METHODS } from '@/core/checks/model';
import type { HttpStep, ProtocolOp, ProtocolStep, TestStep } from '@/core/tests/model';
import { PROTOCOL_OPS } from '@/core/tests/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';

const HTTP_TARGETS: AssertTarget[] = ['status', 'latency', 'body', 'json', 'header'];
const PROTOCOL_TARGETS: AssertTarget[] = ['latency', 'count', 'body'];
const PATHED: AssertTarget[] = ['json', 'header'];
const NO_VALUE: AssertOp[] = ['exists', 'notExists'];
const OPS_BY_KIND: Record<string, ProtocolOp[]> = {
  nats: ['connect', 'ping', 'pubsub', 'info', 'write'],
  redis: ['ping', 'info', 'query', 'write'],
  postgres: ['connect', 'query', 'info', 'write'],
  clickhouse: ['ping', 'query', 'info'],
};

function listOf(text: string): string[] {
  return text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function ListInput({ values, onCommit, placeholder }: { values: string[]; onCommit: (values: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState(values.join(', '));
  return <input className="input mono" value={text} onChange={(event) => setText(event.target.value)} onBlur={() => onCommit(listOf(text))} placeholder={placeholder} />;
}

export function AssertionRows({ kind, rows, onChange }: { kind: 'http' | 'protocol'; rows: Assertion[]; onChange: (rows: Assertion[]) => void }) {
  const t = useTranslator();
  const targets = kind === 'http' ? HTTP_TARGETS : PROTOCOL_TARGETS;
  const set = (index: number, patch: Partial<Assertion>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rows.map((row, index) => (
        <div key={index} className="row wrap" style={{ gap: 6 }}>
          <SelectBox className="select" style={{ width: 150 }} value={row.target} onChange={(event) => set(index, { target: event.target.value as AssertTarget })} aria-label={t('check.assert.target')}>
            {targets.map((target) => (
              <option key={target} value={target}>
                {t(`check.target.${target}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          {PATHED.includes(row.target) ? <input className="input mono" style={{ width: 170 }} value={row.path} onChange={(event) => set(index, { path: event.target.value })} placeholder={row.target === 'json' ? 'data.items[0].id' : 'content-type'} aria-label={t('check.assert.path')} /> : null}
          <SelectBox className="select" style={{ width: 150 }} value={row.op} onChange={(event) => set(index, { op: event.target.value as AssertOp })} aria-label={t('check.assert.op')}>
            {ASSERT_OPS.map((op) => (
              <option key={op} value={op}>
                {t(`check.op.${op}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          {!NO_VALUE.includes(row.op) ? <input className="input mono" style={{ flex: 1, minWidth: 110 }} value={row.value} onChange={(event) => set(index, { value: event.target.value })} aria-label={t('check.assert.value')} /> : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(rows.filter((_, at) => at !== index))} aria-label={t('common.remove')}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...rows, { target: targets[0], path: '', op: kind === 'http' ? 'equals' : 'below', value: kind === 'http' ? '200-399' : '1000' }])}>
        <Icon name="plus" size={13} />
        {t('check.assert.add')}
      </button>
    </div>
  );
}

function HttpStepFields({ step, onChange }: { step: HttpStep; onChange: (step: HttpStep) => void }) {
  const t = useTranslator();
  const set = (patch: Partial<HttpStep>) => onChange({ ...step, ...patch });
  const compare = step.compare;
  const contract = step.contract;
  return (
    <>
      <div className="row wrap" style={{ gap: 6 }}>
        <SelectBox className="select" style={{ width: 110 }} value={step.method} onChange={(event) => set({ method: event.target.value as HttpStep['method'] })} aria-label={t('check.method')}>
          {CHECK_METHODS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </SelectBox>
        <input className="input mono" style={{ flex: 1, minWidth: 220 }} value={step.url} onChange={(event) => set({ url: event.target.value })} placeholder="{{base}}/health" aria-label="URL" />
      </div>
      <label className="check small">
        <input type="checkbox" checked={step.auth === 'resource'} onChange={(event) => set({ auth: event.target.checked ? 'resource' : 'none' })} />
        {t('tests.step.auth')}
      </label>
      <span className="hint">{t('tests.step.authHint')}</span>
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('check.headers')}</span>
        {step.headers.map((header, at) => (
          <div key={at} className="row wrap" style={{ gap: 6 }}>
            <input className="input mono" style={{ width: 180 }} value={header.name} onChange={(event) => set({ headers: step.headers.map((row, position) => (position === at ? { ...row, name: event.target.value } : row)) })} placeholder="accept" aria-label={t('tests.step.headerName')} />
            <input className="input mono" style={{ flex: 1, minWidth: 160 }} value={header.value} onChange={(event) => set({ headers: step.headers.map((row, position) => (position === at ? { ...row, value: event.target.value } : row)) })} placeholder="Bearer {{secret.TOKEN}}" aria-label={t('tests.step.headerValue')} />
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
          <textarea className="input mono" rows={4} value={step.body} onChange={(event) => set({ body: event.target.value })} placeholder={'{"sku": "test-{{run}}"}'} />
        </div>
      ) : null}
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('check.assertions')}</span>
        <AssertionRows kind="http" rows={step.assertions} onChange={(assertions) => set({ assertions })} />
      </div>
      <label className="check small">
        <input type="checkbox" checked={step.compare !== null} onChange={(event) => set({ compare: event.target.checked ? { headers: ['content-type'], values: [], ignore: [] } : null })} />
        {t('tests.step.compare')}
      </label>
      {compare ? (
        <div className="form-grid">
          <div className="field">
            <span className="label">{t('tests.step.compareHeaders')}</span>
            <ListInput key={compare.headers.join('|')} values={compare.headers} onCommit={(headers) => set({ compare: { ...compare, headers: headers.map((item) => item.toLowerCase()) } })} placeholder="content-type" />
          </div>
          <div className="field">
            <span className="label">{t('tests.step.compareValues')}</span>
            <ListInput key={compare.values.join('|')} values={compare.values} onCommit={(values) => set({ compare: { ...compare, values } })} placeholder="data.status, data.items[].sku" />
          </div>
          <div className="field full">
            <span className="label">{t('tests.step.compareIgnore')}</span>
            <ListInput key={compare.ignore.join('|')} values={compare.ignore} onCommit={(ignore) => set({ compare: { ...compare, ignore } })} placeholder="meta.**, data.items[].updatedAt" />
            <span className="hint">{t('tests.step.compareHint')}</span>
          </div>
        </div>
      ) : null}
      <label className="check small">
        <input type="checkbox" checked={step.contract !== null} onChange={(event) => set({ contract: event.target.checked ? { spec: '', method: step.method.toLowerCase(), path: '' } : null })} />
        {t('tests.step.contract')}
      </label>
      {contract ? (
        <div className="form-grid">
          <div className="field full">
            <span className="label">{t('tests.step.contractSpec')}</span>
            <input className="input mono" value={contract.spec} onChange={(event) => set({ contract: { ...contract, spec: event.target.value } })} placeholder="https://orders-api.example.com/openapi.json" />
          </div>
          <div className="field">
            <span className="label">{t('tests.step.contractMethod')}</span>
            <input className="input mono" value={contract.method} onChange={(event) => set({ contract: { ...contract, method: event.target.value } })} placeholder="get" />
          </div>
          <div className="field">
            <span className="label">{t('tests.step.contractPath')}</span>
            <input className="input mono" value={contract.path} onChange={(event) => set({ contract: { ...contract, path: event.target.value } })} placeholder="/orders/{id}" />
          </div>
        </div>
      ) : null}
    </>
  );
}

function ProtocolStepFields({ step, resourceKind, onChange }: { step: ProtocolStep; resourceKind: string | null; onChange: (step: ProtocolStep) => void }) {
  const t = useTranslator();
  const set = (patch: Partial<ProtocolStep>) => onChange({ ...step, ...patch });
  const ops = (resourceKind && OPS_BY_KIND[resourceKind]) || [...PROTOCOL_OPS];
  return (
    <>
      <div className="row wrap" style={{ gap: 6 }}>
        <SelectBox className="select" style={{ width: 200 }} value={step.op} onChange={(event) => set({ op: event.target.value as ProtocolOp })} aria-label={t('tests.step.op')}>
          {ops.map((op) => (
            <option key={op} value={op}>
              {t(`tests.op.${op}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
        {step.op === 'pubsub' || (step.op === 'write' && resourceKind === 'nats') ? <input className="input mono" style={{ flex: 1, minWidth: 200 }} value={step.subject} onChange={(event) => set({ subject: event.target.value })} placeholder="_wizmoni.test.{{run}}" aria-label={t('tests.step.subject')} /> : null}
        {step.op === 'write' && resourceKind !== 'nats' ? <input className="input mono" style={{ flex: 1, minWidth: 200 }} value={step.key} onChange={(event) => set({ key: event.target.value })} placeholder="wizmoni:test:{{run}}" aria-label={t('tests.step.key')} /> : null}
      </div>
      {step.op === 'query' || (step.op === 'write' && resourceKind === 'postgres') ? (
        <div className="field">
          <span className="label">{t('tests.step.query')}</span>
          <textarea className="input mono" rows={3} value={step.query} onChange={(event) => set({ query: event.target.value })} placeholder={resourceKind === 'redis' ? 'DBSIZE' : 'SELECT 1'} />
        </div>
      ) : null}
      <span className="hint">{t(`tests.opHint.${step.op}` as MessageKey)}</span>
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('check.assertions')}</span>
        <AssertionRows kind="protocol" rows={step.assertions} onChange={(assertions) => set({ assertions })} />
      </div>
    </>
  );
}

export function StepEditor({ step, index, resourceKind, onChange, onRemove, onMove, removable, last }: { step: TestStep; index: number; resourceKind: string | null; onChange: (step: TestStep) => void; onRemove: () => void; onMove: (by: -1 | 1) => void; removable: boolean; last: boolean }) {
  const t = useTranslator();
  return (
    <div className="step-card">
      <div className="row spread wrap" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 6, flex: '1 1 200px' }}>
          <b className="small">{t('tests.step.n', { n: index + 1 })}</b>
          <input className="input input-sm" style={{ flex: 1, minWidth: 120 }} value={step.name} onChange={(event) => onChange({ ...step, name: event.target.value })} placeholder={t('tests.step.name')} aria-label={t('tests.step.name')} />
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button type="button" className="btn btn-sm btn-ghost" disabled={index === 0} onClick={() => onMove(-1)} aria-label={t('tests.step.up')}>
            <Icon name="down" size={13} style={{ transform: 'rotate(180deg)' }} />
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={last} onClick={() => onMove(1)} aria-label={t('tests.step.down')}>
            <Icon name="down" size={13} />
          </button>
          {removable ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onRemove} aria-label={t('common.remove')}>
              <Icon name="trash" size={13} />
            </button>
          ) : null}
        </div>
      </div>
      {step.kind === 'http' ? <HttpStepFields step={step} onChange={onChange} /> : <ProtocolStepFields step={step} resourceKind={resourceKind} onChange={onChange} />}
    </div>
  );
}
