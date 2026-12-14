import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SpanRecord } from '@/core/traces/otlp';
import type { prisma as Client } from '@/services/db/client';
import type * as ChecksModule from '@/services/checks/manage';
import type * as DeploysModule from '@/services/deploys/record';
import type * as TokensModule from '@/services/ingest/tokens';
import type * as SuppressModule from '@/services/incidents/suppress';
import type * as MetricsModule from '@/services/metrics/store';
import type * as SloEvaluateModule from '@/services/slo/evaluate';
import type * as SloManageModule from '@/services/slo/manage';
import type * as TraceIngestModule from '@/services/traces/ingest';
import type * as TraceReadModule from '@/services/traces/read';
import type * as TraceSettingsModule from '@/services/traces/settings';
import type * as TraceStoreModule from '@/services/traces/store';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const MIN = 60_000;
const DAY = 86_400_000;

type Handler = (request: Request) => Promise<Response>;

describe.skipIf(!url)('observability on PostgreSQL', () => {
  let prisma: typeof Client;
  let checks: typeof ChecksModule;
  let deploys: typeof DeploysModule;
  let tokens: typeof TokensModule;
  let suppress: typeof SuppressModule;
  let metrics: typeof MetricsModule;
  let evaluate: typeof SloEvaluateModule;
  let slos: typeof SloManageModule;
  let ingest: typeof TraceIngestModule;
  let read: typeof TraceReadModule;
  let traceConfig: typeof TraceSettingsModule;
  let store: typeof TraceStoreModule;
  let postTraces: Handler;
  let postDeploys: Handler;
  let server: http.Server | null = null;
  let base = '';
  let healthy = true;
  let projectId = '';
  let apiId = '';
  const suffix = Math.random().toString(36).slice(2, 8);
  const slug = `observe-pg-${suffix}`;
  const originalSecret = process.env.AUTH_SECRET;
  const seen: { path: string; authorization: string }[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.ANTHROPIC_API_KEY = '';
    process.env.AUTH_SECRET = 'observability-test-secret-long-enough-for-wizmoni';
    ({ prisma } = await import('@/services/db/client'));
    await import('@/services/incidents/manager');
    deploys = await import('@/services/deploys/record');
    suppress = await import('@/services/incidents/suppress');
    checks = await import('@/services/checks/manage');
    tokens = await import('@/services/ingest/tokens');
    metrics = await import('@/services/metrics/store');
    evaluate = await import('@/services/slo/evaluate');
    slos = await import('@/services/slo/manage');
    ingest = await import('@/services/traces/ingest');
    read = await import('@/services/traces/read');
    traceConfig = await import('@/services/traces/settings');
    store = await import('@/services/traces/store');
    postTraces = (await import('@/app/api/otlp/v1/traces/route')).POST;
    postDeploys = (await import('@/app/api/ingest/deploys/route')).POST;
    const { saveIncidentSettings } = await import('@/services/incidents/settings');
    const { mailConfigured } = await import('@/services/mail/settings');
    const { anthropicKey } = await import('@/services/settings/settings');
    expect(await mailConfigured()).toBe(false);
    expect((await anthropicKey()).key).toBeNull();

    server = http.createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        seen.push({ path: request.url ?? '', authorization: String(request.headers.authorization ?? '') });
        const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
          response.writeHead(status, { 'content-type': 'application/json', ...headers });
          response.end(payload === null ? '' : JSON.stringify(payload));
        };
        if (request.url === '/login' && request.method === 'POST') {
          const parsed = JSON.parse(body || '{}') as { user?: string };
          return parsed.user === 'alice' ? send(200, { token: 'tok-123' }) : send(401, { error: 'who are you' });
        }
        if (request.url === '/items') {
          if (!healthy) return send(503, { error: 'down' });
          return request.headers.authorization === 'Bearer tok-123' ? send(200, { items: [{ id: 1 }] }) : send(401, { error: 'no token' });
        }
        if (request.url === '/old') return send(301, null, { location: '/health' });
        if (request.url === '/health') return send(200, { ok: true });
        return send(404, null);
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    await prisma.project.deleteMany({ where: { slug: { startsWith: 'observe-pg-' } } });
    projectId = (await prisma.project.create({ data: { slug, name: 'Observability PG' } })).id;
    await saveIncidentSettings(projectId, { autoPostmortem: 'off', deployGraceMin: 10 });
    apiId = (await prisma.resource.create({ data: { projectId, kind: 'api', name: 'edge-api', config: {} } })).id;
  });

  afterAll(async () => {
    if (prisma && projectId && (await prisma.project.findUnique({ where: { id: projectId } }))) {
      const { deleteProject } = await import('@/services/projects/repo');
      await deleteProject(projectId).catch(() => undefined);
    }
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    process.env.AUTH_SECRET = originalSecret;
  });

  it('burns an SLO budget, holds the alert during a deploy and releases it into an incident', async () => {
    const now = Date.now();
    const lastMinute = Math.floor(now / MIN) * MIN - 2 * MIN;
    for (let index = 0; index < 70; index += 1) {
      const at = lastMinute - index * MIN;
      await metrics.writeFrame(apiId, at, { requests: 100, errors: index < 60 ? 30 : 0 });
    }
    const marker = await deploys.recordDeploy({ projectId, resourceId: apiId, source: 'api', at: new Date(now - MIN), version: 'v2.0.0' });
    const saved = await slos.saveSlo(projectId, null, {
      name: 'Edge availability',
      description: '',
      resourceId: apiId,
      objective: 99.9,
      windowDays: 28,
      indicator: { kind: 'ratio', total: { sourceId: apiId, key: 'requests' }, bad: { sourceId: apiId, key: 'errors' }, badIsPercent: false },
      alerting: { fastBurn: 14.4, slowBurn: 6, exhausted: true },
      enabled: true,
    });
    const windows = await evaluate.evaluateSlo(saved, now);
    expect(windows?.h1.total).toBeGreaterThanOrEqual(5_800);
    await evaluate.evaluateSlo(await prisma.slo.findUniqueOrThrow({ where: { id: saved.id } }), now);

    const held = await prisma.finding.findMany({ where: { projectId, source: 'slo' }, orderBy: { ruleKey: 'asc' } });
    expect(held.map((finding) => [finding.ruleKey, finding.severity])).toEqual([
      ['slo.exhausted', 'WARN'],
      ['slo.fastBurn', 'CRIT'],
    ]);
    for (const finding of held) {
      expect(finding).toMatchObject({ scopeKey: `slo:${saved.id}`, resourceId: apiId, suppressedBy: `deploy:${marker.id}`, announcePending: true, incidentId: null });
    }
    expect(held[1].params).toMatchObject({ slo: 'Edge availability', threshold: 14.4, objective: 99.9 });

    const [row] = await slos.sloRows(projectId, now);
    expect(row.sli).toBeCloseTo(1 - (60 * 30) / 7_000, 3);
    expect(row.remaining ?? 0).toBeLessThan(0);
    expect(row.burn.h1 ?? 0).toBeGreaterThan(250);
    const detail = await slos.sloDetail(projectId, saved.id, now);
    expect(detail?.range.to).toBeGreaterThan(detail?.range.from ?? Number.MAX_SAFE_INTEGER);

    await suppress.releaseTick(new Date());
    expect((await prisma.finding.findMany({ where: { projectId, source: 'slo', suppressedBy: null } })).length).toBe(0);

    await prisma.deployMarker.update({ where: { id: marker.id }, data: { at: new Date(now - 30 * MIN) } });
    deploys.forgetVersion(apiId);
    await suppress.releaseTick(new Date());
    const released = await prisma.finding.findMany({ where: { projectId, source: 'slo' } });
    expect(released.every((finding) => finding.suppressedBy === null && finding.announcePending === false && finding.incidentId !== null)).toBe(true);
    const burning = released.find((finding) => finding.ruleKey === 'slo.fastBurn');
    const incident = await prisma.incident.findUniqueOrThrow({ where: { id: burning?.incidentId ?? '' } });
    expect(incident).toMatchObject({ projectId, severity: 'CRIT', status: 'OPEN' });
    const changes = await deploys.incidentChanges(incident, [apiId]);
    expect(changes.map((change) => change.id)).toContain(marker.id);
  });

  it('runs a multi-step HTTP check with secrets and extracted values, then alerts and recovers', async () => {
    const flow = {
      insecure: false,
      steps: [
        { name: 'login', method: 'POST', url: `${base}/login`, headers: [], body: '{"user":"{{secret.USER}}"}', followRedirects: true, assertions: [{ target: 'status', path: '', op: 'equals', value: '200' }], extract: [{ name: 'token', from: 'json', path: 'token' }] },
        {
          name: 'items',
          method: 'GET',
          url: `${base}/items`,
          headers: [{ name: 'Authorization', value: 'Bearer {{token}}' }],
          body: '',
          followRedirects: true,
          assertions: [
            { target: 'status', path: '', op: 'equals', value: '2xx' },
            { target: 'json', path: 'items[0].id', op: 'equals', value: '1' },
            { target: 'latency', path: '', op: 'below', value: '5000' },
          ],
          extract: [],
        },
      ],
    };
    await expect(checks.saveCheck(projectId, null, { name: 'Login flow', resourceId: null, kind: 'http', config: flow, secrets: [], intervalSec: 60, timeoutMs: 5000, failAfter: 2, severity: 'CRIT', enabled: true })).rejects.toThrow('check.error.secretMissing');
    const row = await checks.saveCheck(projectId, null, { name: 'Login flow', resourceId: null, kind: 'http', config: flow, secrets: [{ name: 'USER', value: 'alice' }], intervalSec: 60, timeoutMs: 5000, failAfter: 2, severity: 'CRIT', enabled: true });
    expect(row.secret).not.toBeNull();
    expect(row.secret ?? '').not.toContain('alice');

    const first = await checks.runCheckNow(projectId, row.id);
    expect(first.ok).toBe(true);
    expect(first.steps.map((step) => [step.name, step.status, step.extracted])).toEqual([
      ['login', 200, ['token']],
      ['items', 200, []],
    ]);
    expect(seen.filter((hit) => hit.path === '/items').at(-1)?.authorization).toBe('Bearer tok-123');

    healthy = false;
    const down = await checks.runCheckNow(projectId, row.id);
    expect(down.ok).toBe(false);
    expect(down.error).toContain('items');
    expect(await prisma.finding.count({ where: { projectId, source: 'check' } })).toBe(0);
    await checks.runCheckNow(projectId, row.id);
    const failing = await prisma.finding.findFirstOrThrow({ where: { projectId, source: 'check' } });
    expect(failing).toMatchObject({ ruleKey: 'check.failing', severity: 'CRIT', status: 'OPEN', subject: row.id });
    expect(failing.params).toMatchObject({ check: 'Login flow', failures: 2 });

    healthy = true;
    for (let run = 0; run < 3; run += 1) expect((await checks.runCheckNow(projectId, row.id)).ok).toBe(true);
    expect((await prisma.finding.findUniqueOrThrow({ where: { id: failing.id } })).status).toBe('RESOLVED');
    const stored = await prisma.syntheticCheck.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored).toMatchObject({ failures: 0, lastOk: true });
    expect(await prisma.checkRun.count({ where: { checkId: row.id, ok: false } })).toBe(2);

    const frames = await metrics.readWindow(`check:${row.id}`, ['up', 'ms'], { from: Date.now() - 10 * MIN, to: Date.now() + MIN, tier: 'raw', bucketSec: 60 });
    expect((frames.series.up ?? []).length).toBeGreaterThan(0);
    const [listed] = (await checks.checkRows(projectId)).filter((item) => item.id === row.id);
    expect(listed).toMatchObject({ name: 'Login flow', lastOk: true });
  });

  it('follows redirects only when asked and checks TCP ports', async () => {
    const step = (followRedirects: boolean, value: string) => ({ insecure: false, steps: [{ name: 'old', method: 'GET', url: `${base}/old`, headers: [], body: '', followRedirects, assertions: [{ target: 'status', path: '', op: 'equals', value }], extract: [] }] });
    const input = (config: unknown, kind: 'http' | 'tcp' = 'http') => ({ name: 'Probe', resourceId: null, kind, config, secrets: [], intervalSec: 60, timeoutMs: 3000, failAfter: 2, severity: 'WARN' as const, enabled: true });
    expect((await checks.testCheck(projectId, null, input(step(true, '200')))).ok).toBe(true);
    expect((await checks.testCheck(projectId, null, input(step(false, '3xx')))).steps[0].status).toBe(301);
    const port = Number(new URL(base).port);
    const open = await checks.testCheck(projectId, null, input({ host: '127.0.0.1', port, tls: false, serverName: '', insecure: false, assertions: [{ target: 'latency', path: '', op: 'below', value: '3000' }] }, 'tcp'));
    expect(open.ok).toBe(true);
    const spare = http.createServer();
    await new Promise<void>((resolve) => spare.listen(0, '127.0.0.1', () => resolve()));
    const closedPort = (spare.address() as AddressInfo).port;
    await new Promise<void>((resolve) => spare.close(() => resolve()));
    const closed = await checks.testCheck(projectId, null, input({ host: '127.0.0.1', port: closedPort, tls: false, serverName: '', insecure: false, assertions: [] }, 'tcp'));
    expect(closed.ok).toBe(false);
    expect(closed.error).toBeTruthy();
  });

  it('keeps whole error and slow traces, drops untimely spans and turns entry spans into RED series', async () => {
    const now = Date.now();
    await traceConfig.saveTraceSettings(projectId, { enabled: true, sampleRate: 0, slowMs: 500, retentionDays: 3, services: { checkout: apiId } });
    const at = (now - 2 * MIN) * 1000;
    const span = (traceId: string, spanId: string, parentId: string | null, name: string, ms: number, status = 0, startUs = at, attributes: SpanRecord['attributes'] = {}): SpanRecord => ({
      traceId,
      spanId,
      parentId,
      service: 'checkout',
      name,
      kind: parentId ? 3 : 2,
      startUs,
      durationUs: ms * 1000,
      status,
      statusMessage: status === 2 ? 'card declined' : '',
      attributes,
      resource: { 'service.name': 'checkout' },
      events: status === 2 ? [{ atUs: startUs + 1000, name: 'exception', attributes: { 'exception.type': 'Declined' } }] : [],
      scope: 'test',
    });
    const failed = 'a1'.repeat(16);
    const fast = 'b2'.repeat(16);
    const slow = 'c3'.repeat(16);
    const spans = [
      span(failed, '1111111111111111', null, 'POST /checkout', 120, 0, at, { 'http.status_code': 500, 'http.route': '/checkout' }),
      span(failed, '2222222222222222', '1111111111111111', 'charge card', 80, 2, at + 10_000),
      span(fast, '3333333333333333', null, 'GET /health', 5),
      span(slow, '4444444444444444', null, 'GET /report', 900),
      span('d4'.repeat(16), '5555555555555555', null, 'epoch', 10, 2, 1_000),
      span('e5'.repeat(16), '6666666666666666', null, 'stale', 10, 2, (now - 5 * DAY) * 1000),
      span('f6'.repeat(16), '7777777777777777', null, 'future', 10, 2, (now + 2 * 3_600_000) * 1000),
    ];
    expect(await ingest.ingestSpans(projectId, spans, now)).toEqual({ accepted: 7, stored: 3 });
    expect((await store.spanPartitions()).some((name) => name.startsWith('spans_1970'))).toBe(false);

    const search = (input: Record<string, unknown>) => read.searchTraces(projectId, { service: '', operation: '', minMs: null, errorsOnly: false, attribute: '', traceId: '', windowMin: 60, ...input }, now);
    expect((await search({})).map((hit) => hit.traceId).sort()).toEqual([failed, slow]);
    expect((await search({ errorsOnly: true })).map((hit) => hit.traceId)).toEqual([failed]);
    expect((await search({ minMs: 500 })).map((hit) => hit.traceId)).toEqual([slow]);
    expect((await search({ attribute: 'http.status_code=500' })).map((hit) => hit.traceId)).toEqual([failed]);
    expect((await search({ attribute: 'http.route=/checkout' })).map((hit) => hit.traceId)).toEqual([failed]);
    expect((await search({ operation: 'charge' })).map((hit) => hit.traceId)).toEqual([failed]);
    expect((await search({ operation: '100%_' })).length).toBe(0);
    expect(await search({ service: 'nope' })).toEqual([]);
    const [hit] = await search({ traceId: failed.toUpperCase() });
    expect(hit).toMatchObject({ traceId: failed, rootService: 'checkout', rootName: 'POST /checkout', spans: 2, services: ['checkout'], error: true, durationMs: 120 });

    const detail = await read.traceDetail(projectId, failed);
    expect(detail?.spans.map((item) => [item.name, item.parentId])).toEqual([
      ['POST /checkout', null],
      ['charge card', '1111111111111111'],
    ]);
    expect(detail?.spans[1]).toMatchObject({ status: 2, statusMessage: 'card declined', events: [{ name: 'exception', attributes: { 'exception.type': 'Declined' } }] });
    expect(detail?.resources).toEqual({ checkout: apiId });
    expect(await read.traceDetail(projectId, 'not-a-trace')).toBeNull();
    expect(await read.traceDetail(projectId, fast)).toBeNull();

    expect(await ingest.flushTraceStats(now + 3 * MIN)).toBeGreaterThan(0);
    const series = await metrics.readWindow(`trace:${projectId}:checkout`, ['requests', 'errors', 'slow'], { from: now - 15 * MIN, to: now + 2 * MIN, tier: 'raw', bucketSec: 60 });
    const total = (key: string) => (series.series[key] ?? []).reduce((sum, point) => sum + point.avg, 0);
    expect([total('requests'), total('errors'), total('slow')]).toEqual([6, 3, 1]);
    const [service] = await read.traceServices(projectId, now + 3 * MIN);
    expect(service).toMatchObject({ service: 'checkout', resourceId: apiId, spans: 3 });
    expect(service.errorShare).toBeCloseTo(0.5);
  });

  it('applies per-project span retention and drops expired day partitions', async () => {
    const now = Date.now();
    const old = (traceId: string, days: number): SpanRecord => ({
      traceId,
      spanId: '9999999999999999',
      parentId: null,
      service: 'checkout',
      name: 'old',
      kind: 2,
      startUs: (now - days * DAY) * 1000,
      durationUs: 1000,
      status: 0,
      statusMessage: '',
      attributes: {},
      resource: {},
      events: [],
      scope: '',
    });
    const twoDays = '0a'.repeat(16);
    const twelveDays = '0b'.repeat(16);
    expect(await store.insertSpans(projectId, [old(twoDays, 2), old(twelveDays, 12)])).toBe(2);
    const partition = `spans_${new Date(now - 12 * DAY).toISOString().slice(0, 10).replace(/-/g, '')}`;
    expect(await store.spanPartitions()).toContain(partition);
    const result = await store.enforceSpanRetention(new Map([[projectId, 1]]), 7, now);
    expect(result.dropped).toBeGreaterThanOrEqual(1);
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(await store.spanPartitions()).not.toContain(partition);
    expect(await read.traceDetail(projectId, twoDays)).toBeNull();
    expect(await read.traceDetail(projectId, twelveDays)).toBeNull();
  });

  it('guards the OTLP and deploy endpoints with scoped ingest tokens', async () => {
    const both = await tokens.createIngestToken(projectId, { name: 'CI', scopes: ['traces', 'deploys'], expiresInDays: 30 }, null);
    const deployOnly = await tokens.createIngestToken(projectId, { name: 'Deploy bot', scopes: ['deploys'], expiresInDays: null }, null);
    expect(both.row.tokenHash).not.toContain(both.token);
    expect(both.row.prefix).toBe(both.token.slice(0, 10));
    const otlp = (headers: Record<string, string>, body: BodyInit) => postTraces(new Request('http://wizmoni.test/api/otlp/v1/traces', { method: 'POST', headers, body }));
    const payload = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'payments' } }] },
          scopeSpans: [{ scope: { name: 'otel' }, spans: [{ traceId: '9f'.repeat(16), spanId: '1234567890abcdef', name: 'refund', kind: 2, startTimeUnixNano: String(BigInt(Date.now() - MIN) * 1_000_000n), endTimeUnixNano: String(BigInt(Date.now() - MIN + 5) * 1_000_000n), status: { code: 2 } }] }],
        },
      ],
    };
    const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

    expect((await otlp({ 'content-type': 'application/json' }, JSON.stringify(payload))).status).toBe(401);
    expect((await otlp({ ...bearer(deployOnly.token), 'content-type': 'application/json' }, JSON.stringify(payload))).status).toBe(401);
    const accepted = await otlp({ ...bearer(both.token), 'content-type': 'application/json' }, JSON.stringify(payload));
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({});
    const zipped = await otlp({ ...bearer(both.token), 'content-type': 'application/json', 'content-encoding': 'gzip' }, new Uint8Array(gzipSync(Buffer.from(JSON.stringify(payload)))));
    expect(zipped.status).toBe(200);
    expect(await read.traceDetail(projectId, '9f'.repeat(16))).not.toBeNull();
    expect((await otlp({ ...bearer(both.token), 'content-type': 'application/x-protobuf' }, new Uint8Array([0x0a, 0x05, 0x01]))).status).toBe(400);
    expect((await otlp({ ...bearer(both.token), 'content-type': 'text/plain' }, 'hello')).status).toBe(415);
    expect((await otlp({ ...bearer(both.token), 'content-type': 'application/x-protobuf' }, new Uint8Array(9 * 1024 * 1024))).status).toBe(413);
    expect((await otlp({ ...bearer(both.token), 'content-type': 'application/x-protobuf', 'content-encoding': 'gzip' }, new Uint8Array(gzipSync(Buffer.alloc(49 * 1024 * 1024))))).status).toBe(413);
    expect((await otlp({ ...bearer(both.token), 'content-type': 'application/json', 'content-encoding': 'gzip' }, 'not gzip')).status).toBe(400);
    await traceConfig.saveTraceSettings(projectId, { enabled: false, sampleRate: 0.1, slowMs: 1000, retentionDays: 7, services: {} });
    expect((await otlp({ ...bearer(both.token), 'content-type': 'application/json' }, JSON.stringify(payload))).status).toBe(403);
    await traceConfig.saveTraceSettings(projectId, { enabled: true, sampleRate: 0.1, slowMs: 1000, retentionDays: 7, services: {} });

    const deploy = (headers: Record<string, string>, body: BodyInit) => postDeploys(new Request('http://wizmoni.test/api/ingest/deploys', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }));
    const created = await deploy(bearer(deployOnly.token), JSON.stringify({ resource: 'edge-api', version: 'v2.1.0', link: 'https://ci.example.com/runs/42', author: 'ci' }));
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(await prisma.deployMarker.findUniqueOrThrow({ where: { id } })).toMatchObject({ projectId, resourceId: apiId, source: 'api', version: 'v2.1.0', author: 'ci' });
    expect(await prisma.auditEvent.count({ where: { projectId, kind: 'deploy.recorded' } })).toBe(1);
    expect((await deploy({ 'x-wizmoni-token': both.token }, JSON.stringify({ description: 'Config change' }))).status).toBe(201);
    expect((await deploy(bearer(deployOnly.token), JSON.stringify({}))).status).toBe(400);
    expect((await deploy(bearer(deployOnly.token), '{not json')).status).toBe(400);
    expect((await deploy(bearer(deployOnly.token), JSON.stringify({ resource: 'ghost', version: 'v1' }))).status).toBe(404);
    expect((await deploy(bearer(deployOnly.token), 'x'.repeat(70 * 1024))).status).toBe(413);
    expect((await deploy({}, JSON.stringify({ version: 'v1' }))).status).toBe(401);

    await tokens.revokeIngestToken(projectId, deployOnly.row.id);
    expect((await deploy(bearer(deployOnly.token), JSON.stringify({ version: 'v3' }))).status).toBe(401);
    await prisma.ingestToken.update({ where: { id: both.row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await deploy(bearer(both.token), JSON.stringify({ version: 'v3' }))).status).toBe(401);
    const page = await deploys.deploysPage(projectId, null, apiId, 1);
    expect(page.items).toHaveLength(1);
    expect(page.next).not.toBeNull();
    const rest = await deploys.deploysPage(projectId, page.next, apiId, 10);
    expect(rest.items.map((item) => item.id)).not.toContain(page.items[0].id);
  });

  it('removes spans and every series of a deleted project', async () => {
    const { deleteProject } = await import('@/services/projects/repo');
    const checkIds = (await prisma.syntheticCheck.findMany({ where: { projectId }, select: { id: true } })).map((row) => `check:${row.id}`);
    expect(checkIds.length).toBeGreaterThan(0);
    await deleteProject(projectId);
    const spans = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`SELECT count(*) AS count FROM ${store.spansTable.sql} WHERE project_id = $1`, projectId);
    expect(Number(spans[0].count)).toBe(0);
    for (const series of [...checkIds, `trace:${projectId}:checkout`, apiId]) {
      const frames = await metrics.readWindow(series, ['up', 'requests'], { from: Date.now() - DAY, to: Date.now() + MIN, tier: 'raw', bucketSec: 60 });
      expect(Object.values(frames.series).flat()).toEqual([]);
    }
  });
});
