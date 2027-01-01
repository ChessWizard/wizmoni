'use client';

import type { ReactNode } from 'react';
import { useRef, useState } from 'react';
import type { GaugeZone, StateMark, StateRun, Tone } from '@/core/dashboards/shapes';
import { barSpan } from '@/core/dashboards/shapes';
import { cn } from '@/shared/lib/cn';
import { useBox } from '@/shared/lib/use-box';
import type { PlacedLabel } from './charts';

const GLYPH = 6.1;

const START = 150;
const SWEEP = 240;

function point(radius: number, share: number): string {
  const angle = ((START + SWEEP * share) * Math.PI) / 180;
  return `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(98 + radius * Math.sin(angle)).toFixed(2)}`;
}

function sweep(radius: number, from: number, to: number): string {
  return `M${point(radius, from)} A${radius} ${radius} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${point(radius, to)}`;
}

const TONE_COLOR: Record<Tone, string> = { ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)' };

/** A dial from the low to the high end of a scale; the thin outer ring shows where the thresholds are. */
export function Dial({ share, zones, value, low, high, tone, caption }: { share: number | null; zones: readonly GaugeZone[]; value: string; low: string; high: string; tone: Tone | null; caption: string }) {
  const size = value.length <= 5 ? 34 : value.length <= 7 ? 28 : value.length <= 10 ? 22 : 17;
  return (
    <div className="dial-box">
      <svg className="dial" viewBox="0 0 200 160" role="img" aria-label={`${caption}: ${value} (${low} – ${high})`}>
        {zones.map((zone) => (
          <path key={`${zone.tone}-${zone.from}`} className="dial-zone" d={sweep(92, zone.from + (zone.from > 0 ? 0.006 : 0), zone.to - (zone.to < 1 ? 0.006 : 0))} stroke={TONE_COLOR[zone.tone]} />
        ))}
        <path className="dial-track" d={sweep(78, 0, 1)} />
        {share !== null && share > 0.004 ? <path className="dial-value" d={sweep(78, 0, 1)} pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - share} stroke={tone ? TONE_COLOR[tone] : 'var(--chart-1)'} /> : null}
        <text className="dial-number" x="100" y={104 + size * 0.2} textAnchor="middle" fontSize={size}>
          {value}
        </text>
        <text className="dial-end" x="32.5" y="155" textAnchor="middle">
          {low}
        </text>
        <text className="dial-end" x="167.5" y="155" textAnchor="middle">
          {high}
        </text>
      </svg>
      <div className="xs faint trunc" title={caption}>
        {caption}
      </div>
    </div>
  );
}

export interface RankBar {
  key: string;
  label: string;
  value: number;
  text: string;
}

/** Values as bars of one colour under each other, all from the same zero. */
/** Room for the longest name, so that short names leave more of the row to the drawing. */
function roomFor(names: readonly string[]): Record<string, string> {
  return { '--names': `${Math.max(4, ...names.map((name) => name.length))}ch` };
}

export function RankBars({ rows, link }: { rows: readonly RankBar[]; link?: (key: string, children: ReactNode) => ReactNode }) {
  const values = rows.map((row) => row.value);
  const room = Math.max(3, ...rows.map((row) => row.text.length));
  return (
    <div className="rank-list">
      <ul style={{ ['--rank-room' as string]: `${room}ch`, ...roomFor(rows.map((row) => row.label)) }}>
        {rows.map((row) => {
          const { from, width } = barSpan(row.value, values);
          const line = (
            <>
              <span className="rank-label trunc" title={row.label}>
                {row.label}
              </span>
              <span className="rank-track">
                <i style={{ left: `${from * 100}%`, width: `${width * 100}%` }} />
              </span>
              <span className="rank-value num">{row.text}</span>
            </>
          );
          return <li key={row.key}>{link ? link(row.key, line) : <div className="rank-row">{line}</div>}</li>;
        })}
      </ul>
    </div>
  );
}

export interface HeatLabel {
  text: string;
  full: string;
}

const HEAT_LOW = 12;

function heatColor(share: number): string {
  return `color-mix(in oklab, var(--chart-1) ${Math.round(HEAT_LOW + (100 - HEAT_LOW) * share)}%, var(--bg-2))`;
}

function spacedLabels(labels: readonly HeatLabel[], step: number, size: (text: string) => number): number {
  const widest = Math.max(1, ...labels.map((label) => size(label.text)));
  return Math.max(1, Math.ceil((widest + 6) / Math.max(0.1, step)));
}

/** A grid of values in one colour, from pale for the lowest to full for the highest; a field without a value stays empty. */
export function HeatGrid({ columns, rows, cells, format, label }: { columns: readonly HeatLabel[]; rows: readonly HeatLabel[]; cells: readonly (readonly (number | null)[])[]; format: (value: number) => string; label: string }) {
  const [ref, box] = useBox();
  const [hover, setHover] = useState<{ column: number; row: number } | null>(null);
  const values = cells.flatMap((line) => line.filter((value): value is number => value !== null));
  const low = values.reduce((least, value) => Math.min(least, value), Infinity);
  const high = values.reduce((most, value) => Math.max(most, value), -Infinity);
  const share = (value: number) => (high > low ? (value - low) / (high - low) : 0.6);
  const left = Math.min(110, Math.ceil(Math.max(...rows.map((row) => row.text.length)) * GLYPH) + 8);
  const width = Math.max(0, box.width - left);
  const height = Math.max(0, box.height - 18);
  const stepX = width / Math.max(1, columns.length);
  const stepY = height / Math.max(1, rows.length);
  const gapX = stepX > 9 ? 2 : stepX > 4 ? 1 : 0.4;
  const gapY = stepY > 9 ? 2 : stepY > 4 ? 1 : 0.4;
  const everyColumn = spacedLabels(columns, stepX, (text) => text.length * GLYPH);
  const everyRow = Math.max(1, Math.ceil(12 / Math.max(0.1, stepY)));
  const seen = hover ? (cells[hover.row]?.[hover.column] ?? null) : null;
  const cut = Math.floor((left - 8) / GLYPH);
  return (
    <div className="heat">
      <div
        ref={ref}
        className="heat-plot chart"
        onMouseMove={(event) => {
          const area = event.currentTarget.getBoundingClientRect();
          const column = Math.floor((event.clientX - area.left - left) / stepX);
          const row = Math.floor((event.clientY - area.top) / stepY);
          setHover(column >= 0 && column < columns.length && row >= 0 && row < rows.length ? { column, row } : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {width > 20 && height > 20 ? (
          <svg width={box.width} height={box.height} role="img" aria-label={label}>
            <g className="axis">
              {rows.map((row, index) =>
                index % everyRow === 0 ? (
                  <text key={index} x={left - 6} y={stepY * index + stepY / 2 + 3.4} textAnchor="end">
                    {row.text.length > cut ? `${row.text.slice(0, Math.max(1, cut - 1))}…` : row.text}
                  </text>
                ) : null,
              )}
              {columns.map((column, index) =>
                index % everyColumn === 0 && left + stepX * (index + 0.5) + (column.text.length * GLYPH) / 2 <= box.width + 2 ? (
                  <text key={index} x={Math.max((column.text.length * GLYPH) / 2, left + stepX * (index + 0.5))} y={box.height - 3} textAnchor="middle">
                    {column.text}
                  </text>
                ) : null,
              )}
            </g>
            {cells.map((line, row) =>
              line.map((value, column) => (
                <rect
                  key={`${row}-${column}`}
                  className={cn('heat-cell', value === null && 'is-empty')}
                  x={left + stepX * column + gapX / 2}
                  y={stepY * row + gapY / 2}
                  width={Math.max(0.5, stepX - gapX)}
                  height={Math.max(0.5, stepY - gapY)}
                  rx={Math.min(3, stepX / 5, stepY / 5)}
                  fill={value === null ? undefined : heatColor(share(value))}
                />
              )),
            )}
            {hover ? <rect className="heat-focus" x={left + stepX * hover.column} y={stepY * hover.row} width={stepX} height={stepY} rx={Math.min(4, stepX / 4, stepY / 4)} /> : null}
          </svg>
        ) : null}
        {hover ? (
          <div
            className="tooltip is-side"
            style={{
              ...(hover.column > columns.length / 2 ? { right: Math.max(0, box.width - left - stepX * hover.column + 6) } : { left: left + stepX * (hover.column + 1) + 6 }),
              ...(hover.row > rows.length / 2 ? { bottom: Math.max(0, box.height - stepY * (hover.row + 1)) } : { top: stepY * hover.row }),
            }}
          >
            <div className="faint">
              {rows[hover.row].full} · {columns[hover.column].full}
            </div>
            <b className="num">{seen === null ? '—' : format(seen)}</b>
          </div>
        ) : null}
      </div>
      {values.length ? (
        <div className="heat-scale xs faint" aria-hidden="true">
          <span className="num">{format(low)}</span>
          <i style={{ background: `linear-gradient(90deg, ${heatColor(0)}, ${heatColor(0.5)}, ${heatColor(1)})` }} />
          <span className="num">{format(high)}</span>
        </div>
      ) : null}
    </div>
  );
}

export interface StripRow {
  key: string;
  label: string;
  runs: readonly StateRun[];
  up: string;
}

/** One line of states per row over the same stretch of time. */
export function StateStrips({
  rows,
  from,
  to,
  ticks,
  words,
  order,
  span,
  link,
}: {
  rows: readonly StripRow[];
  from: number;
  to: number;
  ticks: (width: number) => PlacedLabel[];
  words: Record<StateMark, string>;
  order: readonly StateMark[];
  span: (from: number, to: number) => string;
  link: (key: string, children: ReactNode) => ReactNode;
}) {
  const [ref, box] = useBox();
  const frame = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ row: StripRow; run: StateRun; x: number; y: number; right: boolean; low: boolean } | null>(null);
  const share = (at: number) => ((at - from) / Math.max(1, to - from)) * 100;
  const present = order.filter((mark) => rows.some((row) => row.runs.some((run) => run.mark === mark)));
  const look = (event: React.MouseEvent<HTMLElement>, row: StripRow) => {
    const strip = event.currentTarget.getBoundingClientRect();
    const outer = frame.current?.getBoundingClientRect();
    if (!outer) return;
    const at = from + ((event.clientX - strip.left) / Math.max(1, strip.width)) * (to - from);
    const run = row.runs.find((item) => at >= item.from && at < item.to);
    if (!run) return setHover(null);
    const x = event.clientX - outer.left;
    const y = strip.top - outer.top;
    setHover({ row, run, x, y, right: x > outer.width / 2, low: y < outer.height / 2 });
  };
  return (
    <div ref={frame} className="strips" style={roomFor(rows.map((row) => row.label))}>
      <div className="strip-list">
        {rows.map((row) => (
          <div key={row.key} className="strip-row">
            {link(row.key, row.label)}
            <div className="strip-line" role="img" aria-label={`${row.label}: ${row.up}`} onMouseMove={(event) => look(event, row)} onMouseLeave={() => setHover(null)}>
              {row.runs.map((run) => (
                <i key={run.from} className={`is-${run.mark}`} style={{ left: `${share(run.from)}%`, width: `max(1px, calc(${share(run.to) - share(run.from)}% - 1px))` }} />
              ))}
            </div>
            <span className="strip-up num xs">{row.up}</span>
          </div>
        ))}
      </div>
      <div className="strip-row strip-axis" aria-hidden="true">
        <span />
        <div ref={ref}>
          {ticks(box.width).map((tick) => (
            <span key={tick.at} className={tick.anchor === 'end' ? 'is-end' : undefined} style={{ left: `${share(tick.at)}%` }}>
              {tick.text}
            </span>
          ))}
        </div>
        <span />
      </div>
      <div className="strip-legend xs">
        {present.map((mark) => (
          <span key={mark}>
            <i className={`is-${mark}`} />
            {words[mark]}
          </span>
        ))}
      </div>
      {hover ? (
        <div className={cn('strip-tip', hover.low && 'is-low')} style={{ top: hover.y, ...(hover.right ? { right: `calc(100% - ${hover.x}px + 12px)` } : { left: hover.x + 12 }) }}>
          <b>{hover.row.label}</b>
          <span className="row" style={{ gap: 6 }}>
            <i className={`is-${hover.run.mark}`} />
            {words[hover.run.mark]}
          </span>
          <span className="faint">{span(hover.run.from, hover.run.to)}</span>
        </div>
      ) : null}
    </div>
  );
}

export interface FunnelLine {
  label: string;
  value: number;
  text: string;
  ofFirst: string | null;
  ofPrevious: string | null;
}

/** Steps under each other, each as wide as its value; between two steps stands how much of the one before went on. */
export function FunnelRows({ steps, hint }: { steps: readonly FunnelLine[]; hint: (share: string) => string }) {
  const widest = Math.max(1e-9, ...steps.map((step) => step.value));
  const share = (value: number) => (Math.max(0, value) / widest) * 100;
  const room = Math.max(3, ...steps.map((step) => step.text.length));
  return (
    <ol className="funnel" style={{ ['--funnel-room' as string]: `${room}ch`, ...roomFor(steps.map((step) => step.label)) }}>
      {steps.map((step, index) => {
        const width = share(step.value);
        const before = index ? share(steps[index - 1].value) : width;
        return (
          <li key={index}>
            {step.ofPrevious === null ? null : (
              <div className="funnel-step is-between" title={hint(step.ofPrevious)}>
                <span />
                <div className="funnel-track">
                  <i style={{ clipPath: `polygon(${50 - before / 2}% 0, ${50 + before / 2}% 0, ${50 + width / 2}% 100%, ${50 - width / 2}% 100%)` }} />
                  <em className="num">{step.ofPrevious}</em>
                </div>
                <span />
              </div>
            )}
            <div className="funnel-step">
              <span className="funnel-label" title={step.label}>
                {step.label}
              </span>
              <div className="funnel-track">
                <b style={{ width: `${Math.max(0.6, width)}%` }} />
              </div>
              <span className="funnel-value">
                <b className="num">{step.text}</b>
                {step.ofFirst === null ? null : <span className="num faint">{step.ofFirst}</span>}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export interface CardValue {
  key: string;
  label: string;
  text: string;
  tone: Tone | null;
}

export function ValueCards({ cards }: { cards: readonly CardValue[] }) {
  const longest = Math.max(4, ...cards.map((card) => card.text.length));
  return (
    <div className="vcard-frame">
      <ul className="vcard-list" style={{ ['--digits' as string]: longest }}>
        {cards.map((card) => (
          <li key={card.key} className={cn('vcard', card.tone && `tone-${card.tone}`)}>
            <span className="xs faint trunc" title={card.label}>
              {card.label}
            </span>
            <b className="num">{card.text}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
