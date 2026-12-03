'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNumberLocale } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';

/** A tiny trend line. Values oldest first; an empty list draws nothing. Fluid lines fill their container's width. */
export function Sparkline({
  values,
  width: fixedWidth = 120,
  height = 32,
  color = 'var(--chart-1)',
  area = true,
  fluid = false,
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  area?: boolean;
  fluid?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  useEffect(() => {
    if (!fluid || !box.current) return;
    const observer = new ResizeObserver((entries) => setMeasured(Math.max(40, Math.floor(entries[0].contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [fluid]);
  const width = fluid ? (measured ?? fixedWidth) : fixedWidth;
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
  if (!fluid) return svg;
  return (
    <div ref={box} className="spark-fluid">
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

export interface ChartSeries {
  label: string;
  color: string;
  points: { at: number; value: number }[];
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
}: {
  series: ChartSeries[];
  height?: number;
  format: (value: number) => string;
  empty: ReactNode;
  window?: { from: number; to: number };
  gapMs?: number;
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

  const locale = useNumberLocale();
  const all = series.flatMap((item) => item.points);
  const domain = all.length
    ? (() => {
        const times = all.map((point) => point.at);
        const max = Math.max(...all.map((point) => point.value));
        return { t0: span?.from ?? Math.min(...times), t1: span?.to ?? Math.max(...times), max: max <= 0 ? 1 : max * 1.12 };
      })()
    : null;

  if (!domain)
    return (
      <div className="chart" ref={ref}>
        <div className="empty small">{empty}</div>
      </div>
    );
  const left = 52;
  const bottom = 22;
  const innerW = Math.max(10, width - left - 8);
  const innerH = height - bottom - 8;
  const x = (t: number) => left + ((t - domain.t0) / Math.max(1, domain.t1 - domain.t0)) * innerW;
  const y = (v: number) => 8 + innerH - (v / domain.max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => domain.max * ratio);
  const timeTicks = [0, 0.33, 0.66, 1].map((ratio) => domain.t0 + (domain.t1 - domain.t0) * ratio);
  const hoverTime = hover === null ? null : domain.t0 + ((hover - left) / innerW) * (domain.t1 - domain.t0);

  return (
    <div className="chart" ref={ref}>
      <svg
        height={height}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = event.clientX - box.left;
          setHover(px >= left && px <= left + innerW ? px : null);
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
          {timeTicks.map((tick, index) => (
            <text key={index} x={x(tick)} y={height - 4} textAnchor="middle">
              {timeLabel(tick, domain.t1 - domain.t0, locale)}
            </text>
          ))}
        </g>
        {series.map((item) => (
          <g key={item.label}>
            {runs(item.points, gapMs).map((run) => {
              if (run.length === 1) return <circle key={run[0].at} cx={x(run[0].at)} cy={y(run[0].value)} r="2.2" fill={item.color} />;
              const d = run.map((point, index) => `${index ? 'L' : 'M'}${x(point.at).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ');
              const area = `${d} L${x(run[run.length - 1].at)} ${y(0)} L${x(run[0].at)} ${y(0)} Z`;
              return (
                <g key={run[0].at}>
                  <path className="series-area" d={area} fill={item.color} />
                  <path className="series" d={d} stroke={item.color} />
                </g>
              );
            })}
          </g>
        ))}
        {hover !== null ? <line className="hover-line" x1={hover} x2={hover} y1={8} y2={8 + innerH} /> : null}
      </svg>
      {hover !== null && hoverTime !== null ? (
        <div className="tooltip" style={{ left: hover, top: 30 }}>
          <div className="faint">{new Date(hoverTime).toLocaleString(locale)}</div>
          {series.map((item) => {
            const nearest = item.points.reduce<{ at: number; value: number } | null>(
              (best, point) => (!best || Math.abs(point.at - hoverTime) < Math.abs(best.at - hoverTime) ? point : best),
              null,
            );
            return nearest ? (
              <div key={item.label} className="row" style={{ gap: 6 }}>
                <i style={{ width: 8, height: 8, borderRadius: 4, background: item.color, display: 'inline-block' }} />
                {item.label}: <b className="num">{format(nearest.value)}</b>
              </div>
            ) : null;
          })}
        </div>
      ) : null}
      <div className="legend" style={{ marginTop: 6 }}>
        {series.map((item) => (
          <span key={item.label}>
            <i style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}
