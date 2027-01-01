'use client';

import type { KeyboardEvent, PointerEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChartSpec } from '@/core/charts/spec';
import { chartRange, lineSegments, niceScale, pieParts } from '@/core/charts/spec';
import { useTranslator } from '@/shared/i18n/provider';
import { chartFiles } from '@/shared/lib/figure-files';
import { useFormat } from '@/shared/lib/format';
import { SERIES_COLORS } from '../charts';
import { RichFigure } from './figure';
import { DataTable } from './table-block';

const HEIGHT = 240;
const TOP = 10;
const BOTTOM = 24;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver((entries) => setWidth(Math.max(200, entries[0].contentRect.width)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function digitsOf(values: readonly (number | null)[]): number {
  return Math.min(4, Math.max(0, ...values.map((value) => (value === null ? 0 : (/\.(\d+)$/.exec(String(Number(value.toPrecision(12))))?.[1].length ?? 0)))));
}

function withUnit(value: number, digits: number, unit: string | undefined, format: ReturnType<typeof useFormat>): string {
  if (unit === '%') return format.percent(value / 100, digits);
  return unit ? `${format.number(value, digits)} ${unit}` : format.number(value, digits);
}

function column(x: number, w: number, from: number, to: number): string {
  const r = Math.min(4, w / 2, Math.abs(to - from));
  const side = to < from ? 1 : -1;
  return `M${x} ${from}V${to + side * r}Q${x} ${to} ${x + r} ${to}H${x + w - r}Q${x + w} ${to} ${x + w} ${to + side * r}V${from}Z`;
}

function Plot({ spec }: { spec: ChartSpec }) {
  const format = useFormat();
  const { ref, width } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const range = chartRange(spec);
  const scale = niceScale(range.low, range.high);
  const digits = digitsOf(scale.ticks);
  const exact = digitsOf(spec.series.flatMap((item) => item.values));
  const tick = (value: number) => (Math.abs(scale.max) >= 10_000 || Math.abs(scale.min) >= 10_000 ? format.compact(value) : format.number(value, digits));
  const show = (value: number | null | undefined) => (value === null || value === undefined ? '—' : withUnit(value, exact, spec.unit, format));
  const labels = scale.ticks.map(tick);
  const left = Math.max(28, Math.max(...labels.map((label) => label.length)) * 6.4 + 12);
  const innerW = width - left - 8;
  const innerH = HEIGHT - TOP - BOTTOM;
  const count = spec.labels.length;
  const slot = innerW / count;
  const x = (index: number) => left + slot * (index + 0.5);
  const y = (value: number) => TOP + innerH - ((value - scale.min) / (scale.max - scale.min)) * innerH;
  const every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(innerW / 76))));
  const room = Math.max(3, Math.floor((slot * every - 6) / 6.2));
  const bars = spec.type === 'bar';
  const groups = bars && !spec.stacked ? spec.series.length : 1;
  const barW = Math.max(1, Math.min(24, (slot * 0.74 - (groups - 1) * 2) / groups));
  const caps = bars && groups === 1 && !spec.stacked && count <= 14 && slot > 34;
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const index = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - left) / slot);
    setHover(index >= 0 && index < count ? index : null);
  };
  const key = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (event.key === 'Escape') setHover(null);
    if (!step) return;
    event.preventDefault();
    setHover((current) => (current === null ? (step > 0 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, current + step))));
  };
  return (
    <div className="chart rich-chart" ref={ref}>
      <svg height={HEIGHT} role="img" aria-label={[spec.title, ...spec.series.map((item) => item.name)].filter(Boolean).join(', ')} tabIndex={0} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} onKeyDown={key} onBlur={() => setHover(null)}>
        <g className="axis">
          {scale.ticks.map((value, index) => (
            <g key={value}>
              <line className={value === 0 ? 'zero-line' : 'grid-line'} x1={left} x2={left + innerW} y1={y(value)} y2={y(value)} />
              <text x={left - 8} y={y(value) + 3} textAnchor="end">
                {labels[index]}
              </text>
            </g>
          ))}
          {spec.labels.map((label, index) =>
            index % every === 0 ? (
              <text key={index} x={x(index)} y={HEIGHT - 6} textAnchor="middle">
                {label.length > room ? `${label.slice(0, Math.max(1, room - 1))}…` : label}
              </text>
            ) : null,
          )}
        </g>
        {hover !== null && bars ? <rect className="bar-hover" x={left + slot * hover} y={TOP} width={slot} height={innerH} /> : null}
        {hover !== null && !bars ? <line className="hover-line" x1={x(hover)} x2={x(hover)} y1={TOP} y2={TOP + innerH} /> : null}
        {bars
          ? spec.labels.map((_, index) => {
              let up = 0;
              let down = 0;
              return (
                <g key={index}>
                  {spec.series.map((item, series) => {
                    const value = item.values[index];
                    if (value === null || value === 0) return null;
                    const base = spec.stacked ? (value > 0 ? up : down) : 0;
                    if (value > 0) up += value;
                    else down += value;
                    const start = x(index) - (groups * barW + (groups - 1) * 2) / 2 + (spec.stacked ? 0 : series * (barW + 2));
                    const from = y(base);
                    const to = y(base + value);
                    const lift = spec.stacked && base !== 0 ? (to < from ? -2 : 2) : 0;
                    return Math.abs(to - from) > Math.abs(lift) ? <path key={series} className="bar" d={column(start, barW, from + lift, to)} fill={SERIES_COLORS[series]} /> : null;
                  })}
                  {caps && spec.series[0].values[index] !== null ? (
                    <text className="cap" x={x(index)} y={y(spec.series[0].values[index]!) + (spec.series[0].values[index]! < 0 ? 13 : -5)} textAnchor="middle">
                      {format.number(spec.series[0].values[index], exact)}
                    </text>
                  ) : null}
                </g>
              );
            })
          : spec.series.map((item, series) =>
              lineSegments(item.values, (index, value) => [x(index), y(value)]).map((points, segment) => {
                const d = points.map(([px, py], index) => `${index ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
                const last = points[points.length - 1];
                return (
                  <g key={`${series}-${segment}`}>
                    {spec.type === 'area' && points.length > 1 ? <path className="series-wash" d={`${d}L${last[0].toFixed(1)} ${y(0).toFixed(1)}L${points[0][0].toFixed(1)} ${y(0).toFixed(1)}Z`} fill={SERIES_COLORS[series]} /> : null}
                    {points.length > 1 ? <path className="series is-still" d={d} stroke={SERIES_COLORS[series]} /> : null}
                    {points.length === 1 || count <= 12 ? points.map(([px, py]) => <circle key={px} className="hover-dot" cx={px} cy={py} r={4} fill={SERIES_COLORS[series]} />) : null}
                  </g>
                );
              }),
            )}
        {hover !== null && !bars ? spec.series.map((item, series) => (item.values[hover] === null ? null : <circle key={series} className="hover-dot" cx={x(hover)} cy={y(item.values[hover]!)} r={4.5} fill={SERIES_COLORS[series]} />)) : null}
      </svg>
      {hover !== null ? (
        <div className="tooltip is-side" style={x(hover) > width / 2 ? { right: width - x(hover) + 12, top: TOP } : { left: x(hover) + 12, top: TOP }}>
          <div className="faint">{spec.labels[hover]}</div>
          {spec.series.map((item, series) => (
            <div key={series} className="row" style={{ gap: 6 }}>
              <i className="rich-key" style={{ background: SERIES_COLORS[series] }} />
              <b className="num">{show(item.values[hover])}</b>
              <span className="muted">{item.name}</span>
            </div>
          ))}
        </div>
      ) : null}
      {spec.series.length > 1 ? (
        <div className="legend">
          {spec.series.map((item, series) => (
            <span key={series}>
              <i style={{ background: SERIES_COLORS[series] }} />
              {item.name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Parts({ spec }: { spec: ChartSpec }) {
  const t = useTranslator();
  const format = useFormat();
  const parts = pieParts(spec);
  const digits = digitsOf(parts.map((part) => part.value));
  const color = (index: number, rest: boolean) => (rest ? 'var(--line-3)' : SERIES_COLORS[index]);
  const name = (part: { label: string; rest: boolean }) => (part.rest ? t('rich.rest') : part.label);
  if (!parts.length) return <p className="small muted">{t('rich.noParts')}</p>;
  return (
    <div className="rich-parts">
      <div className="rich-parts-bar" role="img" aria-label={parts.map((part) => `${name(part)} ${format.percent(part.share)}`).join(', ')}>
        {parts.map((part, index) => (
          <span key={index} style={{ flexGrow: part.share, background: color(index, part.rest) }} title={`${name(part)}: ${format.percent(part.share)}`} />
        ))}
      </div>
      <ul>
        {parts.map((part, index) => (
          <li key={index}>
            <i style={{ background: color(index, part.rest) }} />
            <span className="rich-parts-name">{name(part)}</span>
            <b className="num">
              {withUnit(part.value, digits, spec.unit, format)}
            </b>
            <span className="num muted">{format.percent(part.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ChartBlock({ spec, source, lang = 'json' }: { spec: ChartSpec; source: string; lang?: string }) {
  const t = useTranslator();
  const rows = useMemo(() => [[t('rich.label'), ...spec.series.map((item) => (spec.unit ? `${item.name} (${spec.unit})` : item.name))], ...spec.labels.map((label, index) => [label, ...spec.series.map((item) => (item.values[index] === null ? '' : String(item.values[index])))])], [spec, t]);
  const title = spec.title || (spec.series.length === 1 && Number.isNaN(Number(spec.series[0].name)) ? spec.series[0].name : t('rich.chart'));
  return (
    <RichFigure title={spec.unit && spec.type !== 'pie' && !title.toLowerCase().includes(spec.unit.toLowerCase()) ? `${title} (${spec.unit})` : title} source={source} lang={lang} downloads={chartFiles(title, spec, rows, t)} other={{ label: t('rich.table'), node: <DataTable rows={rows} /> }}>
      {spec.type === 'pie' ? <Parts spec={spec} /> : <Plot spec={spec} />}
    </RichFigure>
  );
}
