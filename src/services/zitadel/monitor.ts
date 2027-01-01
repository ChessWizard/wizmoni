import { describeError } from '@/core/format/errors';
import { parsePrometheus } from '@/core/metrics/prometheus';
import type { ZitadelConfig, ZitadelSecret } from '@/core/resources/kinds';
import type { ZitadelApiReading, ZitadelCheck, ZitadelFailure, ZitadelPolicies, ZitadelSnapshot, ZitadelView } from '@/core/zitadel/derive';
import { isZitadelMetric } from '@/core/zitadel/derive';
import type { ZitadelEvent } from '@/core/zitadel/events';
import { parseEvents } from '@/core/zitadel/events';
import { hostPlatform } from '@/services/hosts/platform';
import type { ResourceRecord } from '@/services/resources/repo';
import type { ListAnswer } from './client';
import { ZitadelError, totalOf, zitadelApi, zitadelGet } from './client';

const EVENTS_MAX = 1_000;
const FIRST_WINDOW_MS = 5 * 60_000;
const LONGEST_WINDOW_MS = 15 * 60_000;
const COUNTS_EVERY_MS = 5 * 60_000;
const POLICIES_EVERY_MS = 30 * 60_000;

interface Kept {
  key: string;
  eventsTo: number | null;
  countsAt: number;
  counts: ZitadelApiReading['counts'];
  countErrors: ZitadelApiReading['errors'];
  instance: Pick<ZitadelApiReading, 'version' | 'instanceId' | 'name' | 'state' | 'domains'> | null;
  policies: ZitadelPolicies | null;
}

const store = globalThis as typeof globalThis & { __wizmoniZitadel?: Map<string, Kept> };
const memory = store.__wizmoniZitadel ?? new Map<string, Kept>();
store.__wizmoniZitadel = memory;

const NO_COUNTS: ZitadelApiReading['counts'] = { organizations: null, users: null, sessions: null, admins: null };

async function check(config: ZitadelConfig, secret: ZitadelSecret, path: string, valid: (body: string) => string | null): Promise<ZitadelCheck & { body: string }> {
  try {
    const answer = await zitadelGet(config, secret, path);
    const good = answer.status >= 200 && answer.status < 300;
    const problem = good ? valid(answer.body) : `${path} answered ${answer.status}`;
    return { ok: problem === null, latencyMs: answer.latencyMs, statusCode: answer.status, error: problem, certificate: answer.certificate, body: answer.body };
  } catch (error) {
    return { ok: false, latencyMs: null, statusCode: null, error: describeError(error), certificate: null, body: '' };
  }
}

function issuerOf(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { issuer?: unknown };
    return typeof parsed.issuer === 'string' ? parsed.issuer : null;
  } catch {
    return null;
  }
}

function time(value: string | undefined): number | null {
  const at = Date.parse(value ?? '');
  return Number.isFinite(at) && at > 0 ? at : null;
}

export async function searchEvents(config: ZitadelConfig, secret: ZitadelSecret, input: { since?: number; until?: number; types?: readonly string[]; aggregateTypes?: readonly string[]; aggregateId?: string; editorId?: string; owner?: string; limit: number }): Promise<ZitadelEvent[]> {
  const range = input.since !== undefined || input.until !== undefined ? { range: { ...(input.since !== undefined ? { since: new Date(input.since).toISOString() } : {}), ...(input.until !== undefined ? { until: new Date(input.until).toISOString() } : {}) } } : {};
  const answer = await zitadelApi<{ events?: unknown }>(config, secret, '/admin/v1/events/_search', {
    asc: false,
    limit: Math.min(EVENTS_MAX, Math.max(1, input.limit)),
    ...(input.types?.length ? { event_types: input.types.slice(0, 30) } : {}),
    ...(input.aggregateTypes?.length ? { aggregate_types: input.aggregateTypes.slice(0, 10) } : {}),
    ...(input.aggregateId ? { aggregate_id: input.aggregateId } : {}),
    ...(input.editorId ? { editor_user_id: input.editorId } : {}),
    ...(input.owner ? { resource_owner: input.owner } : {}),
    ...range,
  });
  return parseEvents(answer.events);
}

export async function listViews(config: ZitadelConfig, secret: ZitadelSecret): Promise<ZitadelView[]> {
  const answer = await zitadelApi<{ result?: { database?: string; viewName?: string; processedSequence?: string; eventTimestamp?: string; lastSuccessfulSpoolerRun?: string }[] }>(config, secret, '/admin/v1/views/_search', {});
  return (answer.result ?? []).map((view) => ({ database: view.database ?? '', name: view.viewName ?? '', sequence: Number(view.processedSequence ?? 0), eventAt: time(view.eventTimestamp), runAt: time(view.lastSuccessfulSpoolerRun) }));
}

export async function listFailures(config: ZitadelConfig, secret: ZitadelSecret): Promise<ZitadelFailure[]> {
  const answer = await zitadelApi<{ result?: { database?: string; viewName?: string; failedSequence?: string; failureCount?: string; errorMessage?: string; lastFailed?: string }[] }>(config, secret, '/admin/v1/failedevents/_search', {});
  return (answer.result ?? []).map((item) => ({ database: item.database ?? '', name: item.viewName ?? '', sequence: Number(item.failedSequence ?? 0), count: Number(item.failureCount ?? 0), message: item.errorMessage ?? '', lastAt: time(item.lastFailed) }));
}

interface InstanceAnswer {
  instance?: { id?: string; name?: string; state?: string; version?: string; domains?: { domain?: string; primary?: boolean }[] };
}

export async function instanceOf(config: ZitadelConfig, secret: ZitadelSecret): Promise<NonNullable<Kept['instance']>> {
  const { instance } = await zitadelApi<InstanceAnswer>(config, secret, '/admin/v1/instances/me');
  return {
    version: instance?.version || null,
    instanceId: instance?.id ?? null,
    name: instance?.name ?? null,
    state: instance?.state?.replace(/^STATE_/, '').toLowerCase() ?? null,
    domains: [...(instance?.domains ?? [])].sort((a, b) => Number(b.primary ?? false) - Number(a.primary ?? false)).map((item) => item.domain ?? '').filter(Boolean),
  };
}

export async function readPolicies(config: ZitadelConfig, secret: ZitadelSecret): Promise<ZitadelPolicies> {
  const policy = async (path: string) => zitadelApi<{ policy?: Record<string, unknown> }>(config, secret, path).catch(() => null);
  const provider = async (path: string, field: string): Promise<boolean | null> => {
    try {
      const answer = await zitadelApi<Record<string, unknown>>(config, secret, path);
      return Boolean(answer[field]);
    } catch (error) {
      return error instanceof ZitadelError && error.status === 404 ? false : null;
    }
  };
  const [login, lockout, complexity, age, security, email, smtp] = await Promise.all([
    policy('/admin/v1/policies/login'),
    policy('/admin/v1/policies/lockout'),
    policy('/admin/v1/policies/password/complexity'),
    policy('/admin/v1/policies/password/age'),
    policy('/admin/v1/policies/security'),
    provider('/admin/v1/email', 'config'),
    provider('/admin/v1/smtp', 'smtpConfig'),
  ]);
  const flag = (answer: typeof login, key: string) => (answer?.policy ? answer.policy[key] === true : null);
  const count = (answer: typeof login, key: string) => (answer?.policy ? Number(answer.policy[key] ?? 0) : null);
  return {
    at: Date.now(),
    forceMfa: login?.policy ? login.policy.forceMfa === true || login.policy.forceMfaLocalOnly === true : null,
    allowRegister: flag(login, 'allowRegister'),
    hidePasswordReset: flag(login, 'hidePasswordReset'),
    ignoreUnknownUsernames: flag(login, 'ignoreUnknownUsernames'),
    maxPasswordAttempts: count(lockout, 'maxPasswordAttempts'),
    minPasswordLength: count(complexity, 'minLength'),
    passwordAgeDays: count(age, 'maxAgeDays'),
    impersonation: flag(security, 'enableImpersonation'),
    smtp: email || smtp ? true : login?.policy && (email === false || smtp === false) ? false : null,
  };
}

export async function readCounts(config: ZitadelConfig, secret: ZitadelSecret): Promise<{ counts: ZitadelApiReading['counts']; errors: ZitadelApiReading['errors'] }> {
  const errors: ZitadelApiReading['errors'] = [];
  const query = { query: { limit: 1 } };
  const count = async (part: string, path: string) => {
    try {
      return totalOf(await zitadelApi<ListAnswer<unknown>>(config, secret, path, query));
    } catch (error) {
      errors.push({ part, error: describeError(error) });
      return null;
    }
  };
  const [organizations, users, sessions, admins] = await Promise.all([
    count('organizations', '/admin/v1/orgs/_search'),
    count('users', '/v2/users'),
    count('sessions', '/v2/sessions/search'),
    count('admins', '/admin/v1/members/_search'),
  ]);
  return { counts: { organizations, users, sessions, admins }, errors };
}

async function readApi(resourceId: string, config: ZitadelConfig, secret: ZitadelSecret, now: number): Promise<{ api: ZitadelApiReading | null; error: string | null }> {
  if (!secret.token) return { api: null, error: null };
  const key = `${config.url}|${config.internalUrl}|${secret.token.length}`;
  const found = memory.get(resourceId);
  const kept: Kept = found && found.key === key ? found : { key, eventsTo: null, countsAt: 0, counts: NO_COUNTS, countErrors: [], instance: null, policies: null };
  memory.set(resourceId, kept);
  const errors: ZitadelApiReading['errors'] = [];
  const part = async <T>(name: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      errors.push({ part: name, error: describeError(error) });
      return null;
    }
  };
  const countsDue = now - kept.countsAt >= COUNTS_EVERY_MS;
  const from = kept.eventsTo !== null && now - kept.eventsTo <= LONGEST_WINDOW_MS && kept.eventsTo < now ? kept.eventsTo : now - FIRST_WINDOW_MS;
  const remembered = kept.instance !== null && !countsDue;
  const [instance, events, views, failures, counts, policies] = await Promise.all([
    remembered ? Promise.resolve(kept.instance) : part('instance', () => instanceOf(config, secret)),
    part('events', () => searchEvents(config, secret, { since: from, until: now, limit: EVENTS_MAX })),
    part('views', () => listViews(config, secret)),
    part('failures', () => listFailures(config, secret)),
    countsDue ? readCounts(config, secret) : Promise.resolve(null),
    kept.policies && now - kept.policies.at < POLICIES_EVERY_MS ? Promise.resolve(kept.policies) : readPolicies(config, secret),
  ]);
  if (instance) kept.instance = instance;
  if (events) kept.eventsTo = now;
  if (counts) {
    kept.counts = counts.counts;
    kept.countErrors = counts.errors;
    kept.countsAt = now;
  }
  kept.policies = policies;
  const known = kept.instance ?? { version: null, instanceId: null, name: null, state: null, domains: [] };
  const nothing = (remembered || !instance) && !events && !views && !failures;
  return {
    api: { ...known, events: events ? { from, to: now, items: events, truncated: events.length >= EVENTS_MAX } : null, views, failures, counts: kept.counts, policies, errors: [...errors, ...kept.countErrors] },
    error: nothing ? (errors[0]?.error ?? null) : null,
  };
}

export async function readZitadel(resource: Pick<ResourceRecord, 'id' | 'config' | 'credentialId'>, secret: ZitadelSecret): Promise<ZitadelSnapshot> {
  const config = resource.config as ZitadelConfig;
  const at = Date.now();
  const own = config.hosting === 'self_hosted';
  const [discovery, ready, metrics, platform, api] = await Promise.all([
    check(config, secret, '/.well-known/openid-configuration', (body) => (issuerOf(body) ? null : 'The discovery document has no issuer.')),
    own ? check(config, secret, '/debug/ready', () => null) : Promise.resolve(null),
    own && config.metrics
      ? zitadelGet(config, secret, '/debug/metrics').then(
          (answer) => (answer.status === 200 ? { samples: parsePrometheus(answer.body, isZitadelMetric), error: null } : { samples: null, error: `/debug/metrics answered ${answer.status}` }),
          (error: unknown) => ({ samples: null, error: describeError(error) }),
        )
      : Promise.resolve({ samples: null, error: null }),
    hostPlatform('zitadel', config, resource.credentialId, secret),
    readApi(resource.id, config, secret, at),
  ]);
  const { body, ...rest } = discovery;
  return {
    at,
    issuer: issuerOf(body),
    discovery: rest,
    ready: ready ? { ok: ready.ok, latencyMs: ready.latencyMs, statusCode: ready.statusCode, error: ready.error, certificate: ready.certificate } : null,
    metrics: metrics.samples,
    metricsError: metrics.error,
    api: api.api,
    apiError: api.error,
    platform,
  };
}
