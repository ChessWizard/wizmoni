'use client';

import Form from 'next/form';
import Link from 'next/link';
import type { TraceSearch } from '@/core/traces/model';
import type { ServiceSummary, TraceHit } from '@/services/traces/read';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { useConsoleOrigin } from '@/shared/lib/origin';
import { Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { CopyButton } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { useSpanDuration } from './format';

const WINDOWS = [15, 60, 360, 1440, 4320, 10080];

export function OtlpSnippet({ endpoint }: { endpoint: string | null }) {
  const t = useTranslator();
  const origin = useConsoleOrigin(endpoint);
  const url = endpoint ?? `${origin}/api/otlp/v1/traces`;
  const env = [`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=${url}`, 'OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf', 'OTEL_EXPORTER_OTLP_TRACES_HEADERS=Authorization=Bearer%20<wzi_token>', 'OTEL_SERVICE_NAME=orders-api'].join('\n');
  const collector = [
    'exporters:',
    '  otlphttp/wizmoni:',
    `    traces_endpoint: ${url}`,
    '    headers:',
    '      Authorization: "Bearer ${env:WIZMONI_INGEST_TOKEN}"',
    '    compression: gzip',
    'service:',
    '  pipelines:',
    '    traces:',
    '      receivers: [otlp]',
    '      processors: [batch]',
    '      exporters: [otlphttp/wizmoni]',
  ].join('\n');
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="small muted">{t('traces.setup.env')}</p>
      <div className="cmd">
        <pre className="code">{env}</pre>
        <CopyButton text={env} />
      </div>
      <p className="small muted">{t('traces.setup.collector')}</p>
      <div className="cmd">
        <pre className="code">{collector}</pre>
        <CopyButton text={collector} />
      </div>
      <p className="xs faint">{t('traces.setup.notes')}</p>
    </div>
  );
}

export function TracesView({
  slug,
  services,
  hits,
  search,
  resources,
  endpoint,
  enabled,
}: {
  slug: string;
  services: ServiceSummary[];
  hits: TraceHit[];
  search: TraceSearch;
  resources: Record<string, string>;
  endpoint: string | null;
  enabled: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const duration = useSpanDuration();
  const base = `/p/${slug}/traces`;
  if (!services.length) {
    return (
      <div className="stack">
        {!enabled ? <Chip tone="warn">{t('traces.disabled')}</Chip> : null}
        <Panel title={t('traces.setup.title')} icon="trace">
          <Empty
            title={t('traces.empty')}
            body={t('traces.emptyBody')}
            action={
              <Link className="btn btn-primary btn-sm" href={`/p/${slug}/settings?tab=ingest`}>
                <Icon name="key" size={13} />
                {t('traces.createToken')}
              </Link>
            }
          />
          <OtlpSnippet endpoint={endpoint} />
        </Panel>
      </div>
    );
  }
  return (
    <div className="stack">
      {!enabled ? <Chip tone="warn">{t('traces.disabled')}</Chip> : null}
      <Panel title={t('traces.services')} icon="api">
        <p className="xs muted">{t('traces.servicesHint')}</p>
        <div className="grid cols-3">
          {services.map((service) => (
            <div key={service.service} className="obs-card stack" style={{ gap: 6 }}>
              <div className="row spread">
                <Link className="title" href={`${base}?service=${encodeURIComponent(service.service)}`}>
                  {service.service}
                </Link>
                {service.errorShare !== null && service.errorShare > 0.01 ? <Chip tone={service.errorShare > 0.05 ? 'crit' : 'warn'}>{format.percent(service.errorShare, 1)}</Chip> : null}
              </div>
              <div className="row spread xs muted">
                <span>{t('traces.rpm', { n: service.requestsPerMin === null ? '—' : format.number(service.requestsPerMin, 1) })}</span>
                <span>p95 {duration(service.p95)}</span>
              </div>
              {service.series.length > 1 ? <Sparkline values={service.series.map((point) => point.requests)} fluid height={28} /> : null}
              <div className="xs faint">
                {service.resourceId && resources[service.resourceId] ? (
                  <Link href={`/p/${slug}/resources/${service.resourceId}`}>{resources[service.resourceId]}</Link>
                ) : (
                  t('traces.unmapped')
                )}{' '}
                · {t('traces.lastSeen', { ago: format.ago(service.lastSeenAt) })}
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title={t('traces.search')} icon="search">
        <Form action={base} className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
          <label className="field" style={{ minWidth: 160 }}>
            <span className="label">{t('traces.field.service')}</span>
            <SelectBox name="service" className="select" defaultValue={search.service}>
              <option value="">{t('traces.anyService')}</option>
              {services.map((service) => (
                <option key={service.service} value={service.service}>
                  {service.service}
                </option>
              ))}
            </SelectBox>
          </label>
          <label className="field" style={{ minWidth: 180 }}>
            <span className="label">{t('traces.field.operation')}</span>
            <input name="op" className="input mono" defaultValue={search.operation} placeholder="POST /v1/messages" />
          </label>
          <label className="field" style={{ width: 120 }}>
            <span className="label">{t('traces.field.minMs')}</span>
            <input name="minMs" className="input" type="number" min={0} defaultValue={search.minMs ?? ''} />
          </label>
          <label className="field" style={{ minWidth: 200 }}>
            <span className="label">{t('traces.field.attribute')}</span>
            <input name="attr" className="input mono" defaultValue={search.attribute} placeholder="http.status_code=500" />
          </label>
          <label className="field" style={{ minWidth: 200 }}>
            <span className="label">{t('traces.field.traceId')}</span>
            <input name="trace" className="input mono" defaultValue={search.traceId} />
          </label>
          <label className="field" style={{ width: 130 }}>
            <span className="label">{t('traces.field.window')}</span>
            <SelectBox name="window" className="select" defaultValue={String(search.windowMin)}>
              {WINDOWS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes < 60 ? t('check.minutes', { n: minutes }) : minutes < 1440 ? t('traces.hours', { n: minutes / 60 }) : t('slo.days', { n: minutes / 1440 })}
                </option>
              ))}
            </SelectBox>
          </label>
          <label className="check small" style={{ marginBottom: 8 }}>
            <input type="checkbox" name="errors" value="1" defaultChecked={search.errorsOnly} />
            {t('traces.field.errorsOnly')}
          </label>
          <button type="submit" className="btn btn-primary btn-sm" style={{ marginBottom: 4 }}>
            <Icon name="search" size={13} />
            {t('traces.find')}
          </button>
          <Link className="btn btn-sm btn-ghost" href={base} style={{ marginBottom: 4 }}>
            {t('traces.reset')}
          </Link>
        </Form>
        {!hits.length ? (
          <Empty title={t('traces.noHits')} body={t('traces.noHitsBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('traces.root')}</th>
                  <th>{t('traces.started')}</th>
                  <th>{t('traces.duration')}</th>
                  <th>{t('traces.spans')}</th>
                  <th>{t('traces.servicesCol')}</th>
                </tr>
              </thead>
              <tbody>
                {hits.map((hit) => (
                  <tr key={hit.traceId}>
                    <td>
                      <Link href={`${base}/${hit.traceId}`} className="row" style={{ gap: 6 }}>
                        {hit.error ? <Chip tone="crit">{t('traces.error')}</Chip> : null}
                        <span className="mono small">{hit.rootName || hit.traceId.slice(0, 16)}</span>
                      </Link>
                      <div className="xs faint mono">
                        {hit.rootService} · {hit.traceId.slice(0, 16)}…
                      </div>
                    </td>
                    <td className="small">
                      {format.dateTime(hit.startedAt)}
                      <div className="xs faint">{format.ago(hit.startedAt)}</div>
                    </td>
                    <td className="small num">{duration(hit.durationMs)}</td>
                    <td className="small num">{format.number(hit.spans, 0)}</td>
                    <td className="xs">{hit.services.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {hits.length >= 50 ? <p className="xs faint">{t('traces.capped')}</p> : null}
      </Panel>
    </div>
  );
}
