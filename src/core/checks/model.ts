import { z } from 'zod';

export const CHECK_KINDS = ['http', 'tcp', 'dns'] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
export const CHECK_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'] as const;
export const ASSERT_OPS = ['equals', 'notEquals', 'contains', 'notContains', 'matches', 'exists', 'notExists', 'below', 'above'] as const;
export type AssertOp = (typeof ASSERT_OPS)[number];
export const ASSERT_TARGETS = ['status', 'latency', 'body', 'json', 'header', 'certDays', 'answers', 'count'] as const;
export type AssertTarget = (typeof ASSERT_TARGETS)[number];
export const TARGETS_BY_KIND: Record<CheckKind, AssertTarget[]> = {
  http: ['status', 'latency', 'body', 'json', 'header', 'certDays'],
  tcp: ['latency', 'certDays'],
  dns: ['answers', 'count', 'latency'],
};
export const CHECK_INTERVALS = [30, 60, 120, 300, 600, 900, 1800, 3600] as const;
export const MAX_RUNS_KEPT = 200;

const nameValueSchema = z.object({ name: z.string().trim().min(1).max(200), value: z.string().max(4000) });

export const assertionSchema = z.object({
  target: z.enum(ASSERT_TARGETS),
  path: z.string().trim().max(300).default(''),
  op: z.enum(ASSERT_OPS),
  value: z.string().max(2000).default(''),
});
export type Assertion = z.infer<typeof assertionSchema>;

export const extractSchema = z.object({
  name: z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/, 'check.error.variable'),
  from: z.enum(['json', 'header', 'body']),
  path: z.string().trim().max(300).default(''),
});
export type Extract = z.infer<typeof extractSchema>;

export const httpStepSchema = z.object({
  name: z.string().trim().max(80).default(''),
  method: z.enum(CHECK_METHODS).default('GET'),
  url: z.string().trim().min(1, 'check.error.url').max(2000),
  headers: z.array(nameValueSchema).max(30).default([]),
  body: z.string().max(100_000).default(''),
  followRedirects: z.boolean().default(true),
  assertions: z.array(assertionSchema).max(30).default([]),
  extract: z.array(extractSchema).max(20).default([]),
});
export type HttpStep = z.infer<typeof httpStepSchema>;

export const httpCheckSchema = z.object({
  steps: z.array(httpStepSchema).min(1, 'check.error.steps').max(10, 'check.error.steps'),
  insecure: z.boolean().default(false),
});
export type HttpCheck = z.infer<typeof httpCheckSchema>;

export const tcpCheckSchema = z.object({
  host: z.string().trim().min(1, 'check.error.host').max(255),
  port: z.number().int().min(1, 'check.error.port').max(65_535, 'check.error.port'),
  tls: z.boolean().default(false),
  serverName: z.string().trim().max(255).default(''),
  insecure: z.boolean().default(false),
  assertions: z.array(assertionSchema).max(10).default([]),
});
export type TcpCheck = z.infer<typeof tcpCheckSchema>;

export const dnsCheckSchema = z.object({
  name: z.string().trim().min(1, 'check.error.host').max(253).regex(/^[A-Za-z0-9_.-]+$/, 'check.error.host'),
  type: z.enum(DNS_TYPES).default('A'),
  server: z.string().trim().max(100).default(''),
  assertions: z.array(assertionSchema).max(10).default([]),
});
export type DnsCheck = z.infer<typeof dnsCheckSchema>;

export type CheckConfig = { kind: 'http'; config: HttpCheck } | { kind: 'tcp'; config: TcpCheck } | { kind: 'dns'; config: DnsCheck };

export const checkInputSchema = z.object({
  name: z.string().trim().min(1, 'check.error.name').max(120, 'check.error.name'),
  resourceId: z.string().trim().min(1).nullable().default(null),
  kind: z.enum(CHECK_KINDS),
  config: z.unknown(),
  secrets: z.array(z.object({ name: z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/, 'check.error.secretName'), value: z.string().max(4000) })).max(20).default([]),
  intervalSec: z.number().int().min(30, 'check.error.interval').max(86_400, 'check.error.interval').default(60),
  timeoutMs: z.number().int().min(1000).max(60_000).default(10_000),
  failAfter: z.number().int().min(1).max(10).default(2),
  severity: z.enum(['WARN', 'CRIT']).default('CRIT'),
  enabled: z.boolean().default(true),
});
export type CheckInput = z.infer<typeof checkInputSchema>;

export function parseCheckConfig(kind: CheckKind, value: unknown): { ok: true; value: CheckConfig } | { ok: false; error: string } {
  const schema = kind === 'http' ? httpCheckSchema : kind === 'tcp' ? tcpCheckSchema : dnsCheckSchema;
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { ok: false, error: /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'check.error.config' };
  }
  const allowed = TARGETS_BY_KIND[kind];
  const assertions = kind === 'http' ? (parsed.data as HttpCheck).steps.flatMap((step) => step.assertions) : (parsed.data as TcpCheck | DnsCheck).assertions;
  if (assertions.some((assertion) => !allowed.includes(assertion.target))) return { ok: false, error: 'check.error.target' };
  if (assertions.some((assertion) => assertion.op === 'matches' && !validPattern(assertion.value))) return { ok: false, error: 'check.error.pattern' };
  if (kind === 'http' && (parsed.data as HttpCheck).steps.some((step) => !/^https?:\/\//i.test(step.url.replace(/\{\{[^}]+\}\}/g, 'x')))) return { ok: false, error: 'check.error.url' };
  return { ok: true, value: { kind, config: parsed.data } as CheckConfig };
}

export function validPattern(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return pattern.length <= 500;
  } catch {
    return false;
  }
}

export function secretNamesUsed(config: CheckConfig): string[] {
  const text = JSON.stringify(config.config);
  return [...new Set([...text.matchAll(/\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map((match) => match[1]))];
}

export function fillTemplate(text: string, variables: Record<string, string>, secrets: Record<string, string>, now: number): string {
  return text.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g, (whole, name: string) => {
    if (name.startsWith('secret.')) return secrets[name.slice(7)] ?? '';
    if (name === 'now') return new Date(now).toISOString();
    if (name === 'timestamp') return String(now);
    if (name === 'uuid') return globalThis.crypto.randomUUID();
    return Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : whole;
  });
}

export function readPath(value: unknown, path: string): { found: boolean; value: unknown } {
  const clean = path.trim().replace(/^\$\.?/, '');
  if (!clean) return { found: value !== undefined, value };
  const parts = clean.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let current: unknown = value;
  for (const part of parts) {
    if (current === null || current === undefined) return { found: false, value: undefined };
    if (part.startsWith('[')) {
      const index = Number(part.slice(1, -1));
      if (!Array.isArray(current) || index >= current.length) return { found: false, value: undefined };
      current = current[index];
    } else if (Array.isArray(current) && /^\d+$/.test(part)) {
      current = current[Number(part)];
    } else if (typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, part)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: current !== undefined, value: current };
}

export function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export interface AssertionOutcome {
  label: string;
  ok: boolean;
  actual: string;
}

export function assertionLabel(assertion: Assertion): string {
  const subject = assertion.path ? `${assertion.target} ${assertion.path}` : assertion.target;
  return ['exists', 'notExists'].includes(assertion.op) ? `${subject} ${assertion.op}` : `${subject} ${assertion.op} ${assertion.value}`;
}

export function rangeOf(expected: string): [number, number] | null {
  const span = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(expected);
  if (span) return [Number(span[1]), Number(span[2])];
  const family = /^\s*([1-5])xx\s*$/i.exec(expected);
  return family ? [Number(family[1]) * 100, Number(family[1]) * 100 + 99] : null;
}

function sameValue(text: string, number: number, expected: string): boolean {
  if (text === expected) return true;
  if (!Number.isFinite(number) || text.trim() === '') return false;
  const range = rangeOf(expected);
  if (range) return number >= range[0] && number <= range[1];
  const limit = Number(expected);
  return Number.isFinite(limit) && expected.trim() !== '' && number === limit;
}

export function evaluateAssertion(assertion: Assertion, found: boolean, actual: unknown): AssertionOutcome {
  const text = textOf(actual);
  const expected = assertion.value;
  const number = typeof actual === 'number' ? actual : Number(text);
  const limit = Number(expected);
  let ok: boolean;
  switch (assertion.op) {
    case 'exists':
      ok = found;
      break;
    case 'notExists':
      ok = !found;
      break;
    case 'equals':
      ok = found && sameValue(text, number, expected);
      break;
    case 'notEquals':
      ok = !found || !sameValue(text, number, expected);
      break;
    case 'contains':
      ok = found && text.includes(expected);
      break;
    case 'notContains':
      ok = !found || !text.includes(expected);
      break;
    case 'matches':
      ok = found && validPattern(expected) && new RegExp(expected).test(text);
      break;
    case 'below':
      ok = found && Number.isFinite(number) && Number.isFinite(limit) && number < limit;
      break;
    case 'above':
      ok = found && Number.isFinite(number) && Number.isFinite(limit) && number > limit;
      break;
  }
  const shown = !found ? '(missing)' : text.length > 200 ? `${text.slice(0, 200)}…` : text;
  return { label: assertionLabel(assertion), ok, actual: shown };
}

export interface StepResult {
  name: string;
  target: string;
  ok: boolean;
  latencyMs: number | null;
  status: number | null;
  error: string | null;
  assertions: AssertionOutcome[];
  extracted: string[];
}

export interface CheckResult {
  at: number;
  ok: boolean;
  latencyMs: number | null;
  error: string | null;
  steps: StepResult[];
}

export function summarise(at: number, steps: StepResult[]): CheckResult {
  const failed = steps.find((step) => !step.ok);
  const timed = steps.filter((step) => step.latencyMs !== null);
  return {
    at,
    ok: !failed,
    latencyMs: timed.length ? Math.round(timed.reduce((sum, step) => sum + (step.latencyMs ?? 0), 0)) : null,
    error: failed ? `${failed.name}: ${failed.error ?? failed.assertions.find((item) => !item.ok)?.label ?? 'failed'}` : null,
    steps,
  };
}

export function stepError(assertions: AssertionOutcome[]): string | null {
  const failed = assertions.find((assertion) => !assertion.ok);
  return failed ? `Expected ${failed.label}, got ${failed.actual}` : null;
}

export function nextFailures(previous: number, ok: boolean): number {
  return ok ? 0 : Math.min(previous + 1, 1_000_000);
}

export function checkDue(lastRunAt: number | null, intervalSec: number, now: number): boolean {
  return lastRunAt === null || now - lastRunAt >= intervalSec * 1000 - 500;
}

export function checkTarget(kind: CheckKind, config: unknown): string {
  if (kind === 'http') {
    const steps = (config as HttpCheck | undefined)?.steps ?? [];
    return steps[0] ? `${steps[0].method} ${steps[0].url}${steps.length > 1 ? ` +${steps.length - 1}` : ''}` : '';
  }
  if (kind === 'tcp') {
    const tcp = config as TcpCheck | undefined;
    return tcp ? `${tcp.tls ? 'tls' : 'tcp'}://${tcp.host}:${tcp.port}` : '';
  }
  const dns = config as DnsCheck | undefined;
  return dns ? `${dns.type} ${dns.name}${dns.server ? ` @${dns.server}` : ''}` : '';
}
