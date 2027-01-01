import type { ColumnUnit, ExplorerColumn, ExplorerResult } from '@/core/explorer/catalog';
import { formatBytes, formatCompact, formatDuration, formatNumber, formatPercent } from '@/core/format/units';
import { DAY_MS } from '@/core/time/zone';

export const QUERY_VIEWS = ['table', 'number', 'cards', 'gauge', 'line', 'area', 'bar', 'ranking', 'pie', 'funnel', 'heatmap'] as const;
export type QueryView = (typeof QUERY_VIEWS)[number];

export const QUERY_AGGREGATES = ['first', 'last', 'sum', 'avg', 'min', 'max', 'count'] as const;
export type QueryAggregate = (typeof QUERY_AGGREGATES)[number];

export const QUERY_UNITS = ['auto', 'number', 'bytes', 'ms', 'seconds', 'percent'] as const;
export type QueryUnit = (typeof QUERY_UNITS)[number];

export const QUERY_REFRESH = ['off', '1m', '5m', '15m', '1h'] as const;
export type QueryRefresh = (typeof QUERY_REFRESH)[number];
export const REFRESH_SECONDS: Record<QueryRefresh, number> = { off: 0, '1m': 60, '5m': 300, '15m': 900, '1h': 3_600 };

export const MAX_QUERY_SERIES = 6;
export const MAX_QUERY_COLUMNS = 200;
export const MAX_SPLIT_SERIES = 8;
export const MAX_CATEGORIES = 50;
export const MAX_SLICES = 8;
export const MAX_CARDS = 12;
export const MAX_STEPS = 12;
export const HEAT_COLUMNS = 60;
export const HEAT_ROWS = 30;
export const RANK_ROWS = { min: 3, max: 50, default: 10 } as const;
export const OTHER = '\u0000other';
export const EMPTY_LABEL = '—';

export interface QueryTable {
  columns: ExplorerColumn[];
  rows: Record<string, unknown>[];
  truncated: boolean;
}

export interface QueryWindow {
  from: number;
  to: number;
}

export interface QueryMapping {
  x: string | null;
  y: string[];
  split: string | null;
}

export function queryWindow(seconds: number, now: number): QueryWindow {
  const to = Math.floor(now / 60_000) * 60;
  return { from: to - seconds, to };
}

export function usesWindow(params: Record<string, string>): boolean {
  return Object.values(params).some((value) => /\{\{\s*(?:from|to)\s*\}\}/.test(value));
}

export function fillWindow(params: Record<string, string>, window: QueryWindow): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, value.replace(/\{\{\s*(from|to)\s*\}\}/g, (_match, name: 'from' | 'to') => String(window[name]))]));
}

export function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*$/.test(value)) return Number(value);
  return null;
}

const DATE_TEXT = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/;

export function timeOf(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    if (value >= 1e11) return value;
    return value >= 1e8 ? value * 1000 : null;
  }
  if (typeof value !== 'string') return null;
  const match = DATE_TEXT.exec(value.trim());
  if (!match) return null;
  const [, day, clock, zone] = match;
  const offset = !zone || zone === 'Z' ? 'Z' : zone.length === 3 ? `${zone}:00` : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const at = Date.parse(`${day}T${clock ?? '00:00'}${offset}`);
  return Number.isFinite(at) ? at : null;
}

const WHOLE_DAY = /^(\d{4}-\d{2}-\d{2})(?:[ T]00:00(?::00(?:\.0+)?)?)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)?$/;
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight UTC of the calendar day a value names without a time of day, or null. */
export function wholeDay(value: unknown): number | null {
  if (typeof value === 'string') {
    const day = WHOLE_DAY.exec(value.trim())?.[1];
    return day ? timeOf(day) : null;
  }
  const at = timeOf(value);
  return at !== null && at % DAY_MS === 0 ? at : null;
}

export interface LabelTime {
  at: number;
  day: boolean;
}

/** Reads labels that stand together: midnight means a whole day only when none of them names another hour. */
export function labelTimes(labels: readonly string[]): { times: ReadonlyMap<string, LabelTime>; years: boolean } {
  const dated = labels.flatMap((label) => {
    const at = timeOf(label);
    return at === null ? [] : [{ label, at, day: wholeDay(label) }];
  });
  const days = dated.every((item) => item.day !== null);
  return {
    times: new Map(dated.map(({ label, at, day }) => [label, day !== null && (days || DAY_ONLY.test(label.trim())) ? { at: day, day: true } : { at, day: false }])),
    years: new Set(dated.map((item) => new Date(item.at).getUTCFullYear())).size > 1,
  };
}

export function labelOf(value: unknown): string {
  if (value === null || value === undefined || value === '') return EMPTY_LABEL;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function flatten(value: unknown, prefix: string, out: Record<string, unknown>, depth: number): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && depth < 4) {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) flatten(item, prefix ? `${prefix}.${key}` : key, out, depth + 1);
    return;
  }
  out[prefix || 'value'] = value;
}

function present(values: unknown[]): unknown[] {
  return values.filter((value) => value !== null && value !== undefined && value !== '');
}

function columnsFrom(rows: Record<string, unknown>[]): ExplorerColumn[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key) || keys.length >= MAX_QUERY_COLUMNS) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  return keys.map((key) => {
    const values = present(rows.map((row) => row[key]));
    let unit: ColumnUnit | undefined;
    if (values.length && values.every((value) => typeof value === 'number')) unit = 'number';
    else if (values.length && values.every((value) => typeof value === 'boolean')) unit = 'bool';
    else if (values.length && values.every((value) => typeof value === 'string' && DATE_TEXT.test(value.trim()))) unit = 'time';
    return unit ? { key, unit } : { key };
  });
}

export function tableOf(result: ExplorerResult): QueryTable {
  switch (result.type) {
    case 'table':
      return { columns: result.columns.slice(0, MAX_QUERY_COLUMNS), rows: result.rows, truncated: Boolean(result.truncated) };
    case 'json': {
      const items = Array.isArray(result.value) ? result.value : [result.value];
      const rows = items.map((item) => {
        const out: Record<string, unknown> = {};
        flatten(item, '', out, 0);
        return out;
      });
      return { columns: columnsFrom(rows), rows, truncated: false };
    }
    case 'text':
      return { columns: [{ key: 'line', unit: 'code' }], rows: result.text.split('\n').map((line) => ({ line })), truncated: false };
    case 'messages':
      return {
        columns: [{ key: 'seq', unit: 'number' }, { key: 'subject', unit: 'code' }, { key: 'time', unit: 'time' }, { key: 'size', unit: 'bytes' }, { key: 'preview', unit: 'code' }],
        rows: result.messages.map(({ seq, subject, time, size, preview }) => ({ seq, subject, time, size, preview })),
        truncated: result.olderSeq !== null,
      };
    case 'message': {
      const { seq, subject, time, size } = result.message;
      return {
        columns: [{ key: 'seq', unit: 'number' }, { key: 'subject', unit: 'code' }, { key: 'time', unit: 'time' }, { key: 'size', unit: 'bytes' }, { key: 'body', unit: 'code' }],
        rows: [{ seq, subject, time, size, body: result.body.text }],
        truncated: result.body.truncated,
      };
    }
  }
}

const NUMERIC_UNITS = new Set<ColumnUnit>(['number', 'bytes', 'ms', 'us', 'seconds', 'percent']);
const MOSTLY_NUMERIC = 0.8;

export function isNumericColumn(table: QueryTable, column: ExplorerColumn): boolean {
  if (column.unit === 'time' || column.unit === 'bool') return false;
  if (column.unit && NUMERIC_UNITS.has(column.unit)) return true;
  const values = present(table.rows.map((row) => row[column.key]));
  if (!values.length) return false;
  const numbers = values.filter((value) => numberOf(value) !== null).length;
  return numbers > 0 && numbers / values.length >= MOSTLY_NUMERIC;
}

export function isTimeColumn(table: QueryTable, column: ExplorerColumn): boolean {
  if (column.unit === 'time') return true;
  const values = present(table.rows.map((row) => row[column.key]));
  return values.length > 0 && values.every((value) => (typeof value === 'string' || value instanceof Date) && timeOf(value) !== null);
}

/** Whether a column holds days instead of moments, which are then shown without a clock and without a time zone. */
export function isDayColumn(table: QueryTable, key: string): boolean {
  const values = present(table.rows.map((row) => row[key]));
  return values.length > 0 && values.every((value) => wholeDay(value) !== null);
}

export function dayKeys(table: QueryTable): string[] {
  return timeKeys(table).filter((key) => isDayColumn(table, key));
}

export function numericKeys(table: QueryTable): string[] {
  return table.columns.filter((column) => isNumericColumn(table, column)).map((column) => column.key);
}

export function timeKeys(table: QueryTable): string[] {
  return table.columns.filter((column) => isTimeColumn(table, column)).map((column) => column.key);
}

const TIME_VIEWS = new Set<QueryView>(['line', 'area']);
const SINGLE_VALUE_VIEWS = new Set<QueryView>(['pie', 'ranking', 'funnel']);

export function resolveMapping(table: QueryTable, view: QueryView, chosen: QueryMapping): QueryMapping {
  const keys = new Set(table.columns.map((column) => column.key));
  const numeric = numericKeys(table);
  const pickedX = chosen.x && keys.has(chosen.x) ? chosen.x : null;
  const pickedY = chosen.y.filter((key) => keys.has(key));
  if (view === 'table') return { x: null, y: pickedY, split: null };
  if (view === 'number' || view === 'gauge') return { x: null, y: (pickedY.length ? pickedY : numeric).slice(0, 1), split: null };
  if (view === 'cards') return { x: pickedX, y: (pickedY.length ? pickedY : numeric).filter((key) => key !== pickedX).slice(0, pickedX ? 1 : MAX_CARDS), split: null };
  const pickedSplit = chosen.split && keys.has(chosen.split) ? chosen.split : null;
  if (view === 'heatmap') {
    const split = pickedSplit === pickedX ? null : pickedSplit;
    const free = (key: string) => key !== pickedX && key !== split;
    const value = pickedY.find(free) ?? [...numeric].reverse().find(free) ?? null;
    const rest = table.columns.map((column) => column.key).filter((key) => free(key) && key !== value);
    const across = pickedX ?? rest.shift() ?? null;
    return { x: across, y: value ? [value] : [], split: split ?? rest[0] ?? null };
  }
  const single = SINGLE_VALUE_VIEWS.has(view);
  const x = pickedX ?? (TIME_VIEWS.has(view) ? (timeKeys(table)[0] ?? null) : (table.columns.find((column) => !numeric.includes(column.key))?.key ?? table.columns[0]?.key ?? null));
  const split = single || pickedSplit === x ? null : pickedSplit;
  const y = (pickedY.length ? pickedY : numeric).filter((key) => key !== x && key !== split);
  return { x, y: y.slice(0, single || split ? 1 : MAX_QUERY_SERIES), split };
}

export interface LineSeries {
  label: string;
  points: { at: number; value: number }[];
}

function byTime(points: { at: number; value: number }[]): { at: number; value: number }[] {
  return points.sort((a, b) => a.at - b.at);
}

export function lineSeries(table: QueryTable, mapping: QueryMapping): LineSeries[] {
  const { x, y, split } = mapping;
  if (!x || !y.length) return [];
  if (!split) {
    return y.map((key) => ({
      label: key,
      points: byTime(
        table.rows.flatMap((row) => {
          const at = timeOf(row[x]);
          const value = numberOf(row[key]);
          return at === null || value === null ? [] : [{ at, value }];
        }),
      ),
    }));
  }
  const groups = new Map<string, { points: { at: number; value: number }[]; total: number }>();
  for (const row of table.rows) {
    const at = timeOf(row[x]);
    const value = numberOf(row[y[0]]);
    if (at === null || value === null) continue;
    const label = labelOf(row[split]);
    const group = groups.get(label) ?? { points: [], total: 0 };
    group.points.push({ at, value });
    group.total += Math.abs(value);
    groups.set(label, group);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, MAX_SPLIT_SERIES)
    .map(([label, group]) => ({ label, points: byTime(group.points) }));
}

export interface BarCategory {
  label: string;
  values: Record<string, number>;
  total: number;
}

export interface BarData {
  categories: BarCategory[];
  series: string[];
}

export function barData(table: QueryTable, mapping: QueryMapping): BarData {
  const { x, y, split } = mapping;
  if (!x || !y.length) return { categories: [], series: [] };
  const order: BarCategory[] = [];
  const index = new Map<string, BarCategory>();
  const weight = new Map<string, number>();
  for (const row of table.rows) {
    const label = labelOf(row[x]);
    let category = index.get(label);
    if (!category) {
      if (order.length >= MAX_CATEGORIES) continue;
      category = { label, values: {}, total: 0 };
      index.set(label, category);
      order.push(category);
    }
    const pairs: [string, number | null][] = split ? [[labelOf(row[split]), numberOf(row[y[0]])]] : y.map((key) => [key, numberOf(row[key])]);
    for (const [name, value] of pairs) {
      if (value === null) continue;
      category.values[name] = (category.values[name] ?? 0) + value;
      weight.set(name, (weight.get(name) ?? 0) + Math.abs(value));
    }
  }
  let series = split ? [...weight.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name) : y.filter((key) => weight.has(key));
  if (split && series.length > MAX_SPLIT_SERIES) {
    const kept = new Set(series.slice(0, MAX_SPLIT_SERIES - 1));
    for (const category of order) {
      let rest = 0;
      for (const [name, value] of Object.entries(category.values)) {
        if (kept.has(name)) continue;
        rest += value;
        delete category.values[name];
      }
      if (rest) category.values[OTHER] = rest;
    }
    series = [...kept, OTHER];
  }
  for (const category of order) category.total = Object.values(category.values).reduce((sum, value) => sum + value, 0);
  return { categories: order, series };
}

export interface PieSlice {
  label: string;
  value: number;
}

export function pieData(table: QueryTable, mapping: QueryMapping): PieSlice[] {
  const { x, y } = mapping;
  if (!x || !y.length) return [];
  const totals = new Map<string, number>();
  for (const row of table.rows) {
    const value = numberOf(row[y[0]]);
    if (value === null || value <= 0) continue;
    const label = labelOf(row[x]);
    totals.set(label, (totals.get(label) ?? 0) + value);
  }
  const slices = [...totals.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  if (slices.length <= MAX_SLICES) return slices;
  const rest = slices.slice(MAX_SLICES - 1).reduce((sum, slice) => sum + slice.value, 0);
  return [...slices.slice(0, MAX_SLICES - 1), { label: OTHER, value: rest }];
}

function summed(table: QueryTable, mapping: QueryMapping): { label: string; value: number }[] {
  const { x, y } = mapping;
  if (!x || !y.length) return [];
  const totals = new Map<string, number>();
  for (const row of table.rows) {
    const value = numberOf(row[y[0]]);
    if (value === null) continue;
    const label = labelOf(row[x]);
    totals.set(label, (totals.get(label) ?? 0) + value);
  }
  return [...totals.entries()].map(([label, value]) => ({ label, value }));
}

export interface Ranking {
  rows: { label: string; value: number }[];
  more: number;
}

export function rankData(table: QueryTable, mapping: QueryMapping, top: number, order: 'desc' | 'asc' = 'desc'): Ranking {
  const all = summed(table, mapping).sort((a, b) => (order === 'desc' ? b.value - a.value : a.value - b.value));
  return { rows: all.slice(0, top), more: Math.max(0, all.length - top) };
}

export interface FunnelStep {
  label: string;
  value: number;
  ofFirst: number | null;
  ofPrevious: number | null;
}

export function funnelData(table: QueryTable, mapping: QueryMapping): FunnelStep[] {
  const steps = summed(table, mapping).slice(0, MAX_STEPS);
  return steps.map(({ label, value }, index) => {
    const share = (base: number) => (index > 0 && base > 0 ? value / base : null);
    return { label, value, ofFirst: share(steps[0].value), ofPrevious: index > 0 ? share(steps[index - 1].value) : null };
  });
}

export interface ValueCard {
  label: string;
  column: boolean;
  value: number | null;
  key: string;
}

/** One card per value column, or one per name when a column names the cards. */
export function cardData(table: QueryTable, mapping: QueryMapping, how: QueryAggregate): { cards: ValueCard[]; more: number } {
  const { x, y } = mapping;
  if (!x) return { cards: y.slice(0, MAX_CARDS).map((key) => ({ label: key, column: true, value: aggregateOf(table, key, how === 'count' ? 'last' : how), key })), more: Math.max(0, y.length - MAX_CARDS) };
  if (!y.length) return { cards: [], more: 0 };
  const rows = summed(table, mapping);
  return { cards: rows.slice(0, MAX_CARDS).map(({ label, value }) => ({ label, column: false, value, key: y[0] })), more: Math.max(0, rows.length - MAX_CARDS) };
}

export interface HeatAxis {
  label: string;
  at: number | null;
}

export interface HeatData {
  columns: HeatAxis[];
  rows: HeatAxis[];
  cells: (number | null)[][];
  hidden: { columns: number; rows: number };
}

function axisOf(table: QueryTable, key: string, limit: number): { entries: HeatAxis[]; hidden: number; indexOf: (value: unknown) => number } {
  const found = new Map<string, { label: string; value: unknown }>();
  for (const row of table.rows) {
    const label = labelOf(row[key]);
    if (!found.has(label)) found.set(label, { label, value: row[key] });
  }
  const column = table.columns.find((item) => item.key === key);
  const timed = column !== undefined && isTimeColumn(table, column);
  const values = [...found.values()].map(({ label, value }) => ({ label, at: timed ? timeOf(value) : null, number: numberOf(value) }));
  const known = values.filter((item) => item.label !== EMPTY_LABEL);
  if (timed) values.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  else if (known.length && known.every((item) => item.number !== null)) values.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
  const kept = timed ? values.slice(-limit) : values.slice(0, limit);
  const index = new Map(kept.map((item, position) => [item.label, position]));
  return { entries: kept.map(({ label, at }) => ({ label, at })), hidden: values.length - kept.length, indexOf: (value) => index.get(labelOf(value)) ?? -1 };
}

export function heatData(table: QueryTable, mapping: QueryMapping): HeatData {
  const { x, y, split } = mapping;
  const empty = { columns: [], rows: [], cells: [], hidden: { columns: 0, rows: 0 } };
  if (!x || !split || !y.length) return empty;
  const usable = { ...table, rows: table.rows.filter((row) => numberOf(row[y[0]]) !== null) };
  if (!usable.rows.length) return empty;
  const across = axisOf(usable, x, HEAT_COLUMNS);
  const down = axisOf(usable, split, HEAT_ROWS);
  const cells: (number | null)[][] = down.entries.map(() => across.entries.map(() => null));
  for (const row of usable.rows) {
    const column = across.indexOf(row[x]);
    const line = down.indexOf(row[split]);
    if (column < 0 || line < 0) continue;
    cells[line][column] = (cells[line][column] ?? 0) + (numberOf(row[y[0]]) ?? 0);
  }
  return { columns: across.entries, rows: down.entries, cells, hidden: { columns: across.hidden, rows: down.hidden } };
}

export function aggregateOf(table: QueryTable, key: string | undefined, how: QueryAggregate): number | null {
  if (how === 'count') return table.rows.length;
  if (!key) return null;
  const values = table.rows.map((row) => numberOf(row[key]));
  if (how === 'first') return values.find((value) => value !== null) ?? null;
  if (how === 'last') {
    for (let index = values.length - 1; index >= 0; index -= 1) if (values[index] !== null) return values[index];
    return null;
  }
  const usable = values.filter((value): value is number => value !== null);
  if (!usable.length) return null;
  const sum = usable.reduce((total, value) => total + value, 0);
  if (how === 'sum') return sum;
  if (how === 'avg') return sum / usable.length;
  return usable.reduce((best, value) => (how === 'min' ? Math.min(best, value) : Math.max(best, value)), usable[0]);
}

export function formatQueryValue(value: number | null, unit: ColumnUnit | undefined, locale: string, compact = false): string {
  if (value === null || !Number.isFinite(value)) return '—';
  switch (unit) {
    case 'bytes':
      return formatBytes(value, locale);
    case 'ms':
      return `${formatNumber(value, locale, Math.abs(value) < 10 ? 2 : 0)} ms`;
    case 'us':
      return Math.abs(value) >= 1000 ? `${formatNumber(value / 1000, locale, 1)} ms` : `${formatNumber(value, locale, 0)} µs`;
    case 'seconds':
      return formatDuration(value, locale);
    case 'percent':
      return formatPercent(value / 100, locale, 1);
    default:
      return compact ? formatCompact(value, locale) : formatNumber(value, locale, Number.isInteger(value) ? 0 : 2);
  }
}

export function unitOf(table: QueryTable, key: string | undefined, chosen: QueryUnit): ColumnUnit | undefined {
  if (chosen !== 'auto') return chosen;
  return table.columns.find((column) => column.key === key)?.unit;
}

export interface ColumnSetting {
  key: string;
  label: string;
  hidden: boolean;
}

export interface ArrangedColumn extends ExplorerColumn {
  label: string;
  hidden: boolean;
}

export function columnLabel(key: string, settings: readonly ColumnSetting[]): string {
  return settings.find((item) => item.key === key)?.label.trim() || key;
}

export function arrangeColumns(table: QueryTable, settings: readonly ColumnSetting[]): ArrangedColumn[] {
  const byKey = new Map(table.columns.map((column) => [column.key, column]));
  const seen = new Set<string>();
  const out: ArrangedColumn[] = [];
  for (const setting of settings) {
    const column = byKey.get(setting.key);
    if (!column || seen.has(setting.key)) continue;
    seen.add(setting.key);
    out.push({ ...column, label: setting.label.trim() || column.key, hidden: setting.hidden });
  }
  for (const column of table.columns) if (!seen.has(column.key)) out.push({ ...column, label: column.key, hidden: false });
  return out;
}

export function visibleColumns(table: QueryTable, settings: readonly ColumnSetting[], legacy: readonly string[] = []): ArrangedColumn[] {
  const arranged = arrangeColumns(table, settings);
  if (!settings.length && legacy.length) return arranged.filter((column) => legacy.includes(column.key));
  return arranged.filter((column) => !column.hidden);
}

export function columnSettingsFor(table: QueryTable, settings: readonly ColumnSetting[], legacy: readonly string[] = []): ColumnSetting[] {
  const fromLegacy = !settings.length && legacy.length > 0;
  return arrangeColumns(table, settings).map((column) => ({
    key: column.key,
    label: settings.find((item) => item.key === column.key)?.label.trim() ?? '',
    hidden: fromLegacy ? !legacy.includes(column.key) : column.hidden,
  }));
}

export function moveColumn(settings: readonly ColumnSetting[], key: string, to: number): ColumnSetting[] {
  const from = settings.findIndex((item) => item.key === key);
  if (from < 0) return [...settings];
  const target = Math.max(0, Math.min(settings.length - 1, to));
  const out = [...settings];
  const [item] = out.splice(from, 1);
  out.splice(target, 0, item);
  return out;
}

export function prettyValue(value: unknown): { text: string; json: boolean } {
  if (value === null || value === undefined) return { text: '', json: false };
  if (typeof value === 'object' && !(value instanceof Date)) return { text: JSON.stringify(value, null, 2), json: true };
  const text = value instanceof Date ? value.toISOString() : String(value);
  const trimmed = text.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true };
    } catch {
      return { text, json: false };
    }
  }
  return { text, json: false };
}

export function fitMapping<T extends { x: string | null; y: string[]; split: string | null; columns: ColumnSetting[] }>(widget: T, table: QueryTable): T {
  const keys = new Set(table.columns.map((column) => column.key));
  return {
    ...widget,
    x: widget.x && keys.has(widget.x) ? widget.x : null,
    y: widget.y.filter((key) => keys.has(key)),
    split: widget.split && keys.has(widget.split) ? widget.split : null,
    columns: widget.columns.filter((column) => keys.has(column.key)),
  };
}
