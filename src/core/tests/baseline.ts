import { readPath, textOf } from '@/core/checks/model';
import { parseJson } from './assertions';
import type { CompareSettings, DiffEntry, Observation, Shape } from './model';

export const MAX_SHAPE_DEPTH = 8;
export const MAX_SHAPE_KEYS = 200;
export const VOLATILE_HEADERS = ['date', 'etag', 'age', 'expires', 'last-modified', 'set-cookie', 'x-request-id', 'x-trace-id', 'traceparent', 'x-cloud-trace-context', 'server-timing', 'cf-ray', 'via'];

const VOLATILE_KEY = /(?:^|[_-])(?:id|uuid|guid|time|timestamp|ts|date|created|updated|modified|expires?|nonce|token|etag|trace|span|request|requestid|correlation|now|at|version|build|uptime|duration|elapsed|latency)$|(?:Id|Uuid|Time|Timestamp|Date|At|Version|Token|Nonce)$/;
const VOLATILE_VALUE = [/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, /^[0-9a-f]{24,}$/i];

export function isVolatileKey(key: string): boolean {
  return VOLATILE_KEY.test(key);
}

export function isVolatileValue(value: string): boolean {
  return VOLATILE_VALUE.some((pattern) => pattern.test(value));
}

function merge(left: Shape | null, right: Shape): Shape {
  if (!left) return right;
  if (left.type !== right.type) return { type: 'mixed' };
  if (left.type === 'object') {
    const keys: Record<string, Shape> = { ...(left.keys ?? {}) };
    for (const [key, shape] of Object.entries(right.keys ?? {})) keys[key] = keys[key] ? merge(keys[key], shape) : shape;
    return { type: 'object', keys };
  }
  if (left.type === 'array') return { type: 'array', items: left.items && right.items ? merge(left.items, right.items) : (left.items ?? right.items ?? null) };
  return left;
}

export function jsonShape(value: unknown, depth = 0): Shape {
  if (value === null || value === undefined) return { type: 'null' };
  if (Array.isArray(value)) {
    if (depth >= MAX_SHAPE_DEPTH) return { type: 'array', items: null };
    let items: Shape | null = null;
    for (const item of value.slice(0, 20)) items = merge(items, jsonShape(item, depth + 1));
    return { type: 'array', items };
  }
  if (typeof value === 'object') {
    if (depth >= MAX_SHAPE_DEPTH) return { type: 'object', keys: {} };
    const keys: Record<string, Shape> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, MAX_SHAPE_KEYS)) keys[key] = jsonShape(item, depth + 1);
    return { type: 'object', keys };
  }
  if (typeof value === 'number') return { type: 'number' };
  if (typeof value === 'boolean') return { type: 'boolean' };
  return { type: 'string' };
}

export function observe(observed: { status: number; headers: Record<string, string>; body: string }, settings: { headers: string[]; values: string[] }): Observation {
  const parsed = parseJson(observed.body);
  const headers: Record<string, string> = {};
  for (const name of settings.headers) {
    const value = observed.headers[name.toLowerCase()];
    if (value !== undefined) headers[name.toLowerCase()] = value.slice(0, 500);
  }
  const values: Record<string, string> = {};
  if (parsed.ok) {
    for (const path of settings.values) {
      const read = readPath(parsed.value, path);
      if (read.found) values[path] = textOf(read.value).slice(0, 500);
    }
  }
  return { status: observed.status, headers, shape: parsed.ok ? jsonShape(parsed.value) : null, values };
}

function segments(path: string): string[] {
  return path
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[(?:\d*|\*)\]/g, '.[]')
    .split('.')
    .filter(Boolean);
}

function matches(pattern: string[], path: string[]): boolean {
  if (!pattern.length) return !path.length;
  const [head, ...rest] = pattern;
  if (head === '**') return path.some((_, index) => matches(rest, path.slice(index))) || matches(rest, []);
  if (!path.length) return false;
  return (head === '*' || head === path[0]) && matches(rest, path.slice(1));
}

export function pathIgnored(path: string, ignore: string[]): boolean {
  const target = segments(path);
  return ignore.some((pattern) => matches(segments(pattern), target));
}

function lastKey(path: string): string {
  const match = /([^.[\]]+)(?:\[\d*\])*$/.exec(path);
  return match ? match[1] : '';
}

function walk(before: Shape | null | undefined, after: Shape | null | undefined, path: string, ignore: string[], out: DiffEntry[]): void {
  if (!before || !after || out.length >= 100) return;
  if (pathIgnored(path, ignore)) return;
  if (before.type !== after.type) {
    if (before.type === 'mixed' || after.type === 'mixed') return;
    const nullable = before.type === 'null' || after.type === 'null';
    if (isVolatileKey(lastKey(path)) && nullable) return;
    out.push({ kind: 'type', path, expected: before.type, actual: after.type, breaking: !nullable });
    return;
  }
  if (before.type === 'object') {
    const left = before.keys ?? {};
    const right = after.keys ?? {};
    for (const key of Object.keys(left)) {
      const child = path === '$' ? `$.${key}` : `${path}.${key}`;
      if (!(key in right)) {
        if (!pathIgnored(child, ignore)) out.push({ kind: 'missing', path: child, expected: left[key].type, actual: '—', breaking: true });
        continue;
      }
      walk(left[key], right[key], child, ignore, out);
    }
    for (const key of Object.keys(right)) {
      const child = path === '$' ? `$.${key}` : `${path}.${key}`;
      if (!(key in left) && !pathIgnored(child, ignore)) out.push({ kind: 'added', path: child, expected: '—', actual: right[key].type, breaking: false });
    }
    return;
  }
  if (before.type === 'array') walk(before.items ?? null, after.items ?? null, `${path}[]`, ignore, out);
}

function mediaType(value: string | undefined): string | undefined {
  return value?.split(';')[0]?.trim().toLowerCase();
}

export function diffObservation(baseline: Observation, current: Observation, compare: CompareSettings): DiffEntry[] {
  const out: DiffEntry[] = [];
  if (baseline.status !== current.status) out.push({ kind: 'status', path: 'status', expected: String(baseline.status ?? '—'), actual: String(current.status ?? '—'), breaking: true });
  for (const name of compare.headers) {
    const header = name.toLowerCase();
    if (VOLATILE_HEADERS.includes(header)) continue;
    const before = header === 'content-type' ? mediaType(baseline.headers[header]) : baseline.headers[header];
    const after = header === 'content-type' ? mediaType(current.headers[header]) : current.headers[header];
    if (before !== after) out.push({ kind: 'header', path: header, expected: before ?? '—', actual: after ?? '—', breaking: true });
  }
  if (baseline.shape && current.shape) walk(baseline.shape, current.shape, '$', compare.ignore, out);
  else if (baseline.shape && !current.shape) out.push({ kind: 'type', path: '$', expected: baseline.shape.type, actual: 'not JSON', breaking: true });
  for (const path of compare.values) {
    if (pathIgnored(path, compare.ignore) || !Object.prototype.hasOwnProperty.call(baseline.values, path)) continue;
    const before = baseline.values[path];
    const after = current.values[path];
    if (before !== after) out.push({ kind: 'value', path, expected: before, actual: after ?? '—', breaking: true });
  }
  return out;
}

export function extendBaseline(baseline: Observation, current: Observation, compare: CompareSettings): Observation {
  const values = { ...baseline.values };
  let changed = false;
  for (const path of compare.values) {
    if (Object.prototype.hasOwnProperty.call(values, path) || current.values[path] === undefined) continue;
    values[path] = current.values[path];
    changed = true;
  }
  return changed ? { ...baseline, values } : baseline;
}

export function stableValues(observation: Observation, limit = 8): string[] {
  const out: string[] = [];
  const shape = observation.shape;
  if (!shape || shape.type !== 'object') return out;
  for (const [key, child] of Object.entries(shape.keys ?? {})) {
    if (out.length >= limit) break;
    if (isVolatileKey(key)) continue;
    if (child.type === 'string' || child.type === 'number' || child.type === 'boolean') out.push(`$.${key}`);
  }
  return out;
}

export function stableAfter(observation: Observation, paths: string[]): string[] {
  return paths.filter((path) => {
    const value = observation.values[path];
    return value !== undefined && !isVolatileValue(value);
  });
}

export function shapeSample(shape: Shape | null | undefined, depth = 0): unknown {
  if (!shape || depth > MAX_SHAPE_DEPTH) return null;
  switch (shape.type) {
    case 'object':
      return Object.fromEntries(Object.entries(shape.keys ?? {}).map(([key, child]) => [key, shapeSample(child, depth + 1)]));
    case 'array':
      return shape.items ? [shapeSample(shape.items, depth + 1)] : [];
    case 'string':
      return '';
    case 'number':
      return 0;
    case 'boolean':
      return false;
    default:
      return null;
  }
}

export interface Baseline {
  at: number;
  steps: Record<string, Observation>;
}

export function baselineOf(value: unknown): Baseline | null {
  const raw = value as Partial<Baseline> | null;
  if (!raw || typeof raw !== 'object' || typeof raw.at !== 'number' || !raw.steps || typeof raw.steps !== 'object') return null;
  return { at: raw.at, steps: raw.steps as Record<string, Observation> };
}
