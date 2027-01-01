'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { niceScale, wholeScale } from '@/core/format/scale';
import { foldPoints, stackSeries } from '@/core/format/stack';
import type { TickKind, TimeTick } from '@/core/time/ticks';
import { timeTicks } from '@/core/time/ticks';
import { useNumberLocale } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useBox } from '@/shared/lib/use-box';

/** A tiny trend line. Values oldest first; an empty list draws nothing. Fluid lines fill their container's width. */
export function Sparkline({
  values,
  width: fixedWidth = 120,
  height: fixedHeight = 32,
  color = 'var(--chart-1)',
  area = true,
  fluid = false,
  fill = false,
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  area?: boolean;
  fluid?: boolean;
  fill?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!(fluid || fill) || !box.current) return;
    const observer = new ResizeObserver((entries) => setMeasured({ width: Math.max(40, Math.floor(entries[0].contentRect.width)), height: Math.max(16, Math.floor(entries[0].contentRect.height)) }));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [fluid, fill]);
  const width = fluid || fill ? (measured?.width ?? fixedWidth) : fixedWidth;
  const height = fill ? (measured?.height ?? fixedHeight) : fixedHeight;
  const svg = (() => {
    if (values.length < 2) return <svg className="spark" width={width} height={height} aria-hidden="true" />;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const step = (width - 4) / (values.length - 1);
    const points = values.map((value, index) => [index * step, height - 2 - ((value - min) / span) * (height - 4)] as const);
    const line = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const last = points[points.length - 1];
    const fill = `${line} L${last[0].toFixed(1)} ${height} L0 ${height} Z`;
    return (
      <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".55" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {area ? <path className="area" d={fill} fill={`url(#g${id})`} style={{ opacity: 0.35 }} /> : null}
        <path className="line" d={line} stroke={color} />
        <circle cx={last[0]} cy={last[1]} r="2.6" fill={color}>
          <animate attributeName="r" values="2.6;4;2.6" dur="1.8s" repeatCount="indefinite" />
        </circle>
      </svg>
    );
  })();
  if (!fluid && !fill) return svg;
  return (
    <div ref={box} className={cn('spark-fluid', fill && 'is-fill')}>
      {svg}
    </div>
  );
}

/** A number that eases to its new value instead of jumping. */
export function AnimatedNumber({ value, format }: { value: number | null; format: (value: number | null) => string }) {
  const [shown, setShown] = useState<number | null>(value);
  const from = useRef<number | null>(value);
  useEffect(() => {
    if (value === null || from.current === null || !Number.isFinite(value) || !Number.isFinite(from.current)) {
      from.current = value;
      setShown(value);
      return;
    }
    const start = from.current;
    const end = value;
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - began) / 700);
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(start + (end - start) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
      else from.current = end;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{format(shown)}</>;
}

export function Meter({ ratio, tone }: { ratio: number | null; tone?: 'ok' | 'warn' | 'crit' | 'accent' }) {
  const width = ratio === null ? 0 : Math.max(0, Math.min(1, ratio)) * 100;
  const auto = tone ?? (ratio === null ? 'accent' : ratio >= 0.9 ? 'crit' : ratio >= 0.7 ? 'warn' : 'ok');
  return (
    <div className="meter" role="meter" aria-valuenow={Math.round(width)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('fill', auto !== 'accent' && auto)} style={{ width: `${width}%` }} />
    </div>
  );
}

/** A ring that fills to `ratio`, with the centre text the caller provides. */
export function Gauge({ ratio, label, sub, size = 132 }: { ratio: number | null; label: ReactNode; sub?: ReactNode; size?: number }) {
  const radius = size / 2 - 10;
  const circumference = 2 * Math.PI * radius;
  const value = ratio === null ? 0 : Math.max(0, Math.min(1, ratio));
  const color = ratio === null ? 'var(--line-3)' : value >= 0.85 ? 'var(--crit)' : value >= 0.7 ? 'var(--warn)' : 'var(--accent)';
  return (
    <svg className="gauge" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle className="track" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth="10" />
      <circle
        className="value"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - value)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y={sub ? '48%' : '50%'} dominantBaseline={sub ? undefined : 'central'} textAnchor="middle" fill="var(--text-1)" fontSize={Math.round(size / 6.2)} fontWeight="600">
        {label}
      </text>
      {sub ? (
        <text x="50%" y="64%" textAnchor="middle" fill="var(--text-3)" fontSize="10.5">
          {sub}
        </text>
      ) : null}
    </svg>
  );
}

/**
 * A queue drawn as a tank: the level is the backlog against a scale, the surface moves
 * so a full tank reads as alive rather than as a static bar.
 */
export function QueueTank({ ratio, label, width = 64, height = 84, tone }: { ratio: number; label: ReactNode; width?: number; height?: number; tone?: 'ok' | 'warn' | 'crit' }) {
  const id = useId();
  const level = Math.max(0.02, Math.min(1, ratio));
  const top = 8 + (height - 16) * (1 - level);
  const color = tone === 'crit' ? 'var(--crit)' : tone === 'warn' ? 'var(--warn)' : 'var(--accent)';
  const wave = (offset: number) => {
    const segment = width / 2;
    let d = `M0 ${top}`;
    for (let index = 0; index < 4; index += 1) {
      const start = index * segment;
      const crest = top + (index % 2 === 0 ? -4 : 4) + offset;
      d += ` Q ${start + segment / 2} ${crest} ${start + segment} ${top}`;
    }
    return `${d} L ${width * 2} ${height} L 0 ${height} Z`;
  };
  return (
    <svg className="tank" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <defs>
        <clipPath id={`c${id}`}>
          <rect x="4" y="4" width={width - 8} height={height - 8} rx="10" />
        </clipPath>
        <linearGradient id={`t${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".85" />
          <stop offset="1" stopColor={color} stopOpacity=".35" />
        </linearGradient>
      </defs>
      <rect className="glass" x="4" y="4" width={width - 8} height={height - 8} rx="10" />
      <g clipPath={`url(#c${id})`}>
        <path className="wave back" d={wave(2)} fill={color} opacity=".35" />
        <path className="wave" d={wave(0)} fill={`url(#t${id})`} />
      </g>
      <text x="50%" y={height / 2 + 4} textAnchor="middle" fill="var(--text-1)" fontSize="11" fontWeight="700" style={{ fontFamily: 'var(--font-mono)' }}>
        {label}
      </text>
    </svg>
  );
}

export interface ChartMarker {
  at: number;
  label: string;
  tone?: 'accent' | 'warn' | 'crit';
}

export interface ChartSeries {
  label: string;
  color: string;
  points: { at: number; value: number }[];
  dashed?: boolean;
  fill?: boolean;
}

export interface ChartBand {
  label: string;
  color: string;
  points: { at: number; low: number; high: number }[];
}

export interface ChartLine {
  value: number;
  label: string;
  tone?: 'accent' | 'warn' | 'crit';
}

const LABELS: Record<TickKind, Intl.DateTimeFormatOptions> = {
  second: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  minute: { hour: '2-digit', minute: '2-digit' },
  day: { day: 'numeric', month: 'short' },
  month: { month: 'short', year: 'numeric' },
};
const axisFormats = new Map<string, Intl.DateTimeFormat>();

function tickLabel({ at, kind }: TimeTick, locale: string, timeZone: string): string {
  const key = `${locale}|${timeZone}|${kind}`;
  let format = axisFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { ...LABELS[kind], timeZone });
    axisFormats.set(key, format);
  }
  return format.format(at);
}

const GLYPH = 6.1;
const TICK_ROOM = 70;
const BAR_ROOM = 9;

/** The width the values beside the vertical axis need. */
function axisRoom(texts: readonly string[], least: number): number {
  return Math.min(96, Math.max(least, Math.round(Math.max(...texts.map((text) => text.length)) * GLYPH + 14)));
}

export interface PlacedLabel {
  at: number;
  text: string;
  anchor: 'middle' | 'end';
}

/** The labels of a time axis at round moments; a label that would touch the one before it is left out. */
export function axisLabels(from: number, to: number, x: (at: number) => number, right: number, room: number, locale: string, timeZone: string, days = false): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  let taken = -Infinity;
  for (const tick of timeTicks(from, to, Math.max(1, Math.min(9, Math.floor(room / TICK_ROOM))), timeZone)) {
    if (days && tick.kind !== 'day' && tick.kind !== 'month') continue;
    const text = tickLabel(tick, locale, timeZone);
    const half = (text.length * GLYPH) / 2;
    const anchor = x(tick.at) + half > right + 8 ? 'end' : 'middle';
    const start = x(tick.at) - (anchor === 'end' ? half * 2 : half);
    if (start < taken + 8) continue;
    taken = start + half * 2;
    placed.push({ at: tick.at, text, anchor });
  }
  return placed;
}

/** Consecutive points closer than `gapMs`; a longer pause starts a new run, so missing time is not drawn as a line. */
function runs<T extends { at: number }>(points: readonly T[], gapMs: number | undefined): T[][] {
  if (!gapMs) return [[...points]];
  const out: T[][] = [];
  for (const point of points) {
    const current = out[out.length - 1];
    if (current && point.at - current[current.length - 1].at <= gapMs) current.push(point);
    else out.push([point]);
  }
  return out;
}

function nearestTo<T extends { at: number }>(points: readonly T[], at: number): T | null {
  return points.reduce<T | null>((best, point) => (!best || Math.abs(point.at - at) < Math.abs(best.at - at) ? point : best), null);
}

/** How values over time are drawn: lines over each other, areas on top of each other, or a bar per step of time. */
export type ChartMode = 'lines' | 'stacked' | 'bars';

/** The legend under a chart that fills its frame: one line, or two when the names need them and the frame has the height. */
function legendRoom(names: readonly string[], box: { width: number; height: number }): { double: boolean; height: number } {
  const asked = names.reduce((sum, name) => sum + name.length * 6 + 28, 0);
  const double = asked > (box.width || 640) && box.height >= 170;
  return { double, height: double ? 44 : 24 };
}

/** A time-series chart with a hover readout. Every series shares the time axis; `days` marks points that stand for whole days, the same for every reader. */
export function AreaChart({
  series,
  height = 220,
  format,
  empty,
  window: span,
  gapMs,
  markers = [],
  maxValue,
  bands = [],
  lines = [],
  fit = false,
  mode = 'lines',
  bucketMs,
  days = false,
  legend: legendWanted = true,
}: {
  series: ChartSeries[];
  height?: number;
  format: (value: number) => string;
  empty: ReactNode;
  window?: { from: number; to: number } | undefined;
  gapMs?: number | undefined;
  markers?: ChartMarker[];
  maxValue?: number;
  bands?: ChartBand[];
  lines?: ChartLine[];
  fit?: boolean;
  mode?: ChartMode;
  bucketMs?: number;
  days?: boolean;
  legend?: boolean;
}) {
  const [ref, box] = useBox();
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const width = box.width || 640;
  const locale = useNumberLocale();
  const viewerZone = useTimeZone();
  const timeZone = days ? 'UTC' : viewerZone;
  const legend = legendWanted && (!fit || series.length > 1);
  const room = legendRoom(series.map((item) => item.label), box);
  const plotHeight = fit ? Math.max(48, (box.height || height) - (legend ? room.height : 0)) : height;
  const top = fit ? 10 : 8;
  const bottom = 22;
  const times = [...series.flatMap((item) => item.points.map((point) => point.at)), ...bands.flatMap((band) => band.points.map((point) => point.at))];
  const measured = series.some((item) => item.points.length > 0);
  const t0 = span?.from ?? Math.min(...times);
  const t1 = span?.to ?? Math.max(...times);
  const unitMs = bucketMs ?? Math.max(1, (t1 - t0) / 60);
  const stepMs = mode === 'bars' ? Math.max(1, Math.ceil((t1 - t0) / Math.max(1, (width - 60) / BAR_ROOM) / unitMs)) * unitMs : 0;
  const drawn = useMemo(() => (mode === 'bars' && measured ? series.map((item) => ({ ...item, points: foldPoints(item.points, t0, stepMs) })) : series), [mode, measured, series, t0, stepMs]);
  const layers = useMemo(() => (mode === 'lines' ? null : stackSeries(drawn)), [mode, drawn]);

  if (!measured)
    return (
      <div className={cn('chart', fit && 'is-fit')} ref={ref}>
        <div className="empty small">{empty}</div>
      </div>
    );

  const values = layers ? layers.flatMap((layer) => layer.points.map((point) => point.base + point.value)) : drawn.flatMap((item) => item.points.map((point) => point.value));
  const high = Math.max(...values, ...bands.flatMap((band) => band.points.map((point) => point.high)), ...lines.map((line) => line.value));
  const domain = (() => {
    if (fit) return niceScale(Math.min(0, ...values), maxValue ?? high, Math.max(2, Math.min(5, Math.floor((plotHeight - top - bottom) / 30))));
    const max = maxValue ?? (high <= 0 ? 1 : high * 1.12);
    return { min: 0, max, ticks: [0, 0.25, 0.5, 0.75, 1].map((ratio) => max * ratio) };
  })();
  const labels = domain.ticks.map((tick) => format(tick));
  const left = axisRoom(labels, fit ? 30 : 52);
  const innerW = Math.max(10, width - left - (fit ? 10 : 8));
  const innerH = Math.max(10, plotHeight - bottom - top);
  const x = (t: number) => left + ((t - t0) / Math.max(1, t1 - t0)) * innerW;
  const y = (v: number) => top + innerH - ((v - domain.min) / Math.max(1e-9, domain.max - domain.min)) * innerH;
  const hoverTime = hover === null ? null : t0 + ((hover - left) / innerW) * (t1 - t0);
  const nearest = hoverTime === null ? [] : (layers ?? drawn).map((item) => nearestTo<{ at: number; value: number; base?: number }>(item.points, hoverTime - stepMs / 2));
  const hoverSum = nearest.reduce((sum, point) => sum + (point?.value ?? 0), 0);
  const barWidth = Math.max(1.5, (stepMs / Math.max(1, t1 - t0)) * innerW - 2);

  return (
    <div className={cn('chart', fit && 'is-fit')} ref={ref}>
      <svg
        height={plotHeight}
        onMouseMove={(event) => {
          const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
          setHover(px >= left && px <= left + innerW ? px : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {fit && !layers ? (
          <defs>
            {drawn.map((item, index) => (
              <linearGradient key={index} id={`${uid}-${index}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={item.color} stopOpacity="0.34" />
                <stop offset="1" stopColor={item.color} stopOpacity="0.02" />
              </linearGradient>
            ))}
          </defs>
        ) : null}
        <g className="axis">
          {domain.ticks.map((tick, index) => (
            <g key={tick}>
              <line className="grid-line" x1={left} x2={left + innerW} y1={y(tick)} y2={y(tick)} />
              <text x={left - 8} y={y(tick) + 3} textAnchor="end">
                {labels[index]}
              </text>
            </g>
          ))}
          {axisLabels(t0, t1, x, left + innerW, innerW, locale, timeZone, days).map((tick) => (
            <text key={tick.at} x={x(tick.at)} y={plotHeight - 4} textAnchor={tick.anchor}>
              {tick.text}
            </text>
          ))}
        </g>
        {bands.map((band) =>
          band.points.length > 1 ? (
            <path
              key={band.label}
              className="chart-band"
              fill={band.color}
              d={`${band.points.map((point, index) => `${index ? 'L' : 'M'}${x(point.at).toFixed(1)} ${y(Math.min(point.high, domain.max)).toFixed(1)}`).join(' ')} ${[...band.points]
                .reverse()
                .map((point) => `L${x(point.at).toFixed(1)} ${y(Math.max(domain.min, point.low)).toFixed(1)}`)
                .join(' ')} Z`}
            />
          ) : null,
        )}
        {layers && mode === 'bars'
          ? layers.map((layer, index) => (
              <g key={layer.label} fill={drawn[index].color}>
                {layer.points.map((point) =>
                  point.value > 0 ? <rect key={point.at} className="bar" x={x(point.at) + 1} y={y(point.base + point.value)} width={Math.min(barWidth, Math.max(1.5, left + innerW - x(point.at) - 1))} height={Math.max(1, y(point.base) - y(point.base + point.value) - (point.base > 0 ? 1 : 0))} /> : null,
                )}
              </g>
            ))
          : null}
        {layers && mode === 'stacked'
          ? layers.map((layer, index) => (
              <g key={layer.label}>
                {runs(layer.points, gapMs).map((run) => {
                  const edge = run.map((point, at) => `${at ? 'L' : 'M'}${x(point.at).toFixed(1)} ${y(point.base + point.value).toFixed(1)}`).join(' ');
                  const back = [...run].reverse().map((point) => `L${x(point.at).toFixed(1)} ${y(point.base).toFixed(1)}`).join(' ');
                  return run.length === 1 ? (
                    <rect key={run[0].at} x={x(run[0].at) - 1} y={y(run[0].base + run[0].value)} width="2" height={Math.max(1, y(run[0].base) - y(run[0].base + run[0].value))} fill={drawn[index].color} />
                  ) : (
                    <g key={run[0].at}>
                      <path className="series-layer" d={`${edge} ${back} Z`} fill={drawn[index].color} />
                      <path className="series-edge" d={edge} stroke={drawn[index].color} />
                    </g>
                  );
                })}
              </g>
            ))
          : null}
        {layers
          ? null
          : drawn.map((item, seriesIndex) => (
              <g key={item.label}>
                {runs(item.points, gapMs).map((run) => {
                  if (!run.length) return null;
                  if (run.length === 1) return <circle key={run[0].at} cx={x(run[0].at)} cy={y(run[0].value)} r="2.2" fill={item.color} />;
                  const d = run.map((point, index) => `${index ? 'L' : 'M'}${x(point.at).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ');
                  const area = `${d} L${x(run[run.length - 1].at)} ${y(0)} L${x(run[0].at)} ${y(0)} Z`;
                  return (
                    <g key={run[0].at}>
                      {item.fill === false ? null : <path className={cn('series-area', fit && 'is-gradient')} d={area} fill={fit ? `url(#${uid}-${seriesIndex})` : item.color} />}
                      <path className={cn('series', item.dashed && 'is-dashed')} d={d} stroke={item.color} pathLength={item.dashed ? undefined : 1} />
                    </g>
                  );
                })}
              </g>
            ))}
        {lines
          .filter((line) => line.value <= domain.max && line.value >= domain.min)
          .map((line) => (
            <g key={`${line.label}-${line.value}`} className={`chart-line${line.tone ? ` is-${line.tone}` : ''}`}>
              <line x1={left} x2={left + innerW} y1={y(line.value)} y2={y(line.value)} />
              <text x={left + innerW - 4} y={y(line.value) - 4 < top ? y(line.value) + 12 : y(line.value) - 4} textAnchor="end">
                {line.label}
              </text>
            </g>
          ))}
        {markers
          .filter((marker) => marker.at >= t0 && marker.at <= t1)
          .map((marker) => (
            <g key={`${marker.at}-${marker.label}`} className={`chart-marker${marker.tone ? ` is-${marker.tone}` : ''}`}>
              <title>{`${new Date(marker.at).toLocaleString(locale, { timeZone })} · ${marker.label}`}</title>
              <line x1={x(marker.at)} x2={x(marker.at)} y1={top} y2={top + innerH} />
              <path d={`M${x(marker.at) - 4} ${top - 2} L${x(marker.at) + 4} ${top - 2} L${x(marker.at)} ${top + 4} Z`} />
            </g>
          ))}
        {hover !== null ? <line className="hover-line" x1={hover} x2={hover} y1={top} y2={top + innerH} /> : null}
        {fit && hover !== null && mode !== 'bars' ? nearest.map((point, index) => (point ? <circle key={index} className="hover-dot" cx={x(point.at)} cy={y((point.base ?? 0) + point.value)} r="3.5" fill={drawn[index].color} /> : null)) : null}
      </svg>
      {hover !== null && hoverTime !== null ? (
        <div className={cn('tooltip', fit && 'is-side')} style={fit ? (hover > width / 2 ? { right: width - hover + 12, top } : { left: hover + 12, top }) : { left: hover, top: 30 }}>
          <div className="faint">{new Date((layers || days) && nearest[0] ? nearest[0].at : hoverTime).toLocaleString(locale, { dateStyle: 'medium', ...(days ? {} : { timeStyle: 'short' }), timeZone })}</div>
          {drawn.map((item, index) => {
            const point = nearest[index];
            return point ? (
              <div key={item.label} className="row" style={{ gap: 6 }}>
                <i style={{ width: 8, height: 8, borderRadius: 4, background: item.color, display: 'inline-block' }} />
                {item.label}: <b className="num">{format(point.value)}</b>
              </div>
            ) : null;
          })}
          {layers && layers.length > 1 ? (
            <div className="row" style={{ gap: 6 }}>
              Σ <b className="num">{format(hoverSum)}</b>
            </div>
          ) : null}
        </div>
      ) : null}
      {legend ? (
        <div className={cn('legend', fit && 'is-fit', fit && room.double && 'is-double')} style={fit ? undefined : { marginTop: 6 }}>
          {drawn.map((item) => (
            <span key={item.label} title={item.label}>
              <i className={cn(item.dashed && 'is-dashed')} style={item.dashed ? { color: item.color } : { background: item.color }} />
              {fit ? <span className="legend-text">{item.label}</span> : item.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export const SERIES_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
  'color-mix(in oklab, var(--chart-2) 55%, var(--bg-1))',
  'color-mix(in oklab, var(--chart-5) 65%, var(--bg-1))',
];

export interface StackedBucket {
  key: string;
  label: string;
  total: number;
  values: Record<string, number>;
  partial?: boolean;
}

export interface StackedSeries {
  key: string;
  label: string;
  color: string;
}

export function StackedBars({
  buckets,
  series,
  format,
  empty,
  onSelect,
  lines = [],
  height = 220,
  fit = false,
}: {
  buckets: StackedBucket[];
  series: StackedSeries[];
  format: (value: number) => string;
  empty: ReactNode;
  onSelect?: (seriesKey: string) => void;
  lines?: ChartLine[];
  height?: number;
  fit?: boolean;
}) {
  const [ref, box] = useBox();
  const [hover, setHover] = useState<number | null>(null);
  const width = box.width || 640;
  const legend = !fit || series.length > 1;
  const room = legendRoom(series.map((item) => item.label), box);
  const plotHeight = fit ? Math.max(48, (box.height || height) - (legend ? room.height : 0)) : height;
  const positive = (bucket: StackedBucket) => series.reduce((sum, item) => sum + Math.max(0, bucket.values[item.key] ?? 0), 0);
  const peak = Math.max(0, ...buckets.map(positive), ...lines.map((line) => line.value));
  if (!buckets.length || peak <= 0)
    return (
      <div className={cn('chart', fit && 'is-fit')} ref={ref}>
        <div className="empty small">{empty}</div>
      </div>
    );
  const whole = [...buckets.flatMap((bucket) => Object.values(bucket.values)), ...lines.map((line) => line.value)].every((value) => value == null || Number.isInteger(value));
  const top = 8;
  const bottom = 22;
  const innerH = plotHeight - top - bottom;
  const scale = whole && peak <= 20 ? wholeScale(peak) : fit ? niceScale(0, peak, Math.max(2, Math.min(5, Math.floor(innerH / 30)))) : null;
  const max = scale?.max ?? peak * 1.12;
  const y = (value: number) => top + innerH - (value / max) * innerH;
  const ticks = scale?.ticks ?? [0, 0.25, 0.5, 0.75, 1].map((ratio) => max * ratio);
  const left = axisRoom(ticks.map(format), fit ? 30 : 56);
  const innerW = Math.max(10, width - left - 8);
  const slot = innerW / buckets.length;
  const barW = Math.max(2, Math.min(48, slot * 0.72));
  const spaced = (room: number) => Math.max(1, Math.ceil(buckets.length / Math.max(2, Math.floor(innerW / room))));
  const longest = Math.min(24, Math.max(...buckets.map((bucket) => bucket.label.length)));
  const every = spaced(72) > 1 ? spaced(Math.max(72, longest * 6.2 + 12)) : 1;
  const fits = Math.max(3, Math.floor((slot * every - 6) / 6.2));
  const labels: { key: string; text: string; full: string | null; x: number }[] = [];
  let taken = -Infinity;
  for (let index = 0; index < buckets.length; index += every) {
    const { key, label } = buckets[index];
    const text = label.length > fits ? `${label.slice(0, Math.max(1, fits - 1))}…` : label;
    const half = (text.length * GLYPH) / 2;
    const x = Math.max(half, Math.min(left + slot * index + slot / 2, width - half));
    if (x - half < taken + 4) continue;
    taken = x + half;
    labels.push({ key, text, full: text === label ? null : label, x });
  }
  const active = hover === null ? null : buckets[hover];
  const middle = hover === null ? 0 : left + slot * hover + slot / 2;
  return (
    <div className={cn('chart', fit && 'is-fit')} ref={ref}>
      <svg
        height={plotHeight}
        onMouseMove={(event) => {
          const area = event.currentTarget.getBoundingClientRect();
          const index = Math.floor((event.clientX - area.left - left) / slot);
          setHover(index >= 0 && index < buckets.length ? index : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        <g className="axis">
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="grid-line" x1={left} x2={left + innerW} y1={y(tick)} y2={y(tick)} />
              <text x={left - 8} y={y(tick) + 3} textAnchor="end">
                {format(tick)}
              </text>
            </g>
          ))}
          {labels.map((label) => (
            <text key={label.key} x={label.x} y={plotHeight - 4} textAnchor="middle">
              {label.text}
              {label.full ? <title>{label.full}</title> : null}
            </text>
          ))}
        </g>
        {hover !== null ? <rect className="bar-hover" x={left + slot * hover} y={top} width={slot} height={innerH} /> : null}
        {buckets.map((bucket, index) => {
          const x = left + slot * index + (slot - barW) / 2;
          let base = 0;
          return (
            <g key={bucket.key} className={cn('bar-stack', bucket.partial && 'is-partial')}>
              {series.map((item) => {
                const value = Math.max(0, bucket.values[item.key] ?? 0);
                if (!value) return null;
                const y0 = y(base + value);
                const h = Math.max(1, y(base) - y0);
                base += value;
                return (
                  <rect
                    key={item.key}
                    className={cn('bar', onSelect && 'is-clickable')}
                    x={x}
                    y={y0}
                    width={barW}
                    height={h}
                    fill={item.color}
                    onClick={onSelect ? () => onSelect(item.key) : undefined}
                  />
                );
              })}
            </g>
          );
        })}
        {lines
          .filter((line) => line.value <= max)
          .map((line) => (
            <g key={`${line.label}-${line.value}`} className={`chart-line${line.tone ? ` is-${line.tone}` : ''}`}>
              <line x1={left} x2={left + innerW} y1={y(line.value)} y2={y(line.value)} />
              <text x={left + innerW - 4} y={y(line.value) - 4} textAnchor="end">
                {line.label}
              </text>
            </g>
          ))}
      </svg>
      {active && hover !== null ? (
        <div className={cn('tooltip', fit && 'is-side')} style={fit ? (middle > width / 2 ? { right: width - middle + slot / 2 + 8, top } : { left: middle + slot / 2 + 8, top }) : { left: middle, top: 30 }}>
          <div className="faint">{active.label}</div>
          {series
            .filter((item) => (active.values[item.key] ?? 0) !== 0)
            .map((item) => (
              <div key={item.key} className="row" style={{ gap: 6 }}>
                <i style={{ width: 8, height: 8, borderRadius: 4, background: item.color, display: 'inline-block' }} />
                {item.label}: <b className="num">{format(active.values[item.key] ?? 0)}</b>
              </div>
            ))}
          <div className="row" style={{ gap: 6 }}>
            Σ <b className="num">{format(active.total)}</b>
          </div>
        </div>
      ) : null}
      {legend ? (
        <div className={cn('legend', fit && 'is-fit', fit && room.double && 'is-double')} style={fit ? undefined : { marginTop: 6 }}>
          {series.map((item) =>
            onSelect ? (
              <button key={item.key} type="button" className="legend-btn" onClick={() => onSelect(item.key)}>
                <i style={{ background: item.color }} />
                {item.label}
              </button>
            ) : (
              <span key={item.key} title={item.label}>
                <i style={{ background: item.color }} />
                {fit ? <span className="legend-text">{item.label}</span> : item.label}
              </span>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
