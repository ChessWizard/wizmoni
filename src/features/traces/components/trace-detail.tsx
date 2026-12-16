'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { waterfall } from '@/core/traces/model';
import type { SpanView, TraceDetail } from '@/services/traces/read';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { CopyButton } from '@/shared/ui/interactive';
import { Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { useSpanDuration } from './format';

const KIND = ['unspecified', 'internal', 'server', 'client', 'producer', 'consumer'];

function Attributes({ title, values }: { title: string; values: Record<string, unknown> }) {
  const entries = Object.entries(values);
  if (!entries.length) return null;
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="label">{title}</span>
      <div className="table-wrap">
        <table className="table compact">
          <tbody>
            {entries
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, value]) => (
                <tr key={key}>
                  <td className="mono xs" style={{ width: '40%' }}>
                    {key}
                  </td>
                  <td className="mono xs" style={{ wordBreak: 'break-all' }}>
                    {typeof value === 'string' ? value : JSON.stringify(value)}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SpanPanel({ span, slug, resourceId, resourceName }: { span: SpanView; slug: string; resourceId: string | null; resourceName: string | null }) {
  const t = useTranslator();
  const format = useFormat();
  const duration = useSpanDuration();
  return (
    <Panel title={span.name} icon="info">
      <div className="stack" style={{ gap: 10 }}>
        <Kv
          items={[
            [t('traces.field.service'), resourceId && resourceName ? <Link key="r" href={`/p/${slug}/resources/${resourceId}`}>{`${span.service} · ${resourceName}`}</Link> : span.service],
            [t('traces.kind'), KIND[span.kind] ?? String(span.kind)],
            [t('traces.duration'), duration(span.durationUs / 1000)],
            [t('traces.started'), format.dateTime(span.startUs / 1000)],
            [t('traces.status'), <Chip key="s" tone={span.status === 2 ? 'crit' : span.status === 1 ? 'ok' : 'muted'}>{span.status === 2 ? t('traces.error') : span.status === 1 ? 'OK' : t('traces.unset')}</Chip>],
            ['span id', <span key="i" className="mono xs">{span.spanId}</span>],
          ]}
        />
        {span.statusMessage ? <Notice tone="crit">{span.statusMessage}</Notice> : null}
        <Attributes title={t('traces.attributes')} values={span.attributes} />
        {span.events.length ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="label">{t('traces.events')}</span>
            {span.events.map((event, index) => (
              <div key={index} className="step-card">
                <div className="row spread">
                  <b className="small">{event.name}</b>
                  <span className="xs faint">+{duration((event.atUs - span.startUs) / 1000)}</span>
                </div>
                <Attributes title="" values={event.attributes} />
              </div>
            ))}
          </div>
        ) : null}
        <Attributes title={t('traces.resource')} values={span.resource} />
        {span.scope ? <div className="xs faint mono">{span.scope}</div> : null}
      </div>
    </Panel>
  );
}

export function TraceDetailView({ slug, detail, resourceNames }: { slug: string; detail: TraceDetail; resourceNames: Record<string, string> }) {
  const t = useTranslator();
  const format = useFormat();
  const duration = useSpanDuration();
  const layout = useMemo(() => waterfall(detail.spans), [detail.spans]);
  const [selected, setSelected] = useState<string | null>(() => detail.spans.find((span) => span.status === 2)?.spanId ?? layout.rows[0]?.span.spanId ?? null);
  const span = detail.spans.find((item) => item.spanId === selected) ?? null;
  const services = [...new Set(detail.spans.map((item) => item.service))];
  const errors = detail.spans.filter((item) => item.status === 2).length;
  const resourceOf = (service: string) => detail.resources[service] ?? null;
  return (
    <div className="stack">
      <Panel title={t('traces.summary')} icon="trace" actions={<CopyButton text={detail.traceId} label={t('traces.copyId')} />}>
        <Kv
          items={[
            [t('traces.started'), format.dateTime(layout.startUs / 1000)],
            [t('traces.duration'), duration(layout.durationUs / 1000)],
            [t('traces.spans'), format.number(detail.spans.length, 0)],
            [t('traces.servicesCol'), services.join(', ')],
            [t('traces.errors'), errors ? <Chip key="e" tone="crit">{errors}</Chip> : '0'],
          ]}
        />
        {detail.truncated ? <Notice tone="warn">{t('traces.truncated')}</Notice> : null}
      </Panel>
      <div className="grid cols-2 align-start">
        <Panel title={t('traces.waterfall')} icon="columns">
          <div className="waterfall" role="list">
            {layout.rows.map((row) => (
              <button
                key={row.span.spanId}
                type="button"
                role="listitem"
                className={`waterfall-row${row.span.spanId === selected ? ' is-on' : ''}`}
                onClick={() => setSelected(row.span.spanId)}
                title={`${row.span.service} · ${row.span.name}`}
              >
                <span className="waterfall-name" style={{ paddingLeft: Math.min(row.depth, 12) * 12 }}>
                  <span className="faint">{row.span.service}</span> {row.span.name}
                </span>
                <span className="waterfall-track">
                  <i className={`waterfall-bar${row.span.status === 2 ? ' is-error' : ''}`} style={{ left: `${row.offset * 100}%`, width: `${Math.max(row.width * 100, 0.3)}%` }} />
                </span>
                <span className="xs num muted">{duration(row.span.durationUs / 1000)}</span>
              </button>
            ))}
          </div>
        </Panel>
        {span ? <SpanPanel span={span} slug={slug} resourceId={resourceOf(span.service)} resourceName={resourceOf(span.service) ? (resourceNames[resourceOf(span.service) ?? ''] ?? null) : null} /> : null}
      </div>
    </div>
  );
}
