import { z } from 'zod';
import type { ExplorerColumn } from '@/core/explorer/catalog';
import { fold } from '@/core/search/rank';
import { zonedDayKey } from '@/core/time/zone';
import type { QueryTable } from './query';
import { EMPTY_LABEL, dayKeys, formatQueryValue, isDayColumn, isNumericColumn, isTimeColumn, labelOf, numberOf, timeOf, wholeDay } from './query';

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export const MAX_TABLE_FILTERS = 8;
export const MAX_FILTER_VALUES = 40;
export const PLAIN_TABLE_ROWS = 200;
const CHOICE_LENGTH = 60;
const FEW_NUMBERS = 8;

const columnKey = z.string().max(200);
const bound = z.number().finite().nullable().default(null);

export const tableFilterSchema = z.object({
  key: columnKey,
  values: z.array(z.string().max(400)).max(MAX_FILTER_VALUES).default([]),
  text: z.string().max(200).default(''),
  min: bound,
  max: bound,
});
export type TableFilter = z.infer<typeof tableFilterSchema>;

export const tableOrderSchema = z.object({ key: columnKey, direction: z.enum(SORT_DIRECTIONS).default('asc') });
export type TableOrder = z.infer<typeof tableOrderSchema>;

export const tableToolsSchema = z.object({
  search: z.boolean().default(false),
  sortable: z.boolean().default(false),
  pageSize: z.literal(PAGE_SIZES).nullable().default(null),
  order: tableOrderSchema.nullable().default(null),
  filters: z.array(tableFilterSchema).max(MAX_TABLE_FILTERS).default([]),
});
export type TableTools = z.infer<typeof tableToolsSchema>;
export const NO_TOOLS: TableTools = { search: false, sortable: false, pageSize: null, order: null, filters: [] };

export const FILTER_KINDS = ['choice', 'text', 'number', 'time', 'day', 'bool'] as const;
export type FilterKind = (typeof FILTER_KINDS)[number];

export function emptyFilter(key: string): TableFilter {
  return { key, values: [], text: '', min: null, max: null };
}

export function filterOn(filter: TableFilter): boolean {
  return filter.values.length > 0 || filter.text.trim() !== '' || filter.min !== null || filter.max !== null;
}

export function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 't';
}

function valueKind(table: QueryTable, column: ExplorerColumn): 'bool' | 'time' | 'day' | 'number' | 'text' {
  if (column.unit === 'bool') return 'bool';
  if (isTimeColumn(table, column)) return isDayColumn(table, column.key) ? 'day' : 'time';
  return isNumericColumn(table, column) ? 'number' : 'text';
}

function distinct(table: QueryTable, key: string, most: number): number | null {
  const values = new Set<string>();
  for (const row of table.rows) {
    const label = labelOf(row[key]);
    if (label.length > CHOICE_LENGTH) return null;
    values.add(label);
    if (values.size > most) return null;
  }
  return values.size;
}

/** The control a column is filtered with: its own values when they are few, a span for numbers and times, words for the rest. */
export function filterKind(table: QueryTable, column: ExplorerColumn): FilterKind {
  const kind = valueKind(table, column);
  if (kind === 'bool' || kind === 'time' || kind === 'day') return kind;
  const values = distinct(table, column.key, kind === 'number' ? FEW_NUMBERS : MAX_FILTER_VALUES);
  if (kind === 'number') return values !== null && table.rows.length >= values * 3 ? 'choice' : 'number';
  return values === null || (values > 12 && values > table.rows.length * 0.6) ? 'text' : 'choice';
}

export interface FilterChoice {
  value: string;
  count: number;
}

function choiceOf(value: unknown, kind: FilterKind): string {
  if (kind !== 'bool') return labelOf(value);
  return value === null || value === undefined || value === '' ? EMPTY_LABEL : String(truthy(value));
}

export function filterChoices(rows: readonly Record<string, unknown>[], key: string, kind: FilterKind): FilterChoice[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = choiceOf(row[key], kind);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** The smallest and largest number of a column, shown as an example in its empty fields. */
export function numberRange(rows: readonly Record<string, unknown>[], key: string): { min: number; max: number } | null {
  let range: { min: number; max: number } | null = null;
  for (const row of rows) {
    const value = numberOf(row[key]);
    if (value !== null) range = range ? { min: Math.min(range.min, value), max: Math.max(range.max, value) } : { min: value, max: value };
  }
  return range;
}

export type FilterKinds = ReadonlyMap<string, FilterKind>;

export function filterKinds(table: QueryTable, keys: readonly string[]): Map<string, FilterKind> {
  const wanted = new Set(keys);
  return new Map(table.columns.filter((column) => wanted.has(column.key)).map((column) => [column.key, filterKind(table, column)]));
}

function passes(filter: TableFilter, value: unknown, kind: FilterKind): boolean {
  if (filter.values.length && !filter.values.includes(choiceOf(value, kind))) return false;
  const text = fold(filter.text.trim());
  if (text && !fold(labelOf(value)).includes(text)) return false;
  if (filter.min === null && filter.max === null) return true;
  const number = kind === 'time' ? timeOf(value) : kind === 'day' ? wholeDay(value) : numberOf(value);
  return number !== null && (filter.min === null || number >= filter.min) && (filter.max === null || number <= filter.max);
}

/** Rows every filter lets through; a filter on a column the result no longer has is ignored. */
export function filterRows(rows: readonly Record<string, unknown>[], filters: readonly TableFilter[], kinds: FilterKinds): readonly Record<string, unknown>[] {
  const active = filters.filter((filter) => filterOn(filter) && kinds.has(filter.key));
  return active.length ? rows.filter((row) => active.every((filter) => passes(filter, row[filter.key], kinds.get(filter.key) ?? 'text'))) : rows;
}

export interface FilterWords {
  yes: string;
  no: string;
  empty: string;
  some: (count: number) => string;
  value: (value: number) => string;
}

export function choiceText(value: string, kind: FilterKind, words: Pick<FilterWords, 'yes' | 'no' | 'empty'>): string {
  if (value === EMPTY_LABEL) return words.empty;
  return kind === 'bool' ? (value === 'true' ? words.yes : words.no) : value;
}

/** A filter in one short line, for its chip on the board and for the note of a report. */
export function filterText(filter: TableFilter, kind: FilterKind, words: FilterWords): string {
  const parts: string[] = [];
  if (filter.values.length) parts.push(filter.values.length > 2 ? words.some(filter.values.length) : filter.values.map((value) => choiceText(value, kind, words)).join(', '));
  if (filter.text.trim()) parts.push(`“${filter.text.trim()}”`);
  if (filter.min !== null && filter.max !== null) parts.push(`${words.value(filter.min)} – ${words.value(filter.max)}`);
  else if (filter.min !== null) parts.push(`≥ ${words.value(filter.min)}`);
  else if (filter.max !== null) parts.push(`≤ ${words.value(filter.max)}`);
  return parts.join(' · ');
}

/** What each row can be found by: its values as they are stored and as the table shows them, times in the zone of the reader. */
export function searchTexts(rows: readonly Record<string, unknown>[], columns: readonly ExplorerColumn[], locale: string, timeZone: string): string[] {
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const days = new Set(dayKeys({ columns: [...columns], rows: [...rows], truncated: false }));
  const words = (value: unknown, { key, unit }: ExplorerColumn): string => {
    if (value === null || value === undefined || value === '') return '';
    const day = days.has(key) ? wholeDay(value) : null;
    if (day !== null) return `${date.format(day)} ${zonedDayKey(day, 'UTC')}`;
    const at = unit === 'time' ? timeOf(value) : null;
    if (at !== null) return `${time.format(at)} ${zonedDayKey(at, timeZone)}`;
    const number = unit && unit !== 'time' && unit !== 'bool' && unit !== 'code' ? numberOf(value) : null;
    return number === null ? labelOf(value) : `${labelOf(value)} ${formatQueryValue(number, unit, locale)}`;
  };
  return rows.map((row) => fold(columns.map((column) => words(row[column.key], column)).join('\n')));
}

export function wordsOf(search: string): string[] {
  return fold(search).split(/\s+/).filter(Boolean);
}

export function hasWords(text: string, words: readonly string[]): boolean {
  return words.every((word) => text.includes(word));
}

/** Rows in the order of one column; empty values come last either way, and equal ones keep their order. */
export function sortRows(rows: readonly Record<string, unknown>[], order: TableOrder | null, table: QueryTable, locale?: string): readonly Record<string, unknown>[] {
  const column = order ? table.columns.find((item) => item.key === order.key) : undefined;
  if (!order || !column) return rows;
  const kind = valueKind(table, column);
  const read = (value: unknown): number | string | null => {
    if (value === null || value === undefined || value === '') return null;
    if (kind === 'number') return numberOf(value);
    if (kind === 'time' || kind === 'day') return timeOf(value);
    return kind === 'bool' ? Number(truthy(value)) : labelOf(value);
  };
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const sign = order.direction === 'desc' ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, value: read(row[order.key]) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return Number(a.value === null) - Number(b.value === null) || a.index - b.index;
      const gap = typeof a.value === 'number' && typeof b.value === 'number' ? a.value - b.value : collator.compare(String(a.value), String(b.value));
      return gap * sign || a.index - b.index;
    })
    .map((item) => item.row);
}

/** A click on a header: up, down, then the order of the result again. */
export function nextOrder(order: TableOrder | null, key: string): TableOrder | null {
  if (order?.key !== key) return { key, direction: 'asc' };
  return order.direction === 'asc' ? { key, direction: 'desc' } : null;
}

export interface TablePage<T> {
  rows: T[];
  page: number;
  pages: number;
  start: number;
  total: number;
}

export function pageOf<T>(rows: readonly T[], page: number, size: number): TablePage<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.max(0, Math.min(pages - 1, page));
  return { rows: rows.slice(at * size, (at + 1) * size), page: at, pages, start: at * size, total: rows.length };
}

/** The rows a table opens with: its stored filters and order, before a person searches or sorts. */
export function openingRows(table: QueryTable, tools: TableTools, locale?: string): readonly Record<string, unknown>[] {
  const kinds = filterKinds(table, tools.filters.map((filter) => filter.key));
  return sortRows(filterRows(table.rows, tools.filters, kinds), tools.order, table, locale);
}

export function fitTools(tools: TableTools, table: QueryTable): TableTools {
  const keys = new Set(table.columns.map((column) => column.key));
  return { ...tools, order: tools.order && keys.has(tools.order.key) ? tools.order : null, filters: tools.filters.filter((filter) => keys.has(filter.key)) };
}
