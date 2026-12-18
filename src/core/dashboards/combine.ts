import { z } from 'zod';
import type { ExplorerColumn } from '../explorer/catalog';
import type { QueryTable } from './query';
import { isTimeColumn, numberOf, timeOf } from './query';

export const COMBINE_MODES = ['join', 'union'] as const;
export type CombineMode = (typeof COMBINE_MODES)[number];

export const JOIN_TYPES = ['inner', 'left', 'full'] as const;
export type JoinType = (typeof JOIN_TYPES)[number];

export const MAX_EXTRA_SOURCES = 4;
export const MAX_JOIN_KEYS = 3;
export const MAX_COMPUTED = 5;
export const MAX_COMBINED_ROWS = 5_000;
export const SOURCE_COLUMN = '_source';
export const PRIMARY_ALIAS = 'a';
export const BUCKETS = [0, 60, 300, 900, 3_600, 86_400] as const;

const ALIAS = /^[a-z][a-z0-9_]{0,15}$/;
const COLUMN = z.string().trim().min(1).max(200);

export const aliasSchema = z.string().trim().regex(ALIAS, 'dashboards.combine.error.alias');

export const joinKeySchema = z.object({ left: COLUMN, right: COLUMN });
export type JoinKey = z.infer<typeof joinKeySchema>;

export const joinSchema = z.object({
  type: z.enum(JOIN_TYPES).default('left'),
  keys: z.array(joinKeySchema).max(MAX_JOIN_KEYS).default([]),
  bucketSec: z
    .number()
    .int()
    .refine((value) => (BUCKETS as readonly number[]).includes(value), 'dashboards.combine.error.bucket')
    .default(0),
  caseSensitive: z.boolean().default(false),
});
export type JoinSpec = z.infer<typeof joinSchema>;

export const extraSourceSchema = z.object({
  alias: aliasSchema,
  resourceId: z.string().trim().min(1, 'dashboards.error.source').max(64),
  query: z.string().trim().min(1, 'dashboards.error.query').max(64, 'dashboards.error.query'),
  params: z.record(z.string().max(64), z.string().max(20_000, 'dashboards.error.sqlLength')).default({}),
  member: z.string().trim().max(64).nullable().default(null),
  join: joinSchema.default({ type: 'left', keys: [], bucketSec: 0, caseSensitive: false }),
  rename: z.record(COLUMN, z.string().trim().min(1).max(200)).default({}),
});
export type ExtraSource = z.infer<typeof extraSourceSchema>;

export const computedSchema = z.object({
  key: z.string().trim().min(1, 'dashboards.combine.error.computedKey').max(80),
  expr: z.string().trim().min(1, 'dashboards.combine.error.expr').max(400),
});
export type ComputedColumn = z.infer<typeof computedSchema>;

export function checkSources(sources: readonly ExtraSource[], primaryAlias: string): string | null {
  const aliases = new Set([primaryAlias]);
  for (const source of sources) {
    if (aliases.has(source.alias)) return 'dashboards.combine.error.aliasTaken';
    aliases.add(source.alias);
  }
  return null;
}

export function nextAlias(taken: readonly string[]): string {
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') if (!taken.includes(letter)) return letter;
  return `s${taken.length}`;
}

export interface CombinePart {
  alias: string;
  table: QueryTable;
  source: ExtraSource | null;
}

export interface PartNote {
  alias: string;
  rows: number;
  matched: number | null;
  unmatched: number | null;
  missingKeys: string[];
  needsKeys: boolean;
}

export interface Combined {
  table: QueryTable;
  notes: PartNote[];
  computedErrors: ComputedError[];
}

export interface ComputedError {
  key: string;
  error: string;
  columns: string[];
}

const NUMBER_TEXT = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

export function joinValue(value: unknown, options: { time: boolean; bucketSec: number; caseSensitive: boolean }): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (options.time || options.bucketSec > 0) {
    const at = timeOf(value);
    if (at !== null) {
      const step = options.bucketSec > 0 ? options.bucketSec * 1000 : 1;
      return `t${Math.floor(at / step) * step}`;
    }
  }
  if (typeof value === 'number' || typeof value === 'bigint') return `n${Number(value)}`;
  if (typeof value === 'boolean') return `b${value}`;
  if (value instanceof Date) return `t${value.getTime()}`;
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value).trim();
  if (NUMBER_TEXT.test(text)) return `n${Number(text)}`;
  return `s${options.caseSensitive ? text : text.toLowerCase()}`;
}

function columnOf(table: QueryTable, key: string): ExplorerColumn | undefined {
  return table.columns.find((column) => column.key === key);
}

function tupleOf(row: Record<string, unknown>, keys: readonly string[], times: readonly boolean[], spec: JoinSpec): string | null {
  const parts: string[] = [];
  for (let index = 0; index < keys.length; index += 1) {
    const value = joinValue(row[keys[index]], { time: times[index], bucketSec: spec.bucketSec, caseSensitive: spec.caseSensitive });
    if (value === null) return null;
    parts.push(value);
  }
  return parts.join('\u0001');
}

function renamed(table: QueryTable, rename: Record<string, string>): QueryTable {
  if (!Object.keys(rename).length) return table;
  const name = (key: string) => rename[key] || key;
  const seen = new Set<string>();
  const columns: ExplorerColumn[] = [];
  for (const column of table.columns) {
    const key = name(column.key);
    if (seen.has(key)) continue;
    seen.add(key);
    columns.push({ ...column, key });
  }
  const rows = table.rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) if (!(name(key) in out)) out[name(key)] = value;
    return out;
  });
  return { columns, rows, truncated: table.truncated };
}

function joinInto(left: QueryTable, part: CombinePart, spec: JoinSpec): { table: QueryTable; note: PartNote } {
  const right = renamed(part.table, part.source?.rename ?? {});
  const prefix = `${part.alias}.`;
  const missing = spec.keys.flatMap((key) => [
    ...(columnOf(left, key.left) ? [] : [key.left]),
    ...(columnOf(right, key.right) ? [] : [`${prefix}${key.right}`]),
  ]);
  const base: PartNote = { alias: part.alias, rows: right.rows.length, matched: null, unmatched: null, missingKeys: missing, needsKeys: spec.keys.length === 0 };
  if (!spec.keys.length || missing.length) return { table: left, note: base };

  const leftKeys = spec.keys.map((key) => key.left);
  const rightKeys = spec.keys.map((key) => key.right);
  const leftTimes = leftKeys.map((key) => isTimeColumn(left, columnOf(left, key) as ExplorerColumn));
  const rightTimes = rightKeys.map((key) => isTimeColumn(right, columnOf(right, key) as ExplorerColumn));
  const times = leftTimes.map((time, index) => time || rightTimes[index]);

  const index = new Map<string, number[]>();
  right.rows.forEach((row, position) => {
    const key = tupleOf(row, rightKeys, times, spec);
    if (key === null) return;
    const list = index.get(key);
    if (list) list.push(position);
    else index.set(key, [position]);
  });

  const rightColumns = right.columns.map((column) => ({ ...column, key: `${prefix}${column.key}` }));
  const columns = [...left.columns, ...rightColumns.filter((column) => !left.columns.some((item) => item.key === column.key))];
  const withRight = (row: Record<string, unknown>, other: Record<string, unknown> | null) => {
    const out: Record<string, unknown> = { ...row };
    for (const column of right.columns) out[`${prefix}${column.key}`] = other ? other[column.key] ?? null : null;
    return out;
  };

  const rows: Record<string, unknown>[] = [];
  const used = new Set<number>();
  let matched = 0;
  let unmatched = 0;
  let truncated = left.truncated || right.truncated;
  for (const row of left.rows) {
    if (rows.length >= MAX_COMBINED_ROWS) {
      truncated = true;
      break;
    }
    const key = tupleOf(row, leftKeys, times, spec);
    const hits = key === null ? undefined : index.get(key);
    if (hits?.length) {
      matched += 1;
      for (const position of hits) {
        if (rows.length >= MAX_COMBINED_ROWS) {
          truncated = true;
          break;
        }
        used.add(position);
        rows.push(withRight(row, right.rows[position]));
      }
    } else {
      unmatched += 1;
      if (spec.type !== 'inner') rows.push(withRight(row, null));
    }
  }
  if (spec.type === 'full') {
    right.rows.forEach((other, position) => {
      if (used.has(position)) return;
      if (rows.length >= MAX_COMBINED_ROWS) {
        truncated = true;
        return;
      }
      const row: Record<string, unknown> = {};
      for (const column of left.columns) row[column.key] = null;
      spec.keys.forEach((key) => {
        row[key.left] = other[key.right] ?? null;
      });
      rows.push(withRight(row, other));
    });
  }
  return { table: { columns, rows, truncated }, note: { ...base, matched, unmatched } };
}

function unionOf(parts: readonly CombinePart[]): { table: QueryTable; notes: PartNote[] } {
  const columns: ExplorerColumn[] = [{ key: SOURCE_COLUMN, unit: 'code' }];
  const seen = new Set<string>([SOURCE_COLUMN]);
  const tables = parts.map((part) => ({ alias: part.alias, table: renamed(part.table, part.source?.rename ?? {}) }));
  for (const { table } of tables) {
    for (const column of table.columns) {
      if (seen.has(column.key)) continue;
      seen.add(column.key);
      columns.push(column);
    }
  }
  const rows: Record<string, unknown>[] = [];
  let truncated = false;
  for (const { alias, table } of tables) {
    truncated ||= table.truncated;
    for (const row of table.rows) {
      if (rows.length >= MAX_COMBINED_ROWS) {
        truncated = true;
        break;
      }
      rows.push({ [SOURCE_COLUMN]: alias, ...row });
    }
  }
  return { table: { columns, rows, truncated }, notes: tables.map(({ alias, table }) => ({ alias, rows: table.rows.length, matched: null, unmatched: null, missingKeys: [], needsKeys: false })) };
}

export function combineTables(parts: readonly CombinePart[], mode: CombineMode, computed: readonly ComputedColumn[] = []): Combined {
  if (!parts.length) return { table: { columns: [], rows: [], truncated: false }, notes: [], computedErrors: [] };
  let table: QueryTable;
  let notes: PartNote[];
  if (parts.length === 1) {
    table = parts[0].table;
    notes = [{ alias: parts[0].alias, rows: table.rows.length, matched: null, unmatched: null, missingKeys: [], needsKeys: false }];
  } else if (mode === 'union') {
    ({ table, notes } = unionOf(parts));
  } else {
    table = parts[0].table;
    notes = [{ alias: parts[0].alias, rows: table.rows.length, matched: null, unmatched: null, missingKeys: [], needsKeys: false }];
    for (const part of parts.slice(1)) {
      const joined = joinInto(table, part, part.source?.join ?? joinSchema.parse({}));
      table = joined.table;
      notes.push(joined.note);
    }
  }
  const applied = applyComputed(table, computed);
  return { table: applied.table, notes, computedErrors: applied.errors };
}

type Token = { type: 'num'; value: number } | { type: 'col'; key: string } | { type: 'op'; value: '+' | '-' | '*' | '/' | '(' | ')' };

export type Expr = { type: 'num'; value: number } | { type: 'col'; key: string } | { type: 'neg'; arg: Expr } | { type: 'bin'; op: '+' | '-' | '*' | '/'; left: Expr; right: Expr };

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let position = 0;
  while (position < text.length) {
    const char = text[position];
    if (/\s/.test(char)) {
      position += 1;
    } else if (char === '{') {
      const end = text.indexOf('}', position + 1);
      if (end < 0) return null;
      const key = text.slice(position + 1, end).trim();
      if (!key) return null;
      tokens.push({ type: 'col', key });
      position = end + 1;
    } else if (/[\d.]/.test(char)) {
      const match = /^\d*\.?\d+(?:[eE][-+]?\d+)?|^\d+\.?/.exec(text.slice(position));
      if (!match) return null;
      tokens.push({ type: 'num', value: Number(match[0]) });
      position += match[0].length;
    } else if ('+-*/()'.includes(char)) {
      tokens.push({ type: 'op', value: char as '+' | '-' | '*' | '/' | '(' | ')' });
      position += 1;
    } else {
      return null;
    }
  }
  return tokens;
}

export function parseExpr(text: string): Expr | null {
  const tokens = tokenize(text);
  if (!tokens || !tokens.length) return null;
  let position = 0;
  const peek = () => tokens[position];
  const isOp = (token: Token | undefined, value: string) => token?.type === 'op' && token.value === value;

  const primary = (): Expr | null => {
    const token = peek();
    if (!token) return null;
    if (isOp(token, '-')) {
      position += 1;
      const arg = primary();
      return arg ? { type: 'neg', arg } : null;
    }
    if (isOp(token, '(')) {
      position += 1;
      const inner = sum();
      if (!inner || !isOp(peek(), ')')) return null;
      position += 1;
      return inner;
    }
    if (token.type === 'num') {
      position += 1;
      return { type: 'num', value: token.value };
    }
    if (token.type === 'col') {
      position += 1;
      return { type: 'col', key: token.key };
    }
    return null;
  };
  const product = (): Expr | null => {
    let left = primary();
    while (left && (isOp(peek(), '*') || isOp(peek(), '/'))) {
      const op = (peek() as { value: '*' | '/' }).value;
      position += 1;
      const right = primary();
      if (!right) return null;
      left = { type: 'bin', op, left, right };
    }
    return left;
  };
  const sum = (): Expr | null => {
    let left = product();
    while (left && (isOp(peek(), '+') || isOp(peek(), '-'))) {
      const op = (peek() as { value: '+' | '-' }).value;
      position += 1;
      const right = product();
      if (!right) return null;
      left = { type: 'bin', op, left, right };
    }
    return left;
  };
  const expr = sum();
  return expr && position === tokens.length ? expr : null;
}

export function columnsIn(expr: Expr): string[] {
  switch (expr.type) {
    case 'num':
      return [];
    case 'col':
      return [expr.key];
    case 'neg':
      return columnsIn(expr.arg);
    case 'bin':
      return [...new Set([...columnsIn(expr.left), ...columnsIn(expr.right)])];
  }
}

export function evaluateExpr(expr: Expr, row: Record<string, unknown>): number | null {
  switch (expr.type) {
    case 'num':
      return expr.value;
    case 'col':
      return numberOf(row[expr.key]);
    case 'neg': {
      const value = evaluateExpr(expr.arg, row);
      return value === null ? null : -value;
    }
    case 'bin': {
      const left = evaluateExpr(expr.left, row);
      const right = evaluateExpr(expr.right, row);
      if (left === null || right === null) return null;
      if (expr.op === '/') return right === 0 ? null : left / right;
      const value = expr.op === '+' ? left + right : expr.op === '-' ? left - right : left * right;
      return Number.isFinite(value) ? value : null;
    }
  }
}

function applyComputed(table: QueryTable, computed: readonly ComputedColumn[]): { table: QueryTable; errors: ComputedError[] } {
  if (!computed.length) return { table, errors: [] };
  const errors: ComputedError[] = [];
  const columns = [...table.columns];
  const formulas: { key: string; expr: Expr }[] = [];
  for (const item of computed) {
    const expr = parseExpr(item.expr);
    if (!expr) {
      errors.push({ key: item.key, error: 'dashboards.combine.error.expr', columns: [] });
      continue;
    }
    const unknown = columnsIn(expr).filter((key) => !columns.some((column) => column.key === key));
    if (unknown.length) {
      errors.push({ key: item.key, error: 'dashboards.combine.error.unknownColumn', columns: unknown });
      continue;
    }
    if (columns.some((column) => column.key === item.key)) {
      errors.push({ key: item.key, error: 'dashboards.combine.error.computedKey', columns: [] });
      continue;
    }
    columns.push({ key: item.key, unit: 'number' });
    formulas.push({ key: item.key, expr });
  }
  if (!formulas.length) return { table, errors };
  const rows = table.rows.map((row) => {
    const out = { ...row };
    for (const formula of formulas) out[formula.key] = evaluateExpr(formula.expr, out);
    return out;
  });
  return { table: { columns, rows, truncated: table.truncated }, errors };
}

export interface KeySuggestion {
  left: string;
  right: string;
  overlap: number;
  time: boolean;
  bucketSec: number;
}

const SAMPLE = 500;

function nameOf(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function nameScore(left: string, right: string): number {
  const a = nameOf(left.split('.').pop() ?? left);
  const b = nameOf(right.split('.').pop() ?? right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const strip = (value: string) => value.replace(/(id|key|code|name)$/, '');
  if (strip(a) && strip(a) === strip(b)) return 0.8;
  if (a.endsWith(b) || b.endsWith(a)) return 0.6;
  return 0;
}

function sampleKeys(table: QueryTable, column: ExplorerColumn, time: boolean, bucketSec: number): Set<string> {
  const out = new Set<string>();
  for (const row of table.rows) {
    const value = joinValue(row[column.key], { time, bucketSec, caseSensitive: false });
    if (value !== null) out.add(value);
    if (out.size >= SAMPLE) break;
  }
  return out;
}

export function suggestKeys(left: QueryTable, right: QueryTable, limit = 3): KeySuggestion[] {
  const out: (KeySuggestion & { score: number })[] = [];
  for (const leftColumn of left.columns) {
    const leftTime = isTimeColumn(left, leftColumn);
    for (const rightColumn of right.columns) {
      const rightTime = isTimeColumn(right, rightColumn);
      if (leftTime !== rightTime) continue;
      const bucketSec = leftTime ? 60 : 0;
      const a = sampleKeys(left, leftColumn, leftTime, bucketSec);
      const b = sampleKeys(right, rightColumn, rightTime, bucketSec);
      const smaller = Math.min(a.size, b.size);
      let shared = 0;
      if (smaller > 0) {
        const [small, large] = a.size <= b.size ? [a, b] : [b, a];
        for (const value of small) if (large.has(value)) shared += 1;
      }
      const overlap = smaller > 0 ? shared / smaller : 0;
      const named = nameScore(leftColumn.key, rightColumn.key);
      if (overlap === 0 && named < 1) continue;
      if (smaller === 1 && named < 1) continue;
      out.push({ left: leftColumn.key, right: rightColumn.key, overlap, time: leftTime, bucketSec, score: overlap * 0.7 + named * 0.3 });
    }
  }
  return out
    .sort((x, y) => y.score - x.score || y.overlap - x.overlap)
    .slice(0, limit)
    .map((item) => ({ left: item.left, right: item.right, overlap: item.overlap, time: item.time, bucketSec: item.bucketSec }));
}
