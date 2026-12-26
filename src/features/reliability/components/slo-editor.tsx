'use client';

import { useEffect, useState, useTransition } from 'react';
import type { Indicator } from '@/core/slo/model';
import { ALERTING_DEFAULT, SLO_WINDOW_DAYS } from '@/core/slo/model';
import type { SloRow, SloSources } from '@/services/slo/manage';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { saveSloAction, seriesKeysAction } from '../actions';

type Kind = Indicator['kind'];
const OBJECTIVES = [99, 99.5, 99.9, 99.95, 99.99];

interface Template {
  id: string;
  kind: Kind;
  key?: string;
  op?: 'below' | 'above';
  value?: number;
  totalKey?: string;
  badKey?: string;
  badIsPercent?: boolean;
  mode?: 'errors' | 'latency';
  resourceKind?: string;
}

const TEMPLATES: Template[] = [
  { id: 'apiAvailability', kind: 'ratio', totalKey: 'api.request_rate', badKey: 'api.error_pct', badIsPercent: true, resourceKind: 'api' },
  { id: 'apiLatency', kind: 'threshold', key: 'api.latency_p95', op: 'below', value: 500, resourceKind: 'api' },
  { id: 'endpointUp', kind: 'threshold', key: 'endpoint.up', op: 'above', value: 0.5, resourceKind: 'endpoint' },
  { id: 'webappUp', kind: 'threshold', key: 'web.up', op: 'above', value: 0.5, resourceKind: 'webapp' },
  { id: 'proxyErrors', kind: 'ratio', totalKey: 'px.request_rate', badKey: 'px.error_pct', badIsPercent: true, resourceKind: 'proxy' },
  { id: 'zitadelUp', kind: 'threshold', key: 'zt.up', op: 'above', value: 0.5, resourceKind: 'zitadel' },
  { id: 'stackOk', kind: 'threshold', key: 'stack.ok', op: 'above', value: 0.5, resourceKind: 'stack' },
  { id: 'workerBacklog', kind: 'threshold', key: 'worker.backlog', op: 'below', value: 1000, resourceKind: 'worker' },
  { id: 'checkSuccess', kind: 'check' },
  { id: 'traceErrors', kind: 'traces', mode: 'errors' },
  { id: 'traceLatency', kind: 'traces', mode: 'latency' },
];

function KeyField({ projectId, sourceId, value, onChange, id }: { projectId: string; sourceId: string; value: string; onChange: (value: string) => void; id: string }) {
  const [keys, setKeys] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    if (!sourceId) return;
    void seriesKeysAction(projectId, sourceId).then((result) => {
      if (live) setKeys('keys' in result ? result.keys : []);
    });
    return () => {
      live = false;
    };
  }, [projectId, sourceId]);
  return (
    <>
      <input id={id} className="input mono" list={`${id}-keys`} value={value} onChange={(event) => onChange(event.target.value)} placeholder="api.request_rate" />
      <datalist id={`${id}-keys`}>
        {(sourceId ? keys : []).map((key) => (
          <option key={key} value={key} />
        ))}
      </datalist>
    </>
  );
}

function SourceSelect({ sources, value, onChange, id, includeLogs }: { sources: SloSources; value: string; onChange: (value: string) => void; id: string; includeLogs: boolean }) {
  const t = useTranslator();
  return (
    <SelectBox id={id} className="select" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('slo.field.pickSource')}</option>
      <optgroup label={t('slo.field.resources')}>
        {sources.resources.map((resource) => (
          <option key={resource.id} value={resource.id}>
            {resource.name} ({resource.kind})
          </option>
        ))}
      </optgroup>
      {includeLogs && sources.logMetrics.length ? (
        <optgroup label={t('slo.field.logMetrics')}>
          {sources.logMetrics.map((metric) => (
            <option key={metric.id} value={metric.series}>
              {metric.name} · {metric.resourceName}
            </option>
          ))}
        </optgroup>
      ) : null}
    </SelectBox>
  );
}

export function SloEditor({ project, row, sources, services, onClose }: { project: { id: string }; row: SloRow | null; sources: SloSources; services: string[]; onClose: () => void }) {
  const t = useTranslator();
  const initial = row?.indicator ?? null;
  const [name, setName] = useState(row?.name ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [resourceId, setResourceId] = useState(row?.resourceId ?? '');
  const [objective, setObjective] = useState(String(row?.objective ?? 99.9));
  const [windowDays, setWindowDays] = useState<number>(row?.windowDays ?? 28);
  const [kind, setKind] = useState<Kind>(initial?.kind ?? 'ratio');
  const [sourceId, setSourceId] = useState(initial?.kind === 'threshold' ? initial.sourceId : '');
  const [key, setKey] = useState(initial?.kind === 'threshold' ? initial.key : '');
  const [op, setOp] = useState<'below' | 'above'>(initial?.kind === 'threshold' ? initial.op : 'below');
  const [limit, setLimit] = useState(initial?.kind === 'threshold' ? String(initial.value) : '');
  const [totalSource, setTotalSource] = useState(initial?.kind === 'ratio' ? initial.total.sourceId : '');
  const [totalKey, setTotalKey] = useState(initial?.kind === 'ratio' ? initial.total.key : '');
  const [badSource, setBadSource] = useState(initial?.kind === 'ratio' ? initial.bad.sourceId : '');
  const [badKey, setBadKey] = useState(initial?.kind === 'ratio' ? initial.bad.key : '');
  const [badIsPercent, setBadIsPercent] = useState(initial?.kind === 'ratio' ? initial.badIsPercent : false);
  const [checkId, setCheckId] = useState(initial?.kind === 'check' ? initial.checkId : '');
  const [service, setService] = useState(initial?.kind === 'traces' ? initial.service : '');
  const [mode, setMode] = useState<'errors' | 'latency'>(initial?.kind === 'traces' ? initial.mode : 'errors');
  const alerting = row?.alerting ?? ALERTING_DEFAULT;
  const [fastOn, setFastOn] = useState(alerting.fastBurn !== null);
  const [fastBurn, setFastBurn] = useState(String(alerting.fastBurn ?? ALERTING_DEFAULT.fastBurn));
  const [slowOn, setSlowOn] = useState(alerting.slowBurn !== null);
  const [slowBurn, setSlowBurn] = useState(String(alerting.slowBurn ?? ALERTING_DEFAULT.slowBurn));
  const [exhausted, setExhausted] = useState(alerting.exhausted);
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const applyTemplate = (template: Template) => {
    setKind(template.kind);
    const match = template.resourceKind ? sources.resources.find((resource) => resource.kind === template.resourceKind) : undefined;
    if (template.kind === 'threshold') {
      setSourceId(match?.id ?? sourceId);
      setKey(template.key ?? '');
      setOp(template.op ?? 'below');
      setLimit(String(template.value ?? ''));
    } else if (template.kind === 'ratio') {
      setTotalSource(match?.id ?? totalSource);
      setBadSource(match?.id ?? badSource);
      setTotalKey(template.totalKey ?? '');
      setBadKey(template.badKey ?? '');
      setBadIsPercent(Boolean(template.badIsPercent));
    } else if (template.kind === 'traces') setMode(template.mode ?? 'errors');
    if (!name.trim()) setName(t(`slo.template.${template.id}` as MessageKey));
    if (match && !resourceId) setResourceId(match.id);
  };

  const indicator = (): Indicator => {
    if (kind === 'threshold') return { kind, sourceId, key: key.trim(), op, value: Number(limit) };
    if (kind === 'ratio') return { kind, total: { sourceId: totalSource, key: totalKey.trim() }, bad: { sourceId: badSource, key: badKey.trim() }, badIsPercent };
    if (kind === 'check') return { kind, checkId };
    return { kind, service: service.trim(), mode };
  };

  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveSloAction(project.id, row?.id ?? null, {
        name,
        description,
        resourceId: resourceId || null,
        objective: Number(objective),
        windowDays,
        indicator: indicator(),
        alerting: { fastBurn: fastOn ? Number(fastBurn) : null, slowBurn: slowOn ? Number(slowBurn) : null, exhausted },
        enabled,
      });
      if ('error' in result) setError(result.error);
      else onClose();
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? t('slo.edit') : t('slo.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('slo.editorLede')}</p>
        {!row ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="label">{t('slo.templates')}</span>
            <div className="row wrap" style={{ gap: 6 }}>
              {TEMPLATES.filter((template) => !template.resourceKind || sources.resources.some((resource) => resource.kind === template.resourceKind)).map((template) => (
                <button key={template.id} type="button" className="btn btn-sm btn-ghost" onClick={() => applyTemplate(template)}>
                  {t(`slo.template.${template.id}` as MessageKey)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="form-grid">
          <div className="field">
            <label className="label" htmlFor="slo-name">
              {t('slo.field.name')}
            </label>
            <input id="slo-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
          </div>
          <div className="field">
            <label className="label" htmlFor="slo-resource">
              {t('slo.field.resource')}
            </label>
            <SelectBox id="slo-resource" className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
              <option value="">{t('slo.field.noResource')}</option>
              {sources.resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('slo.field.resourceHint')}</span>
          </div>
          <div className="field">
            <label className="label" htmlFor="slo-objective">
              {t('slo.field.objective')}
            </label>
            <input id="slo-objective" className="input" type="number" step="0.001" min={50} max={99.999} value={objective} onChange={(event) => setObjective(event.target.value)} list="slo-objectives" />
            <datalist id="slo-objectives">
              {OBJECTIVES.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <span className="hint">{t('slo.field.objectiveHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('slo.field.window')}</span>
            <Segmented value={String(windowDays)} options={SLO_WINDOW_DAYS.map((days) => ({ value: String(days), label: t('slo.days', { n: days }) }))} onChange={(value) => setWindowDays(Number(value))} />
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="slo-description">
            {t('slo.field.description')}
          </label>
          <textarea id="slo-description" className="input" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} />
        </div>
        <div className="field">
          <span className="label">{t('slo.field.indicator')}</span>
          <Segmented<Kind>
            value={kind}
            options={(['ratio', 'threshold', 'check', 'traces'] as Kind[]).map((value) => ({ value, label: t(`slo.kind.${value}` as MessageKey) }))}
            onChange={setKind}
          />
          <span className="hint">{t(`slo.kind.${kind}.hint` as MessageKey)}</span>
        </div>
        {kind === 'threshold' ? (
          <div className="form-grid">
            <div className="field">
              <label className="label" htmlFor="slo-source">
                {t('slo.field.source')}
              </label>
              <SourceSelect id="slo-source" sources={sources} value={sourceId} onChange={setSourceId} includeLogs />
            </div>
            <div className="field">
              <label className="label" htmlFor="slo-key">
                {t('slo.field.key')}
              </label>
              <KeyField id="slo-key" projectId={project.id} sourceId={sourceId} value={key} onChange={setKey} />
            </div>
            <div className="field">
              <span className="label">{t('slo.field.goodWhen')}</span>
              <Segmented value={op} options={[{ value: 'below', label: t('slo.op.below') }, { value: 'above', label: t('slo.op.above') }]} onChange={(value) => setOp(value as 'below' | 'above')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="slo-limit">
                {t('slo.field.limit')}
              </label>
              <input id="slo-limit" className="input" type="number" step="any" value={limit} onChange={(event) => setLimit(event.target.value)} />
            </div>
          </div>
        ) : null}
        {kind === 'ratio' ? (
          <div className="form-grid">
            <div className="field">
              <label className="label" htmlFor="slo-total-source">
                {t('slo.field.totalSource')}
              </label>
              <SourceSelect id="slo-total-source" sources={sources} value={totalSource} onChange={setTotalSource} includeLogs />
            </div>
            <div className="field">
              <label className="label" htmlFor="slo-total-key">
                {t('slo.field.totalKey')}
              </label>
              <KeyField id="slo-total-key" projectId={project.id} sourceId={totalSource} value={totalKey} onChange={setTotalKey} />
            </div>
            <div className="field">
              <label className="label" htmlFor="slo-bad-source">
                {t('slo.field.badSource')}
              </label>
              <SourceSelect id="slo-bad-source" sources={sources} value={badSource} onChange={setBadSource} includeLogs />
            </div>
            <div className="field">
              <label className="label" htmlFor="slo-bad-key">
                {t('slo.field.badKey')}
              </label>
              <KeyField id="slo-bad-key" projectId={project.id} sourceId={badSource} value={badKey} onChange={setBadKey} />
            </div>
            <label className="check small">
              <input type="checkbox" checked={badIsPercent} onChange={(event) => setBadIsPercent(event.target.checked)} />
              {t('slo.field.badIsPercent')}
            </label>
          </div>
        ) : null}
        {kind === 'check' ? (
          <div className="field">
            <label className="label" htmlFor="slo-check">
              {t('slo.field.check')}
            </label>
            <SelectBox id="slo-check" className="select" value={checkId} onChange={(event) => setCheckId(event.target.value)}>
              <option value="">{t('slo.field.pickCheck')}</option>
              {sources.checks.map((check) => (
                <option key={check.id} value={check.id}>
                  {check.name}
                </option>
              ))}
            </SelectBox>
            {!sources.checks.length ? <span className="hint">{t('slo.field.noChecks')}</span> : null}
          </div>
        ) : null}
        {kind === 'traces' ? (
          <div className="form-grid">
            <div className="field">
              <label className="label" htmlFor="slo-service">
                {t('slo.field.service')}
              </label>
              <input id="slo-service" className="input mono" list="slo-services" value={service} onChange={(event) => setService(event.target.value)} placeholder="orders-api" />
              <datalist id="slo-services">
                {services.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <span className="label">{t('slo.field.mode')}</span>
              <Segmented value={mode} options={[{ value: 'errors', label: t('slo.mode.errors') }, { value: 'latency', label: t('slo.mode.latency') }]} onChange={(value) => setMode(value as 'errors' | 'latency')} />
              <span className="hint">{t('slo.mode.hint')}</span>
            </div>
          </div>
        ) : null}
        <div className="field">
          <span className="label">{t('slo.field.alerting')}</span>
          <span className="hint">{t('slo.alerting.hint')}</span>
          <div className="form-grid">
            <label className="check small">
              <input type="checkbox" checked={fastOn} onChange={(event) => setFastOn(event.target.checked)} />
              {t('slo.alerting.fast')}
              <input className="input" style={{ width: 90 }} type="number" step="0.1" min={1} value={fastBurn} disabled={!fastOn} onChange={(event) => setFastBurn(event.target.value)} aria-label={t('slo.alerting.fast')} />
            </label>
            <label className="check small">
              <input type="checkbox" checked={slowOn} onChange={(event) => setSlowOn(event.target.checked)} />
              {t('slo.alerting.slow')}
              <input className="input" style={{ width: 90 }} type="number" step="0.1" min={1} value={slowBurn} disabled={!slowOn} onChange={(event) => setSlowBurn(event.target.value)} aria-label={t('slo.alerting.slow')} />
            </label>
            <label className="check small">
              <input type="checkbox" checked={exhausted} onChange={(event) => setExhausted(event.target.checked)} />
              {t('slo.alerting.exhausted')}
            </label>
            <label className="check small">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              {t('slo.field.enabled')}
            </label>
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}
