import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flattenZitadel } from '@/core/metrics/flatten';
import { parsePrometheus } from '@/core/metrics/prometheus';
import { zitadelConfigSchema } from '@/core/resources/kinds';
import { evaluateRules, RULES } from '@/core/rules/catalog';
import type { HistoryFrame } from '@/core/rules/types';
import type { ZitadelApiReading, ZitadelSnapshot } from '@/core/zitadel/derive';
import { deriveZitadel, isZitadelMetric, zitadelAdvice } from '@/core/zitadel/derive';
import { countEvents, eventIp, groupOfEvent, MASKED_VALUE, parseEvents } from '@/core/zitadel/events';
import { zitadelQuery } from '@/services/explorer/zitadel';
import { ZitadelError, zitadelApi, zitadelExport, zitadelRpc } from '@/services/zitadel/client';
import { appOf, searchEventPages } from '@/services/zitadel/directory';
import { readCounts, readPolicies, readZitadel } from '@/services/zitadel/monitor';
import { instanceSettings } from '@/services/zitadel/settings';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const T0 = Date.UTC(2026, 11, 10, 10, 0, 0);

interface Seen {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

type Handler = (request: IncomingMessage, response: ServerResponse, body: string) => void;

let server: Server;
let base = '';
let seen: Seen[] = [];
let routes: Record<string, Handler> = {};

const json =
  (value: unknown, status = 200): Handler =>
  (_request, response) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(typeof value === 'string' ? value : JSON.stringify(value));
  };

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const path = request.url ?? '';
      seen.push({ method: request.method ?? '', path, headers: request.headers, body });
      const route = routes[path];
      if (route) route(request, response, body);
      else json({ message: 'Not Found' }, 404)(request, response, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  seen = [];
  routes = {};
});

const direct = (patch: Record<string, unknown> = {}) => zitadelConfigSchema.parse({ url: base, timeoutMs: 3000, ...patch });
const secret = { token: 'pat-test' };

function rawEvent(type: string, extra: Record<string, unknown> = {}) {
  return { type: { type, localized: { localizedMessage: `about ${type}` } }, creationDate: '2026-12-10T09:59:00Z', sequence: '7', aggregate: { id: 'u1', type: { type: 'user' }, resourceOwner: 'org1' }, editor: { userId: 'e1', displayName: 'Wizard' }, ...extra };
}

describe('zitadel events', () => {
  it('parses API events, taking the type, object and editor from their nested shapes', () => {
    const [event] = parseEvents([rawEvent('user.human.password.check.failed', { payload: { userAgent: { ip: '10.0.0.9' } } })]);
    expect(event).toMatchObject({ type: 'user.human.password.check.failed', label: 'about user.human.password.check.failed', aggregateType: 'user', aggregateId: 'u1', owner: 'org1', editorId: 'e1', editorName: 'Wizard', sequence: 7, at: T0 - 60_000 });
    expect(eventIp(event)).toBe('10.0.0.9');
  });

  it('drops rows without a type or a date and survives a missing list', () => {
    expect(parseEvents(undefined)).toEqual([]);
    expect(parseEvents({ events: [] })).toEqual([]);
    expect(parseEvents([rawEvent('user.locked', { creationDate: undefined }), { creationDate: '2026-12-10T09:00:00Z' }])).toEqual([]);
  });

  it('masks secrets in payloads at any depth and keeps the rest', () => {
    const [event] = parseEvents([rawEvent('user.machine.secret.set', { payload: { hashedSecret: 'sekrit-hash', nested: [{ clientSecret: 'sekrit-client', name: 'shop' }], privateKey: { d: 'sekrit-key' } } })]);
    expect(JSON.stringify(event.payload)).not.toContain('sekrit');
    expect(event.payload).toMatchObject({ hashedSecret: MASKED_VALUE, nested: [{ clientSecret: MASKED_VALUE, name: 'shop' }] });
  });

  it('counts password checks as logins and second factor checks as MFA failures', () => {
    const counts = countEvents(
      parseEvents(
        [
          'user.human.password.check.succeeded',
          'user.human.externallogin.check.succeeded',
          'user.human.passwordless.token.check.succeeded',
          'session.intent.checked',
          'user.human.password.check.failed',
          'user.human.passwordless.token.check.failed',
          'user.human.mfa.otp.check.failed',
          'user.human.mfa.otp.sms.check.failed',
          'user.human.mfa.u2f.token.check.failed',
          'user.human.mfa.otp.check.succeeded',
          'user.locked',
          'oidc_session.added',
        ].map((type) => rawEvent(type)),
      ),
    );
    expect(counts).toEqual({ loginOk: 4, loginFailed: 2, mfaFailed: 3, other: 1, locked: 1, sessions: 1 });
  });

  it('puts credential, role and policy changes in their groups', () => {
    expect(['user.pat.added', 'user.human.password.changed', 'user.human.mfa.otp.added'].map(groupOfEvent)).toEqual(['credentials', 'credentials', 'credentials']);
    expect(['instance.member.added', 'org.member.changed', 'user.grant.added'].map(groupOfEvent)).toEqual(['roles', 'roles', 'roles']);
    expect(['instance.policy.security.set', 'org.idp.added'].map(groupOfEvent)).toEqual(['policy', 'policy']);
    expect(groupOfEvent('project.application.added')).toBe('other');
  });
});

const check = (patch: Partial<ZitadelSnapshot['discovery']> = {}) => ({ ok: true, latencyMs: 12, statusCode: 200, error: null, certificate: null, ...patch });

function apiReading(patch: Partial<ZitadelApiReading> = {}): ZitadelApiReading {
  return { version: 'v4.1.0', instanceId: 'i1', name: 'acme', state: 'running', domains: ['auth.acme.test'], events: null, views: null, failures: null, counts: { organizations: null, users: null, sessions: null, admins: null }, policies: null, errors: [], ...patch };
}

function metrics(values: { started?: number; requests: number; ok: number; bad: number; processed: number; lagSum: number; lagCount: number }) {
  return parsePrometheus(
    [
      `process_start_time_seconds ${values.started ?? 1000}`,
      `http_server_request_count_total{uri="/a"} ${values.requests}`,
      `http_server_return_code_counter_total{return_code="200"} ${values.ok}`,
      `http_server_return_code_counter_total{return_code="503"} ${values.bad}`,
      `projection_events_processed_total{projection="projections.users",success="true"} ${values.processed}`,
      `projection_state_latency_seconds_sum{projection="projections.users"} ${values.lagSum}`,
      `projection_state_latency_seconds_count{projection="projections.users"} ${values.lagCount}`,
      'zitadel_database_pool_acquired_conns 8',
      'zitadel_database_pool_max_conns 10',
    ].join('\n'),
    isZitadelMetric,
  );
}

function snapshot(at: number, patch: Partial<ZitadelSnapshot> = {}): ZitadelSnapshot {
  return { at, issuer: 'https://auth.acme.test', discovery: check(), ready: check(), metrics: null, metricsError: null, api: null, apiError: null, platform: null, ...patch };
}

const rolling = { p50: null, p95: null, p99: null, samples: 0 };
const config = zitadelConfigSchema.parse({ url: 'https://auth.acme.test' });
const first = { requests: 100, ok: 90, bad: 10, processed: 1000, lagSum: 50, lagCount: 10 };

describe('zitadel derive', () => {
  const one = deriveZitadel(config, true, snapshot(T0, { metrics: metrics(first) }), null, rolling);

  it('gives no rate, share or lag from a single reading', () => {
    expect(one.derived.traffic).toMatchObject({ requestRate: null, errorShare: null, p50: null, p95: null, meanMs: null });
    expect(one.derived.projections).toMatchObject({ maxLagSec: null, slowest: null, failed: null, failedTotal: null });
    expect(one.derived.pool).toMatchObject({ used: 8, max: 10, share: 0.8, idle: null, waitsRate: null });
    expect(one.derived.process.cpuPct).toBeNull();
    expect(one.derived.events).toBeNull();
  });

  it('takes rates, error share and projection lag from the change between two readings', () => {
    const two = deriveZitadel(config, true, snapshot(T0 + 60_000, { metrics: metrics({ requests: 220, ok: 180, bad: 40, processed: 1120, lagSum: 650, lagCount: 15 }) }), one.counters, rolling);
    expect(two.derived.traffic.requestRate).toBe(2);
    expect(two.derived.traffic.errorShare).toBeCloseTo(0.25);
    expect(two.derived.projections.items[0]).toMatchObject({ name: 'projections.users', processedRate: 2, lagSec: 120 });
    expect(two.derived.projections).toMatchObject({ maxLagSec: 120, slowest: 'projections.users' });
  });

  it('gives no rate across a restart', () => {
    const two = deriveZitadel(config, true, snapshot(T0 + 60_000, { metrics: metrics({ ...first, requests: 500, started: 2000 }) }), one.counters, rolling);
    expect(two.derived.traffic.requestRate).toBeNull();
    expect(two.derived.projections.maxLagSec).toBeNull();
  });

  it('keeps the previous counters over a reading whose metrics failed', () => {
    const gap = deriveZitadel(config, true, snapshot(T0 + 60_000, { metricsError: '/debug/metrics answered 500' }), one.counters, rolling);
    expect(gap.counters).toBe(one.counters);
    expect(gap.derived.pool).toMatchObject({ used: null, max: null, share: null });
    expect(gap.derived.metrics).toEqual({ read: false, error: '/debug/metrics answered 500' });
  });

  it('keeps only failed events of the last day and leaves unread parts null', () => {
    const failure = (name: string, lastAt: number) => ({ database: 'db', name, sequence: 1, count: 2, message: 'boom', lastAt });
    const out = deriveZitadel(config, true, snapshot(T0, { api: apiReading({ failures: [failure('new', T0 - 3_600_000), failure('old', T0 - 30 * 3_600_000)] }) }), null, rolling).derived;
    expect(out.projections).toMatchObject({ failed: 1, failedTotal: 2 });
    expect(out.counts).toEqual({ organizations: null, users: null, sessions: null, admins: null });
    const none = deriveZitadel(config, false, snapshot(T0), null, rolling).derived;
    expect(none).toMatchObject({ version: null, policies: null, events: null, instance: { id: null, domains: [] } });
    expect(none.projections.failed).toBeNull();
  });

  it('works out the login failure share, and leaves it null with no login', () => {
    const events = (types: string[]) => ({ from: T0 - 60_000, to: T0, truncated: false, items: parseEvents(types.map((type) => rawEvent(type))) });
    const read = (types: string[]) => deriveZitadel(config, true, snapshot(T0, { api: apiReading({ events: events(types) }) }), null, rolling).derived.events;
    expect(read(['user.human.password.check.failed', 'user.human.password.check.succeeded', 'user.human.password.check.succeeded', 'user.human.password.check.succeeded'])).toMatchObject({ loginFailShare: 0.25, windowSec: 60 });
    expect(read(['user.added'])?.loginFailShare).toBeNull();
  });

  it('does not count an unlocked or reactivated account as a locked one', () => {
    const items = parseEvents(['user.unlocked', 'user.reactivated'].map((type) => rawEvent(type)));
    const derived = deriveZitadel(config, true, snapshot(T0, { api: apiReading({ events: { from: T0 - 60_000, to: T0, truncated: false, items } }) }), null, rolling).derived;
    expect(flattenZitadel(derived)['zt.locked']).toBe(0);
  });

  it('advises only on what was read', () => {
    const counts = { organizations: 1, users: 1, sessions: 1, admins: null };
    const empty = { at: T0, forceMfa: null, allowRegister: null, hidePasswordReset: null, ignoreUnknownUsernames: null, maxPasswordAttempts: null, minPasswordLength: null, passwordAgeDays: null, impersonation: null, smtp: null };
    expect(zitadelAdvice({ counts, policies: empty })).toEqual([]);
    expect(zitadelAdvice({ counts: { ...counts, admins: 6 }, policies: { ...empty, forceMfa: false, maxPasswordAttempts: 0, minPasswordLength: 6, smtp: false } }).map((item) => item.id)).toEqual(['mfa', 'lockout', 'passwordLength', 'smtp', 'admins']);
  });
});

describe('zitadel client', () => {
  it('sends the public host name to an internal address', async () => {
    routes['/admin/v1/instances/me'] = json({ instance: { id: 'i1' } });
    const inside = zitadelConfigSchema.parse({ url: 'https://auth.acme.test', internalUrl: base });
    await zitadelApi(inside, secret, '/admin/v1/instances/me');
    expect(seen[0].headers).toMatchObject({ host: 'auth.acme.test', 'x-zitadel-instance-host': 'auth.acme.test', 'x-forwarded-proto': 'https', authorization: 'Bearer pat-test' });
  });

  it('adds no forwarding headers when the address is called directly', async () => {
    routes['/x'] = json({});
    await zitadelApi(direct(), secret, '/x');
    expect(seen[0].headers['x-zitadel-instance-host']).toBeUndefined();
    expect(seen[0].headers.host).toBe(new URL(base).host);
  });

  it.each([
    [401, 'Errors.Token.Invalid'],
    [403, 'No matching permissions found'],
  ])('turns %i into an error with the status and ZITADEL’s reason', async (status, message) => {
    routes['/admin/v1/orgs/_search'] = json({ code: 16, message }, status);
    const failed = await zitadelApi(direct(), secret, '/admin/v1/orgs/_search', {}).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(ZitadelError);
    expect(failed).toMatchObject({ status, message: `/admin/v1/orgs/_search answered ${status}: ${message}` });
    expect((failed as Error).message).not.toContain('pat-test');
  });

  it('calls nothing without a token, and names a missing v2 service as a version problem', async () => {
    await expect(zitadelApi(direct(), {}, '/x')).rejects.toThrow('zitadel.error.token');
    expect(seen).toHaveLength(0);
    await expect(zitadelRpc(direct(), secret, 'zitadel.project.v2.ProjectService/ListProjects', {})).rejects.toThrow('zitadel.error.version');
  });

  it('shortens a non JSON error page', async () => {
    routes['/x'] = json(`<html>\n  ${'bad upstream '.repeat(100)}</html>`, 502);
    const failed = (await zitadelApi(direct(), secret, '/x').catch((error: unknown) => error)) as Error;
    expect(failed.message.length).toBeLessThan(200);
    expect(failed.message).toContain('/x answered 502: <html> bad upstream');
  });
});

describe('zitadel export', () => {
  const wanted = { organizations: ['org1'], passwords: true, otp: false };
  const inFolder = async <T>(work: (file: string) => Promise<T>) => {
    const folder = await mkdtemp(join(tmpdir(), 'zt-export-'));
    try {
      return await work(join(folder, 'export.json'));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };

  it('writes an import file holding everything ZITADEL answered', async () => {
    const answer = { orgs: [{ orgId: 'org1', humanUsers: [{ userId: 'u1', user: { hashedPassword: { value: '$2a$hash' } } }] }] };
    routes['/admin/v1/export'] = json(answer);
    await inFolder(async (file) => {
      const out = await zitadelExport(direct(), secret, wanted, file);
      const text = await readFile(file, 'utf8');
      expect(JSON.parse(text)).toEqual({ dataOrgs: answer, timeout: '1800s' });
      expect(out.bytes).toBe(Buffer.byteLength(text));
    });
    expect(JSON.parse(seen[0].body)).toEqual({ orgIds: ['org1'], withPasswords: true, withOtp: false, responseOutput: true, timeout: '1800s' });
  });

  it('reports a refused export with ZITADEL’s reason and writes no file', async () => {
    routes['/admin/v1/export'] = json({ message: 'missing iam.write' }, 403);
    await inFolder(async (file) => {
      await expect(zitadelExport(direct(), secret, wanted, file)).rejects.toMatchObject({ status: 403, message: '/admin/v1/export answered 403: missing iam.write' });
      await expect(readFile(file)).rejects.toThrow();
    });
  });

  it('fails on an answer that is cut off', async () => {
    routes['/admin/v1/export'] = (_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{"orgs":[{"orgId":', () => setTimeout(() => response.socket?.destroy(), 20));
    };
    await inFolder(async (file) => {
      await expect(zitadelExport(direct(), secret, wanted, file)).rejects.toThrow();
    });
  });
});

describe('zitadel reading', () => {
  it('leaves refused counts null and names the part', async () => {
    routes['/admin/v1/orgs/_search'] = json({ details: { totalResult: '3' } });
    routes['/v2/users'] = json({ details: {} });
    routes['/v2/sessions/search'] = json({ message: 'denied' }, 403);
    routes['/admin/v1/members/_search'] = json({ details: { totalResult: '2' } });
    const out = await readCounts(direct(), secret);
    expect(out.counts).toEqual({ organizations: 3, users: 0, sessions: null, admins: 2 });
    expect(out.errors).toEqual([{ part: 'sessions', error: '/v2/sessions/search answered 403: denied' }]);
  });

  it('leaves refused policies null and reads string numbers', async () => {
    routes['/admin/v1/policies/login'] = json({ policy: { forceMfaLocalOnly: true, allowRegister: true } });
    routes['/admin/v1/policies/lockout'] = json({ policy: { maxPasswordAttempts: '5' } });
    routes['/admin/v1/policies/password/complexity'] = json({ message: 'denied' }, 403);
    const out = await readPolicies(direct(), secret);
    expect(out).toMatchObject({ forceMfa: true, allowRegister: true, ignoreUnknownUsernames: false, maxPasswordAttempts: 5, minPasswordLength: null, passwordAgeDays: null, impersonation: null });
  });

  it('knows a missing mail provider from one it may not read', async () => {
    routes['/admin/v1/policies/login'] = json({ policy: { forceMfa: true } });
    routes['/admin/v1/email'] = json({ code: 5, message: 'Errors.SMTPConfig.NotFound' }, 404);
    routes['/admin/v1/smtp'] = json({ code: 5, message: 'Errors.SMTPConfig.NotFound' }, 404);
    expect((await readPolicies(direct(), secret)).smtp).toBe(false);
    routes['/admin/v1/email'] = json({ config: { id: '1', state: 'EMAIL_PROVIDER_ACTIVE' } });
    expect((await readPolicies(direct(), secret)).smtp).toBe(true);
    routes['/admin/v1/email'] = json({ message: 'denied' }, 403);
    routes['/admin/v1/smtp'] = json({ message: 'denied' }, 403);
    expect((await readPolicies(direct(), secret)).smtp).toBeNull();
  });

  const resource = (id: string, patch: Record<string, unknown> = {}) => ({ id, credentialId: null, config: direct(patch) });

  it('reads an instance with a refused token as up, with the reason and no invented values', async () => {
    routes['/.well-known/openid-configuration'] = json({ issuer: base });
    routes['/debug/ready'] = json('ok');
    routes['/debug/metrics'] = json('no', 404);
    for (const path of ['/admin/v1/instances/me', '/admin/v1/events/_search', '/admin/v1/views/_search', '/admin/v1/failedevents/_search']) routes[path] = json({ message: 'Errors.Token.Invalid' }, 401);
    const out = await readZitadel(resource('zt-refused'), secret);
    expect(out.discovery.ok).toBe(true);
    expect(out.metrics).toBeNull();
    expect(out.metricsError).toBe('/debug/metrics answered 404');
    expect(out.apiError).toContain('401');
    expect(out.api).toMatchObject({ version: null, events: null, views: null, failures: null, counts: { organizations: null, users: null, sessions: null, admins: null } });
    for (const call of seen.filter((item) => item.path.startsWith('/.well-known') || item.path.startsWith('/debug'))) expect(call.headers.authorization).toBeUndefined();
  });

  it('asks only discovery of a cloud instance without a token', async () => {
    routes['/.well-known/openid-configuration'] = json({});
    const out = await readZitadel(resource('zt-cloud', { hosting: 'cloud' }), {});
    expect(seen.map((item) => item.path)).toEqual(['/.well-known/openid-configuration']);
    expect(out).toMatchObject({ api: null, apiError: null, ready: null, metrics: null, discovery: { ok: false, error: 'The discovery document has no issuer.' } });
  });

  it('reads instance, views and failed events from the API shapes', async () => {
    routes['/.well-known/openid-configuration'] = json({ issuer: base });
    routes['/admin/v1/instances/me'] = json({ instance: { id: 'i1', name: 'acme', state: 'STATE_RUNNING', version: 'v4.1.0', domains: [{ domain: 'b.acme.test' }, { domain: 'a.acme.test', primary: true }] } });
    routes['/admin/v1/events/_search'] = json({ events: [rawEvent('user.human.password.check.failed')] });
    routes['/admin/v1/views/_search'] = json({ result: [{ database: 'db', viewName: 'projections.users', processedSequence: '42', eventTimestamp: '2026-12-10T09:00:00Z' }] });
    routes['/admin/v1/failedevents/_search'] = json({ result: [{ database: 'db', viewName: 'projections.users', failedSequence: '9', failureCount: '3', errorMessage: 'boom', lastFailed: '2026-12-10T08:00:00Z' }] });
    const out = await readZitadel(resource('zt-good', { hosting: 'cloud' }), secret);
    expect(out.apiError).toBeNull();
    expect(out.api).toMatchObject({ state: 'running', domains: ['a.acme.test', 'b.acme.test'], views: [{ name: 'projections.users', sequence: 42, runAt: null }], failures: [{ name: 'projections.users', sequence: 9, count: 3, message: 'boom' }] });
    expect(out.api?.events?.items).toHaveLength(1);
  });

  it('keeps reading the other instance settings when one part is refused', async () => {
    const paths = ['/admin/v1/instances/me', '/admin/v1/policies/login', '/admin/v1/policies/password/complexity', '/v2/features/instance'];
    for (const path of paths) routes[path] = json({ details: { sequence: '1' }, value: 1 });
    routes['/admin/v1/policies/lockout'] = json({ message: 'denied' }, 403);
    routes['/admin/v1/idps/templates/_search'] = json({ result: [{ name: 'google', config: { google: { clientId: 'cid', clientSecret: 'sekrit-idp' } } }] });
    const out = await instanceSettings(direct(), secret);
    expect(out.unreadable.lockoutPolicy).toContain('403');
    expect(out.settings.securityPolicy).toBeUndefined();
    expect(out.settings.instance).toEqual({ value: 1 });
    expect(out.settings.features).toEqual({ value: 1 });
    expect(JSON.stringify(out)).not.toContain('sekrit');
    expect(JSON.stringify(out.settings.identityProviders)).toContain('cid');
  });

  it('keeps the policy values that only look like secrets by their name', async () => {
    routes['/admin/v1/policies/lockout'] = json({ policy: { maxPasswordAttempts: '5' } });
    routes['/admin/v1/policies/login'] = json({ policy: { passwordlessType: 'PASSWORDLESS_TYPE_ALLOWED', passwordCheckLifetime: '864000s' } });
    const out = await instanceSettings(direct(), secret);
    expect(out.settings.lockoutPolicy).toEqual({ policy: { maxPasswordAttempts: '5' } });
    expect(out.settings.loginPolicy).toEqual({ policy: { passwordlessType: 'PASSWORDLESS_TYPE_ALLOWED', passwordCheckLifetime: '864000s' } });
  });

  it('pages through events until the limit without repeating the overlapping one', async () => {
    const all = Array.from({ length: 1500 }, (_item, index) => rawEvent('user.locked', { sequence: String(1500 - index), creationDate: new Date(T0 - index * 1000).toISOString() }));
    routes['/admin/v1/events/_search'] = (request, response, body) => {
      const query = JSON.parse(body) as { limit: number; range?: { until?: string } };
      const until = query.range?.until ? Date.parse(query.range.until) : Infinity;
      json({ events: all.filter((event) => Date.parse(event.creationDate) <= until).slice(0, query.limit) })(request, response, body);
    };
    const whole = await searchEventPages(direct(), secret, {}, 5000);
    expect(whole).toMatchObject({ truncated: false });
    expect(whole.events).toHaveLength(1500);
    const cut = await searchEventPages(direct(), secret, {}, 1200);
    expect(cut.truncated).toBe(true);
    expect(cut.events).toHaveLength(1200);
  });
});

describe('zitadel explorer', () => {
  const target = () => ({ config: direct(), secret }) as unknown as Parameters<typeof zitadelQuery>[1];

  it('never answers a client secret for applications', async () => {
    const raw = { applicationId: 'a1', name: 'shop', state: 'APPLICATION_STATE_ACTIVE', oidcConfiguration: { clientId: 'cid', clientSecret: 'sekrit', redirectUris: ['http://shop.acme.test/cb', 'http://localhost:3000/*'], grantTypes: ['OIDC_GRANT_TYPE_IMPLICIT'] } };
    routes['/zitadel.application.v2.ApplicationService/ListApplications'] = json({ applications: [raw] });
    const out = await zitadelQuery('zt.apps', target(), {});
    expect(JSON.stringify(out)).not.toContain('sekrit');
    expect(JSON.stringify(appOf(raw as Parameters<typeof appOf>[0]))).not.toContain('sekrit');
    expect(out).toMatchObject({ rows: [{ client_id: 'cid', state: 'active', auth_method: 'basic', problems: 'http_redirect, wildcard_redirect, implicit_flow' }] });
  });

  it('never answers provider secrets or the mail password', async () => {
    routes['/admin/v1/idps/templates/_search'] = json({ result: [{ id: 'p1', name: 'acme', type: 'PROVIDER_TYPE_OIDC', config: { oidc: { issuer: 'https://idp.acme.test', clientSecret: 'sekrit' }, options: { isAutoCreation: true } } }] });
    routes['/admin/v1/smtp'] = json({ smtpConfig: { host: 'mail.acme.test:587', password: 'sekrit', tls: true } });
    const providers = await zitadelQuery('zt.idps', target(), {});
    expect(providers).toMatchObject({ rows: [{ type: 'oidc', address: 'https://idp.acme.test', auto_creation: true, auto_update: false }] });
    const policies = await zitadelQuery('zt.policies', target(), {});
    expect(JSON.stringify([providers, policies])).not.toContain('sekrit');
    expect(policies).toMatchObject({ value: { smtp: { host: 'mail.acme.test:587', tls: true }, lockout: { error: expect.stringContaining('404') } } });
  });

  it('sums sign-ins per user', async () => {
    const at = (type: string, sequence: number, ip: string) => rawEvent(type, { sequence, payload: { ip } });
    routes['/admin/v1/events/_search'] = json({ events: [at('user.human.password.check.failed', 3, '10.0.0.1'), at('user.human.password.check.failed', 2, '10.0.0.2'), at('user.locked', 4, ''), at('user.human.password.check.succeeded', 1, '10.0.0.1')] });
    routes['/v2/users'] = json({ result: [{ userId: 'u1', preferredLoginName: 'wizard@acme.test', state: 'USER_STATE_LOCKED', human: {} }] });
    const out = await zitadelQuery('zt.login_users', target(), {});
    expect(out).toMatchObject({ rows: [{ user: 'wizard@acme.test', state: 'locked', failed: 2, ok: 1, locked: 1 }] });
    expect((out as unknown as { rows: { ips: string }[] }).rows[0].ips.split(' ').sort()).toEqual(['10.0.0.1', '10.0.0.2']);
  });
});

describe('zitadel rules', () => {
  const run = (derived: ReturnType<typeof deriveZitadel>['derived'], history: HistoryFrame[] = []) => evaluateRules({ now: T0, resource: { id: 'zt-1', name: 'acme', kind: 'zitadel', config }, derived, error: null, history }, {});
  const keys = (hits: ReturnType<typeof run>) => hits.map((hit) => `${hit.ruleKey}:${hit.severity}`);
  const frames = (values: Record<string, number>, count = 6): HistoryFrame[] => Array.from({ length: count }, (_item, index) => ({ at: T0 - (count - index) * 30_000, values }));
  const healthy = () => deriveZitadel(config, true, snapshot(T0, { api: apiReading() }), null, rolling).derived;

  it('raises nothing on a healthy instance', () => {
    expect(keys(run(healthy()))).toEqual([]);
  });

  it('raises on lag, a full pool, failed events and failing logins', () => {
    const derived = deriveZitadel(config, true, snapshot(T0, { api: apiReading({ events: { from: T0 - 60_000, to: T0, items: [], truncated: false }, failures: [{ database: 'db', name: 'projections.users', sequence: 1, count: 5, message: 'boom\nstack', lastAt: T0 - 1000 }] }) }), null, rolling).derived;
    const hits = run(derived, frames({ 'zt.projection_lag_sec': 700, 'zt.pool_pct': 96, 'zt.logins_failed': 40, 'zt.logins': 1 }));
    expect(keys(hits)).toEqual(expect.arrayContaining(['zitadel.projections.behind:CRIT', 'zitadel.pool.exhausted:CRIT', 'zitadel.projections.failed:WARN', 'zitadel.logins.failing:CRIT']));
    expect(hits.find((hit) => hit.ruleKey === 'zitadel.projections.failed')?.params).toMatchObject({ count: 1, skipped: 1, error: 'boom' });
  });

  it('says when the API is refused and when the instance is not ready', () => {
    const derived = deriveZitadel(config, true, snapshot(T0, { ready: check({ ok: false, statusCode: 500, error: '/debug/ready answered 500' }), api: apiReading({ errors: [{ part: 'events', error: '/admin/v1/events/_search answered 403' }] }) }), null, rolling).derived;
    expect(keys(run(derived))).toEqual(expect.arrayContaining(['zitadel.ready.failing:WARN', 'zitadel.api.unreadable:WARN']));
  });

  it('has every rule text in both languages', () => {
    const rules = RULES.filter((rule) => rule.appliesTo === 'zitadel');
    expect(rules.length).toBeGreaterThan(10);
    const wanted = rules.flatMap((rule) => ['title', 'message', 'about', ...Array.from({ length: rule.fixes }, (_item, index) => `fix.${index + 1}`)].map((part) => `rule.${rule.key}.${part}`));
    for (const messages of [en, tr] as Record<string, string>[]) expect(wanted.filter((key) => !messages[key])).toEqual([]);
  });
});
