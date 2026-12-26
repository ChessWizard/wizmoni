'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { niceScale, wholeScale } from '@/core/format/scale';
import { useNumberLocale } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';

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

/** A time-series chart with a hover readout. Every series shares the time axis. */
/** A time axis label: seconds for spans under ten minutes, the day for spans over two days. */
function timeLabel(at: number, span: number, locale: string): string {
  const date = new Date(at);
  if (span >= 2 * 86_400_000) {
    return `${date.toLocaleDateString(locale, { day: '2-digit', month: 'short' })} ${date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (span < 10 * 60_000) return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

/** Consecutive points closer than `gapMs`; a longer pause starts a new run, so missing time is not drawn as a line. */
function runs(points: { at: number; value: number }[], gapMs: number | undefined): { at: number; value: number }[][] {
  if (!gapMs) return [points];
  const out: { at: number; value: number }[][] = [];
  for (const point of points) {
    const current = out[out.length - 1];
    if (current && point.at - current[current.length - 1].at <= gapMs) current.push(point);
    else out.push([point]);
  }
  return out;
}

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
}: {
  series: ChartSeries[];
  height?: number;
  format: (value: number) => string;
  empty: ReactNode;
  window?: { from: number; to: number };
  gapMs?: number;
  markers?: ChartMarker[];
  maxValue?: number;
  bands?: ChartBand[];
  lines?: ChartLine[];
  fit?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const [width, setWidth] = useState(640);
  const [boxHeight, setBoxHeight] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[0].contentRect.width);
      setBoxHeight(entries[0].contentRect.height);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  const locale = useNumberLocale();
  const legend = !fit || series.length > 1;
  const plotHeight = fit ? Math.max(48, Math.floor(boxHeight || height) - (legend ? 24 : 0)) : height;
  const top = fit ? 10 : 8;
  const bottom = 22;
  const all = series.flatMap((item) => item.points);
  const domain = all.length
    ? (() => {
        const times = [...all.map((point) => point.at), ...bands.flatMap((band) => band.points.map((point) => point.at))];
        const t0 = span?.from ?? Math.min(...times);
        const t1 = span?.to ?? Math.max(...times);
        const high = Math.max(...all.map((point) => point.value), ...bands.flatMap((band) => band.points.map((point) => point.high)), ...lines.map((line) => line.value));
        if (fit) {
          const low = Math.min(0, ...all.map((point) => point.value));
          const scale = niceScale(low, maxValue ?? high, Math.max(2, Math.min(5, Math.floor((plotHeight - top - bottom) / 30))));
          return { t0, t1, min: scale.min, max: scale.max, ticks: scale.ticks };
        }
        const max = maxValue ?? (high <= 0 ? 1 : high * 1.12);
        return { t0, t1, min: 0, max, ticks: [0, 0.25, 0.5, 0.75, 1].map((ratio) => max * ratio) };
      })()
    : null;

  if (!domain)
    return (
      <div className={cn('chart', fit && 'is-fit')} ref={ref}>
        <div className="empty small">{empty}</div>
      </div>
    );
  const labels = domain.ticks.map((tick) => format(tick));
  const left = fit ? Math.min(88, Math.max(30, Math.round(Math.max(...labels.map((label) => label.length)) * 6.2 + 12))) : 52;
  const innerW = Math.max(10, width - left - (fit ? 10 : 8));
  const innerH = Math.max(10, plotHeight - bottom - top);
  const x = (t: number) => left + ((t - domain.t0) / Math.max(1, domain.t1 - domain.t0)) * innerW;
  const y = (v: number) => top + innerH - ((v - domain.min) / Math.max(1e-9, domain.max - domain.min)) * innerH;
  const timeCount = fit ? Math.max(2, Math.min(6, Math.floor(innerW / 110) + 1)) : 4;
  const timeTicks = fit ? Array.from({ length: timeCount }, (_, index) => domain.t0 + ((domain.t1 - domain.t0) * index) / (timeCount - 1)) : [0, 0.33, 0.66, 1].map((ratio) => domain.t0 + (domain.t1 - domain.t0) * ratio);
  const hoverTime = hover === null ? null : domain.t0 + ((hover - left) / innerW) * (domain.t1 - domain.t0);
  const nearest =
    hoverTime === null
      ? []
      : series.map((item) => item.points.reduce<{ at: number; value: number } | null>((best, point) => (!best || Math.abs(point.at - hoverTime) < Math.abs(best.at - hoverTime) ? point : best), null));
  const anchor = (index: number): 'start' | 'middle' | 'end' => (!fit ? 'middle' : index === 0 ? 'start' : index === timeTicks.length - 1 ? 'end' : 'middle');

  return (
    <div className={cn('chart', fit && 'is-fit')} ref={ref}>
      <svg
        height={plotHeight}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = event.clientX - box.left;
          setHover(px >= left && px <= left + innerW ? px : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {fit ? (
          <defs>
            {series.map((item, index) => (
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
          {timeTicks.map((tick, index) => (
            <text key={index} x={x(tick)} y={plotHeight - 4} textAnchor={anchor(index)}>
              {timeLabel(tick, domain.t1 - domain.t0, locale)}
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
        {series.map((item, seriesIndex) => (
          <g key={item.label}>
            {runs(item.points, gapMs).map((run) => {
              if (run.length === 1) return <circle key={run[0].at} cx={x(run[0].at)} cy={y(run[0].value)} r="2.2" fill={item.color} />;
              const d = run.map((point, index) => `${index ? 'L' : 'M'}${x(point.at).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ');
              const area = `${d} L${x(run[run.length - 1].at)} ${y(0)} L${x(run[0].at)} ${y(0)} Z`;
              return (
                <g key={run[0].at}>
                  {item.fill === false ? null : <path className={cn('series-area', fit && 'is-gradient')} d={area} fill={fit ? `url(#${uid}-${seriesIndex})` : item.color} />}
                  <path className={`series${item.dashed ? ' is-dashed' : ''}`} d={d} stroke={item.color} />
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
              <text x={left + innerW - 4} y={y(line.value) - 4} textAnchor="end">
                {line.label}
              </text>
            </g>
          ))}
        {markers
          .filter((marker) => marker.at >= domain.t0 && marker.at <= domain.t1)
          .map((marker) => (
            <g key={`${marker.at}-${marker.label}`} className={`chart-marker${marker.tone ? ` is-${marker.tone}` : ''}`}>
              <title>{`${new Date(marker.at).toLocaleString(locale)} · ${marker.label}`}</title>
              <line x1={x(marker.at)} x2={x(marker.at)} y1={top} y2={top + innerH} />
              <path d={`M${x(marker.at) - 4} ${top - 2} L${x(marker.at) + 4} ${top - 2} L${x(marker.at)} ${top + 4} Z`} />
            </g>
          ))}
        {hover !== null ? <line className="hover-line" x1={hover} x2={hover} y1={top} y2={top + innerH} /> : null}
        {fit && hover !== null ? nearest.map((point, index) => (point ? <circle key={index} className="hover-dot" cx={x(point.at)} cy={y(point.value)} r="3.5" fill={series[index].color} /> : null)) : null}
      </svg>
      {hover !== null && hoverTime !== null ? (
        <div className={cn('tooltip', fit && 'is-side')} style={fit ? (hover > width / 2 ? { right: width - hover + 12, top } : { left: hover + 12, top }) : { left: hover, top: 30 }}>
          <div className="faint">{new Date(hoverTime).toLocaleString(locale)}</div>
          {series.map((item, index) => {
            const point = nearest[index];
            return point ? (
              <div key={item.label} className="row" style={{ gap: 6 }}>
                <i style={{ width: 8, height: 8, borderRadius: 4, background: item.color, display: 'inline-block' }} />
                {item.label}: <b className="num">{format(point.value)}</b>
              </div>
            ) : null;
          })}
        </div>
      ) : null}
      {legend ? (
        <div className={cn('legend', fit && 'is-fit')} style={fit ? undefined : { marginTop: 6 }}>
          {series.map((item) => (
            <span key={item.label} title={item.label}>
              <i style={{ background: item.color }} />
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
  'color-mix(in oklab, var(--chart-1) 50%, var(--chart-5))',
  'color-mix(in oklab, var(--chart-2) 50%, var(--chart-4))',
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
}: {
  buckets: StackedBucket[];
  series: StackedSeries[];
  format: (value: number) => string;
  empty: ReactNode;
  onSelect?: (seriesKey: string) => void;
  lines?: ChartLine[];
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const positive = (bucket: StackedBucket) => series.reduce((sum, item) => sum + Math.max(0, bucket.values[item.key] ?? 0), 0);
  const peak = Math.max(0, ...buckets.map(positive), ...lines.map((line) => line.value));
  if (!buckets.length || peak <= 0)
    return (
      <div className="chart" ref={ref}>
        <div className="empty small">{empty}</div>
      </div>
    );
  const whole = [...buckets.flatMap((bucket) => Object.values(bucket.values)), ...lines.map((line) => line.value)].every((value) => value == null || Number.isInteger(value));
  const scale = whole && peak <= 20 ? wholeScale(peak) : null;
  const max = scale?.max ?? peak * 1.12;
  const left = 56;
  const top = 8;
  const bottom = 22;
  const innerW = Math.max(10, width - left - 8);
  const innerH = height - top - bottom;
  const slot = innerW / buckets.length;
  const barW = Math.max(2, Math.min(48, slot * 0.72));
  const y = (value: number) => top + innerH - (value / max) * innerH;
  const ticks = scale?.ticks ?? [0, 0.25, 0.5, 0.75, 1].map((ratio) => max * ratio);
  const every = Math.max(1, Math.ceil(buckets.length / Math.max(2, Math.floor(innerW / 72))));
  const fits = Math.max(3, Math.floor((slot * every - 6) / 6.2));
  const active = hover === null ? null : buckets[hover];
  return (
    <div className="chart" ref={ref}>
      <svg
        height={height}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const index = Math.floor((event.clientX - box.left - left) / slot);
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
          {buckets.map((bucket, index) =>
            index % every === 0 ? (
              <text key={bucket.key} x={left + slot * index + slot / 2} y={height - 4} textAnchor="middle">
                {bucket.label.length > fits ? `${bucket.label.slice(0, Math.max(1, fits - 1))}…` : bucket.label}
                {bucket.label.length > fits ? <title>{bucket.label}</title> : null}
              </text>
            ) : null,
          )}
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
        <div className="tooltip" style={{ left: left + slot * hover + slot / 2, top: 30 }}>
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
      <div className="legend" style={{ marginTop: 6 }}>
        {series.map((item) =>
          onSelect ? (
            <button key={item.key} type="button" className="legend-btn" onClick={() => onSelect(item.key)}>
              <i style={{ background: item.color }} />
              {item.label}
            </button>
          ) : (
            <span key={item.key}>
              <i style={{ background: item.color }} />
              {item.label}
            </span>
          ),
        )}
      </div>
    </div>
  );
}
