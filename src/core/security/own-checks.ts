import { z } from 'zod';
import type { AssertOp, Assertion } from '../checks/model';
import { DNS_TYPES, assertionSchema, evaluateAssertion, rangeOf, validPattern } from '../checks/model';
import type { Severity } from '../rules/types';
import { SEVERITIES } from '../rules/types';
import type { CheckOutcome, OwaspRisk, ScanArea } from './checks';
import { OWASP_RISKS, SCAN_AREAS, failed, passed } from './checks';
import { readTemplate } from './nuclei';
import type { Holds, OwnCheckKind } from './own-check-kinds';
import { HOLDS, OWN_CHECK_KINDS, VALUE_OPS, conditionTargets } from './own-check-kinds';
import type { ResultParams } from './results';
import { OWN_RULE, ownCheckKey } from './results';

export * from './own-check-kinds';

const conditions = z.array(assertionSchema).min(1, 'security.own.error.conditions').max(20);
const holds = z.enum(HOLDS).default('all');
const compared = { op: z.enum(VALUE_OPS).default('equals'), value: z.string().max(2_000).default('') };

const SPECS = {
  http: z.object({
    method: z.enum(['GET', 'HEAD', 'OPTIONS']).default('GET'),
    path: z
      .string()
      .trim()
      .max(2_000)
      .regex(/^(\/\S*)?$/, 'security.own.error.path')
      .default('/'),
    headers: z.array(z.object({ name: z.string().trim().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/, 'security.own.error.header'), value: z.string().max(4_000).regex(/^[^\r\n]*$/, 'security.own.error.header') })).max(10).default([]),
    follow: z.boolean().default(false),
    holds,
    conditions,
  }),
  template: z.object({ source: z.string().min(1, 'security.own.error.template').max(200_000) }),
  sql: z.object({ statement: z.string().trim().min(1, 'security.own.error.statement').max(20_000), expect: z.enum(['empty', 'rows', 'value']).default('empty'), ...compared }),
  redis: z.object({ command: z.string().trim().min(1, 'security.own.error.command').max(500), ...compared }),
  container: z.object({ path: z.string().trim().min(1, 'security.own.error.setting').max(300), ...compared }),
  config: z.object({ pattern: z.string().min(1, 'security.own.error.pattern').max(500).refine(validPattern, 'security.own.error.pattern'), ignoreCase: z.boolean().default(true), expect: z.enum(['found', 'missing']).default('found') }),
  port: z.object({ port: z.number().int().min(1, 'security.own.error.port').max(65_535, 'security.own.error.port'), expect: z.enum(['open', 'closed']).default('closed') }),
  dns: z.object({ name: z.string().trim().min(1, 'security.own.error.name').max(253).regex(/^[A-Za-z0-9_.-]+$/, 'security.own.error.name'), type: z.enum(DNS_TYPES).default('TXT'), holds, conditions }),
} as const;

export type OwnSpecs = { [K in OwnCheckKind]: z.output<(typeof SPECS)[K]> };
export type OwnSpec<K extends OwnCheckKind = OwnCheckKind> = OwnSpecs[K];

export const ownCheckSchema = z.object({
  name: z.string().trim().min(1, 'security.own.error.title').max(120, 'security.own.error.title'),
  about: z.string().trim().max(4_000).default(''),
  fix: z.string().trim().max(4_000).default(''),
  kind: z.enum(OWN_CHECK_KINDS),
  area: z.enum(SCAN_AREAS).default('configuration'),
  severity: z.enum(SEVERITIES).default('WARN'),
  owasp: z.enum(OWASP_RISKS).nullable().default(null),
  enabled: z.boolean().default(true),
  resourceIds: z.array(z.string().min(1).max(60)).max(500).default([]),
  spec: z.unknown(),
  secrets: z.array(z.object({ name: z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/, 'check.error.secretName'), value: z.string().max(4_000) })).max(20).default([]),
});
export type OwnCheckInput = z.output<typeof ownCheckSchema>;

function problemKey(message: string): string {
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'security.own.error.spec';
}

export function parseOwnSpec<K extends OwnCheckKind>(kind: K, value: unknown): { ok: true; spec: OwnSpec<K> } | { ok: false; error: string } {
  const parsed = SPECS[kind].safeParse(value);
  if (!parsed.success) return { ok: false, error: problemKey(parsed.error.issues[0]?.message ?? '') };
  const spec = parsed.data as OwnSpec;
  if ('conditions' in spec) {
    const allowed = conditionTargets(kind);
    if (spec.conditions.some((item) => !allowed.includes(item.target))) return { ok: false, error: 'check.error.target' };
    if (spec.conditions.some((item) => item.op === 'matches' && !validPattern(item.value))) return { ok: false, error: 'security.own.error.pattern' };
  }
  if ('op' in spec && spec.op === 'matches' && !validPattern(spec.value)) return { ok: false, error: 'security.own.error.pattern' };
  if ('source' in spec) {
    const template = readTemplate(spec.source);
    if ('error' in template) return { ok: false, error: template.error };
  }
  return { ok: true, spec: spec as OwnSpec<K> };
}

export function storedOwnSpec<K extends OwnCheckKind>(kind: K, value: unknown): OwnSpec<K> | null {
  const parsed = SPECS[kind].safeParse(value);
  return parsed.success ? (parsed.data as OwnSpec<K>) : null;
}

export interface OwnCheck<K extends OwnCheckKind = OwnCheckKind> {
  id: string;
  name: string;
  about: string;
  fix: string;
  kind: K;
  area: ScanArea;
  severity: Severity;
  owasp: OwaspRisk | null;
  enabled: boolean;
  resourceIds: string[];
  spec: OwnSpec<K>;
}

export interface Seen {
  found: boolean;
  value: unknown;
}

export type OwnVerdict = { ok: true; evidence: Record<string, unknown> } | { ok: false; params: ResultParams; evidence: Record<string, unknown> };

const subjectOf = (condition: Pick<Assertion, 'target' | 'path'>) => condition.path || `msg:check.target.${condition.target}`;

/** What a condition that must not hold asks for, in the words of the opposite one. */
export const OPPOSITE: Record<AssertOp, string> = { equals: 'notEquals', notEquals: 'equals', contains: 'notContains', notContains: 'contains', exists: 'notExists', notExists: 'exists', matches: 'notMatches', above: 'notAbove', below: 'notBelow' };

const shortValue = (value: string) => (value.length > 160 ? `${value.slice(0, 160)}…` : value);
const seenOf = (found: boolean, actual: string) => (found ? shortValue(actual) : 'msg:security.own.absent');

/** Judges conditions against what was seen; the words of the answer are filled in from the catalogue. */
export function judge(conditions: readonly Assertion[], mode: Holds, read: (condition: Assertion) => Seen): OwnVerdict {
  const results = conditions.map((condition) => {
    const seen = read(condition);
    if (condition.target === 'status' && condition.op === 'equals' && !rangeOf(condition.value) && condition.value.includes(',')) {
      const some = condition.value.split(',').some((part) => evaluateAssertion({ ...condition, value: part.trim() }, seen.found, seen.value).ok);
      return { condition, ok: some, found: seen.found, actual: String(seen.value) };
    }
    const outcome = evaluateAssertion(condition, seen.found, seen.value);
    return { condition, ok: outcome.ok, found: seen.found, actual: outcome.actual };
  });
  const evidence = { conditions: results.map((item) => ({ condition: item.condition, holds: item.ok, seen: item.found ? shortValue(item.actual) : null })) };
  const good = mode === 'all' ? results.every((item) => item.ok) : mode === 'any' ? results.some((item) => item.ok) : results.every((item) => !item.ok);
  if (good) return { ok: true, evidence };
  if (mode === 'any') return { ok: false, params: { problem: 'msg:security.own.unmet.any', count: results.length, seen: seenOf(results[0].found, results[0].actual) }, evidence };
  const lead = results.find((item) => item.ok === (mode === 'none'))!;
  const op = mode === 'none' ? OPPOSITE[lead.condition.op] : lead.condition.op;
  return { ok: false, params: { problem: `msg:security.own.unmet.${op}`, subject: subjectOf(lead.condition), value: lead.condition.value, seen: seenOf(lead.found, lead.actual) }, evidence };
}

export function compare(subject: string, spec: { op: Assertion['op']; value: string }, seen: Seen): OwnVerdict {
  const outcome = evaluateAssertion({ target: 'body', path: '', op: spec.op, value: spec.value }, seen.found, seen.value);
  const evidence = { [subject]: seen.found ? shortValue(outcome.actual) : null };
  if (outcome.ok) return { ok: true, evidence };
  return { ok: false, params: { problem: `msg:security.own.unmet.${spec.op}`, subject, value: spec.value, seen: seenOf(seen.found, outcome.actual) }, evidence };
}

const OWN_TEXTS = (check: Pick<OwnCheck, 'about' | 'fix'>) => ({ ...(check.about ? { about: check.about } : {}), ...(check.fix ? { fix: check.fix } : {}) });

const base = (check: Pick<OwnCheck, 'id' | 'name' | 'owasp'>): ResultParams => ({ rule: OWN_RULE, check: ownCheckKey(check.id), name: check.name, ...(check.owasp ? { owasp: check.owasp } : {}) });

export function ownOutcome(check: OwnCheck, verdict: OwnVerdict): CheckOutcome {
  const key = ownCheckKey(check.id);
  if (verdict.ok) return { ...passed(key, { ...OWN_TEXTS(check), ...verdict.evidence }), params: base(check) };
  return failed(key, check.severity, { ...verdict.params, ...base(check) }, { ...OWN_TEXTS(check), ...verdict.evidence });
}

export function ownUnread(check: OwnCheck, reason: string, state: 'error' | 'skip' = 'error'): CheckOutcome {
  return { key: ownCheckKey(check.id), state, severity: null, params: base(check), evidence: OWN_TEXTS(check), reason: reason.slice(0, 500) };
}
