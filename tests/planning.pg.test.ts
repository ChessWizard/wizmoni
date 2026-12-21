import type { Finding, Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as TokensModule from '@/services/ingest/tokens';
import type * as StoreModule from '@/services/metrics/store';
import type * as WorkersModule from '@/services/platforms/workers';
import type * as ChaosModule from '@/services/planning/chaos';
import type * as DependenciesModule from '@/services/planning/dependencies';
import type * as ForecastModule from '@/services/planning/forecast';
import type * as LoadTestsModule from '@/services/planning/loadtests';
import type * as VolumeModule from '@/services/planning/volume';
import type * as SystemModule from '@/services/system/model';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SEC = 1_000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const hourly = vi.hoisted(() => new Map<string, { at: number; value: number }[]>());
const scaling = vi.hoisted(() => ({ calls: [] as [string, number][], failInject: false, failRestore: false }));

vi.mock('@/services/platforms/workers', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkersModule>()),
  scaleWorker: vi.fn(async (workerId: string, instances: number) => {
    scaling.calls.push([workerId, instances]);
    if (instances < 3 && scaling.failInject) throw new Error('docker daemon unreachable');
    if (instances >= 3 && scaling.failRestore) throw new Error('docker daemon unreachable');
    return { platform: 'docker', previous: 3, instances };
  }),
}));

vi.mock('@/services/metrics/store', async (importOriginal) => {
  const original = await importOriginal<typeof StoreModule>();
  const readWindow: typeof original.readWindow = async (resourceId, keys, window) => {
    if (window.tier !== '1h') return original.readWindow(resourceId, keys, window);
    const series = Object.fromEntries(
      keys.map((key) => [
        key,
        (hourly.get(`${resourceId}|${key}`) ?? []).filter((point) => point.at >= window.from && point.at <= window.to).map((point) => ({ at: point.at, avg: point.value, min: point.value, max: point.value })),
      ]),
    );
    return { from: window.from, to: window.to, bucketSec: window.bucketSec, tiers: ['1h'], series };
  };
  return { ...original, readWindow };
});

const handled = {
  state: { isStdOutTTY: false, isStdErrTTY: false, testRunDurationMs: 300_000 },
  metrics: {
    http_reqs: { type: 'counter', contains: 'default', values: { count: 60_000, rate: 200 } },
    http_req_duration: { type: 'trend', contains: 'time', values: { avg: 120, min: 20, med: 100, max: 900, 'p(90)': 250, 'p(95)': 400 }, thresholds: { 'p(95)<300': { ok: false } } },
    http_req_failed: { type: 'rate', contains: 'default', values: { rate: 0.002, passes: 120, fails: 59_880 } },
    vus_max: { type: 'gauge', contains: 'default', values: { value: 100, min: 100, max: 100 } },
  },
  root_group: { name: '', path: '', id: 'd41d8cd98f00b204e9800998ecf8427e', groups: [], checks: [] },
};

const exported = {
  root_group: { name: '', path: '', id: 'd41d8cd98f00b204e9800998ecf8427e', groups: {}, checks: {} },
  metrics: {
    http_reqs: { count: 30_000, rate: 100 },
    http_req_duration: { avg: 80, min: 20, med: 70, max: 300, 'p(90)': 120, 'p(95)': 150 },
    http_req_failed: { passes: 0, fails: 30_000, value: 0 },
  },
};

describe.skipIf(!url)('planning on PostgreSQL', () => {
  let prisma: typeof Client;
  let chaos: typeof ChaosModule;
  let forecast: typeof ForecastModule;
  let loads: typeof LoadTestsModule;
  let deps: typeof DependenciesModule;
  let volume: typeof VolumeModule;
  let system: typeof SystemModule;
  let tokens: typeof TokensModule;
  let metrics: typeof StoreModule;
  let postLoadTests: (request: Request) => Promise<Response>;
  let projectId = '';
  let otherId = '';
  let workerId = '';
  let poolId = '';
  let apiId = '';
  let cacheId = '';
  let strangerId = '';
  let experimentId = '';
  const suffix = Math.random().toString(36).slice(2, 8);
  const slug = `planning-pg-${suffix}`;
  const originalSecret = process.env.AUTH_SECRET;
  const originalUrl = process.env.WIZMONI_URL;
  const anchor = Math.floor(Date.now() / MIN) * MIN - 90 * MIN;

  const frames = async (resourceId: string, from: number, to: number, values: (at: number) => Record<string, number>) => {
    for (let at = from; at < to; at += 30 * SEC) await metrics.writeFrame(resourceId, at, values(at));
  };
  const calm = (at: number) => ({ 'worker.backlog': 100 + ((at / (30 * SEC)) % 3), 'worker.ack_rate': 50 });
  const finding = (input: Partial<Finding>): Finding => ({ id: 'probe', projectId, resourceId: workerId, ruleKey: 'worker.backlog', firstSeenAt: new Date(), ...input }) as Finding;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.ANTHROPIC_API_KEY = '';
    process.env.AUTH_SECRET = 'planning-test-secret-long-enough-for-wizmoni';
    process.env.WIZMONI_URL = 'https://wizmoni.example.com';
    ({ prisma } = await import('@/services/db/client'));
    chaos = await import('@/services/planning/chaos');
    forecast = await import('@/services/planning/forecast');
    loads = await import('@/services/planning/loadtests');
    deps = await import('@/services/planning/dependencies');
    volume = await import('@/services/planning/volume');
    system = await import('@/services/system/model');
    tokens = await import('@/services/ingest/tokens');
    metrics = await import('@/services/metrics/store');
    postLoadTests = (await import('@/app/api/ingest/loadtests/route')).POST;
    const { mailConfigured } = await import('@/services/mail/settings');
    expect(await mailConfigured()).toBe(false);

    await prisma.project.deleteMany({ where: { slug: { startsWith: 'planning-pg-' } } });
    projectId = (await prisma.project.create({ data: { slug, name: 'Planning PG' } })).id;
    otherId = (await prisma.project.create({ data: { slug: `${slug}-other`, name: 'Planning PG other' } })).id;
    const resource = async (name: string, kind: string, config: Prisma.InputJsonObject, owner = projectId) => (await prisma.resource.create({ data: { projectId: owner, kind, name, config } })).id;
    workerId = await resource('orders-worker', 'worker', { platform: 'docker' });
    poolId = await resource('events-worker', 'worker', { platform: 'cloud_run_service' });
    apiId = await resource('orders-api', 'api', { platform: 'none' });
    cacheId = await resource('session-cache', 'redis', { address: 'redis://session-cache.test:6379' });
    strangerId = await resource('elsewhere-worker', 'worker', { platform: 'docker' }, otherId);
    await prisma.resourceState.create({ data: { resourceId: workerId, status: 'UP', derived: { instances: 3, platformInfo: { manualInstances: 3, scalingMode: 'MANUAL' } } } });
    await prisma.resourceState.create({ data: { resourceId: poolId, status: 'UP', derived: { instances: 2, platformInfo: { instances: 2, scalingMode: 'AUTOMATIC' } } } });
  });

  afterAll(async () => {
    if (prisma) {
      const { deleteProject } = await import('@/services/projects/repo');
      for (const id of [projectId, otherId]) if (id && (await prisma.project.findUnique({ where: { id } }))) await deleteProject(id).catch(() => undefined);
    }
    if (originalSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = originalSecret;
    if (originalUrl === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = originalUrl;
  });

  beforeEach(() => {
    scaling.calls.length = 0;
    scaling.failInject = false;
    scaling.failRestore = false;
  });

  it('refuses unsafe experiments and runs before touching any platform', async () => {
    const base = {
      name: 'Lose two workers',
      targetId: workerId,
      hypothesis: 'Orders keep flowing on one worker and the backlog drains within 15 minutes.',
      fault: { type: 'scale' as const, instances: 1 },
      durationMin: 5,
      recoveryMin: 15,
      expectations: [{ resourceId: workerId, key: 'worker.backlog', op: 'lte' as const, value: 5_000 }],
      guardrails: [{ resourceId: workerId, key: 'worker.backlog', op: 'lte' as const, value: 50_000 }],
      quietAlerts: true,
    };
    await expect(chaos.saveExperiment(projectId, null, { ...base, targetId: apiId })).rejects.toThrow('chaos.error.noPlatform');
    await expect(chaos.saveExperiment(projectId, null, { ...base, targetId: cacheId })).rejects.toThrow('chaos.error.scaleKind');
    await expect(chaos.saveExperiment(projectId, null, { ...base, targetId: strangerId })).rejects.toThrow('chaos.error.resource');
    await expect(chaos.saveExperiment(projectId, null, { ...base, guardrails: [{ ...base.guardrails[0], resourceId: strangerId }] })).rejects.toThrow('chaos.error.resource');
    experimentId = (await chaos.saveExperiment(projectId, null, base)).id;
    const sameCount = await chaos.saveExperiment(projectId, null, { ...base, name: 'Same count', fault: { type: 'scale', instances: 3 } });
    const autoscaled = await chaos.saveExperiment(projectId, null, { ...base, name: 'Autoscaled', targetId: poolId, expectations: [], guardrails: [] });

    await expect(chaos.startRun(projectId, experimentId, null)).rejects.toThrow('chaos.error.disabled');
    await chaos.setChaosEnabled(projectId, true, null);
    expect(await forecast.planningSettings(projectId)).toMatchObject({ chaosEnabled: true, chaosEnabledBy: null });
    await expect(chaos.startRun(otherId, experimentId, null)).rejects.toThrow('chaos.error.disabled');
    await expect(chaos.startRun(projectId, sameCount.id, null)).rejects.toThrow('chaos.error.notFewer');
    await expect(chaos.startRun(projectId, autoscaled.id, null)).rejects.toThrow('chaos.error.autoscaled');
    expect(scaling.calls).toEqual([]);

    scaling.failInject = true;
    await expect(chaos.startRun(projectId, experimentId, null)).rejects.toThrow('chaos.error.inject');
    scaling.failInject = false;
    const [failed] = await chaos.runRows(projectId);
    expect(failed).toMatchObject({ status: 'completed', verdict: 'aborted', endReason: 'inject-failed', rollback: { needed: false } });
    expect(failed.abortDetail).toContain('docker daemon unreachable');
    expect((await chaos.runDetail(projectId, failed.id))?.result?.reasons).toEqual(['chaos.reason.inject-failed']);
    expect((await chaos.lastRunsByTarget(projectId)).has(workerId)).toBe(false);
    expect(await chaos.activeRun(projectId)).toBeNull();
    expect(await prisma.auditEvent.count({ where: { projectId, kind: 'chaos.failedToStart' } })).toBe(1);
    expect(await chaos.deleteExperiment(projectId, sameCount.id)).toBe(true);
    expect(await chaos.deleteExperiment(otherId, autoscaled.id)).toBe(false);
    expect(await chaos.deleteExperiment(projectId, autoscaled.id)).toBe(true);
  });

  it('injects the fault, rolls it back when the time is up and passes once the system recovers', async () => {
    const t0 = anchor;
    await frames(workerId, t0 - 16 * MIN, t0, calm);
    const run = await chaos.startRun(projectId, experimentId, null, t0);
    expect(run).toMatchObject({ status: 'running', targetName: 'orders-worker', startedAt: t0, endsAt: t0 + 5 * MIN, rollback: { needed: true, previous: 3, attempts: 0 } });
    expect(scaling.calls).toEqual([[workerId, 1]]);
    await expect(chaos.startRun(projectId, experimentId, null, t0)).rejects.toThrow('chaos.error.busy');
    await expect(chaos.setChaosEnabled(projectId, false, null)).rejects.toThrow('chaos.error.busy');
    await expect(chaos.deleteExperiment(projectId, experimentId)).rejects.toThrow('chaos.error.busy');

    await frames(workerId, t0, t0 + 3 * MIN, () => ({ 'worker.backlog': 400, 'worker.ack_rate': 20 }));
    await chaos.chaosTick(t0 + 3 * MIN);
    expect((await chaos.activeRun(projectId))?.status).toBe('running');
    await frames(workerId, t0 + 3 * MIN, t0 + 5 * MIN + 30 * SEC, () => ({ 'worker.backlog': 400, 'worker.ack_rate': 20 }));
    await chaos.chaosTick(t0 + 5 * MIN + SEC);
    const ended = await chaos.activeRun(projectId);
    expect(ended).toMatchObject({ status: 'recovering', endReason: 'elapsed', endedAt: t0 + 5 * MIN + SEC, rollback: { attempts: 1, error: null, doneAt: t0 + 5 * MIN + SEC } });
    expect(scaling.calls).toEqual([
      [workerId, 1],
      [workerId, 3],
    ]);

    await frames(workerId, t0 + 5 * MIN + 30 * SEC, t0 + 7 * MIN, () => ({ 'worker.backlog': 250, 'worker.ack_rate': 70 }));
    await frames(workerId, t0 + 7 * MIN, t0 + 10 * MIN, calm);
    await chaos.chaosTick(t0 + 10 * MIN);
    const done = (await chaos.runRows(projectId)).find((row) => row.id === run.id);
    expect(done).toMatchObject({ status: 'completed', verdict: 'passed', recoveredAt: t0 + 7 * MIN });
    const detail = await chaos.runDetail(projectId, run.id, t0 + 10 * MIN);
    const backlog = detail?.result?.observations.find((item) => item.key === 'worker.backlog');
    expect(backlog).toMatchObject({ affected: true, faultMax: 400, recoverySec: 119 });
    expect(backlog?.baseline ?? 0).toBeCloseTo(101, 0);
    expect(detail?.result?.expectations).toEqual([{ condition: { resourceId: workerId, key: 'worker.backlog', op: 'lte', value: 5_000 }, held: true, worst: 400 }]);
    expect(detail?.plan.hypothesis).toContain('backlog drains');
    const kinds = await prisma.auditEvent.findMany({ where: { projectId, kind: { in: ['chaos.started', 'chaos.ended', 'chaos.rolledBack', 'chaos.finished'] } }, orderBy: { at: 'asc' }, select: { kind: true } });
    expect(kinds.map((row) => row.kind)).toEqual(['chaos.started', 'chaos.ended', 'chaos.rolledBack', 'chaos.finished']);
  });

  it('retries a failed rollback, raises a CRIT alarm after three tries and clears it on a manual restore', async () => {
    const t1 = anchor + 20 * MIN;
    const run = await chaos.startRun(projectId, experimentId, null, t1);
    scaling.failRestore = true;
    const stopped = await chaos.stopRun(projectId, run.id, null, t1 + MIN);
    expect(stopped).toMatchObject({ status: 'recovering', endReason: 'stopped', rollback: { attempts: 1, doneAt: null } });
    expect(stopped?.rollback.error).toContain('docker daemon unreachable');

    await chaos.chaosTick(t1 + MIN + 10 * SEC);
    expect((await chaos.activeRun(projectId))?.rollback.attempts).toBe(1);
    await chaos.chaosTick(t1 + MIN + 15 * SEC);
    expect((await chaos.activeRun(projectId))?.rollback.attempts).toBe(2);
    expect(await prisma.finding.count({ where: { projectId, source: 'chaos' } })).toBe(0);
    await chaos.chaosTick(t1 + MIN + 45 * SEC);
    expect(await chaos.activeRun(projectId)).toMatchObject({ status: 'recovering', rollback: { attempts: 3, doneAt: null } });
    const alarm = await prisma.finding.findFirstOrThrow({ where: { projectId, source: 'chaos' } });
    expect(alarm).toMatchObject({ ruleKey: 'chaos.rollbackFailed', severity: 'CRIT', status: 'OPEN', scopeKey: `chaos:${run.id}`, resourceId: workerId });
    expect(alarm.params).toMatchObject({ target: 'orders-worker', instances: 3, experiment: 'Lose two workers' });
    expect(await chaos.chaosHold(alarm, new Date())).toBeNull();

    expect(await chaos.confirmRestored(otherId, run.id, null, t1 + 3 * MIN)).toBeNull();
    const restored = await chaos.confirmRestored(projectId, run.id, null, t1 + 3 * MIN);
    expect(restored?.rollback).toMatchObject({ doneAt: t1 + 3 * MIN, error: null });
    expect((await prisma.finding.findUniqueOrThrow({ where: { id: alarm.id } })).status).toBe('RESOLVED');
    expect(await prisma.auditEvent.count({ where: { projectId, kind: 'chaos.restoredByHand' } })).toBe(1);

    await chaos.chaosTick(t1 + 4 * MIN);
    expect((await chaos.runRows(projectId)).find((row) => row.id === run.id)).toMatchObject({ status: 'completed', verdict: 'aborted' });
    expect((await chaos.runDetail(projectId, run.id))?.result?.reasons).toEqual(['chaos.reason.stopped']);
    expect(scaling.calls).toEqual([
      [workerId, 1],
      [workerId, 3],
      [workerId, 3],
      [workerId, 3],
    ]);
  });

  it('aborts on a guardrail and holds alerts on the affected resources until recovery ends', async () => {
    const t2 = anchor + 40 * MIN;
    const run = await chaos.startRun(projectId, experimentId, null, t2);
    const during = new Date(t2 + MIN);
    expect(await chaos.chaosHold(finding({ firstSeenAt: during }), during)).toEqual({ key: `chaos:${run.id}`, announceAfter: true, until: t2 + 20 * MIN });
    expect(await chaos.chaosHold(finding({ resourceId: apiId, firstSeenAt: during }), during)).toBeNull();
    expect(await chaos.chaosHold(finding({ firstSeenAt: new Date(t2 - 10 * MIN) }), during)).toBeNull();
    expect(await chaos.chaosHold(finding({ ruleKey: 'chaos.rollbackFailed', firstSeenAt: during }), during)).toBeNull();
    expect(await chaos.chaosHold(finding({ resourceId: null, firstSeenAt: during }), during)).toBeNull();

    await metrics.writeFrame(workerId, t2 + 2 * MIN, { 'worker.backlog': 60_000, 'worker.ack_rate': 0 });
    await chaos.chaosTick(t2 + 2 * MIN + 10 * SEC);
    const aborted = await chaos.activeRun(projectId);
    expect(aborted).toMatchObject({ status: 'recovering', endReason: 'guardrail', abortDetail: 'orders-worker worker.backlog = 60000 (≤ 50000)', rollback: { doneAt: t2 + 2 * MIN + 10 * SEC } });
    expect(scaling.calls).toEqual([
      [workerId, 1],
      [workerId, 3],
    ]);
    const later = new Date(t2 + 10 * MIN);
    expect((await chaos.chaosHold(finding({ firstSeenAt: during }), later))?.until).toBe(t2 + 17 * MIN + 10 * SEC);

    const finished = await chaos.finishNow(projectId, run.id, t2 + 12 * MIN);
    expect(finished).toMatchObject({ status: 'completed', verdict: 'aborted' });
    expect((await chaos.runDetail(projectId, run.id))?.result?.reasons).toEqual(['chaos.reason.guardrail']);
    expect(await chaos.chaosHold(finding({ firstSeenAt: during }), later)).toBeNull();
    expect((await chaos.lastRunsByTarget(projectId)).get(workerId)).toMatchObject({ id: run.id, verdict: 'aborted' });
    const [experiment] = await chaos.experimentRows(projectId);
    expect(experiment).toMatchObject({ id: experimentId, targetName: 'orders-worker', targetKind: 'worker', fault: { type: 'scale', instances: 1 }, quietAlerts: true, runs: 4 });
    expect(experiment.lastRun?.endReason).toBe('inject-failed');
  });

  it('forecasts when a resource reaches its limit, warns ahead of time and goes quiet when alerts are off', async () => {
    const now = Math.floor(Date.now() / HOUR) * HOUR;
    const start = now - 21 * DAY;
    const used: { at: number; value: number }[] = [];
    const max: { at: number; value: number }[] = [];
    const clients: { at: number; value: number }[] = [];
    for (let at = start; at < now; at += HOUR) {
      const hours = (at - start) / HOUR;
      used.push({ at, value: 600e6 + 595_238 * hours + 4e6 * Math.sin((2 * Math.PI * hours) / 24) });
      max.push({ at, value: 1e9 });
      clients.push({ at, value: 20 + Math.sin((2 * Math.PI * hours) / 24) });
    }
    hourly.set(`${cacheId}|redis.mem_used`, used);
    hourly.set(`${cacheId}|redis.mem_max`, max);
    hourly.set(`${cacheId}|redis.clients_pct`, clients);

    const report = await forecast.forecastReport(projectId, now);
    const memory = report.rows.find((row) => row.resourceId === cacheId && row.key === 'redis.mem_used');
    expect(memory).toMatchObject({ limit: 1e9, limitSource: 'series', seasonality: 'weekly', confidence: 'high', status: 'warn' });
    const days = ((memory?.toLimit?.expectedAt ?? 0) - now) / DAY;
    expect(days).toBeGreaterThan(6);
    expect(days).toBeLessThan(8);
    expect(memory?.toTarget?.already).toBe(true);
    expect(report.rows.find((row) => row.key === 'redis.clients_pct')).toMatchObject({ limit: 100, limitSource: 'const', status: 'ok' });
    expect(report.rows[0].key).toBe('redis.mem_used');

    await forecast.forecastTick(now);
    const open = await prisma.finding.findFirstOrThrow({ where: { projectId, source: 'forecast' } });
    expect(open).toMatchObject({ ruleKey: 'forecast.limit', subject: 'redis.mem_used', severity: 'WARN', status: 'OPEN', scopeKey: `forecast:${cacheId}`, resourceId: cacheId });
    expect(open.params).toMatchObject({ metric: 'msg:forecast.metric.redis.mem_used', share: 90 });
    expect((open.params as { days: number }).days).toBeGreaterThan(6);
    expect(await prisma.finding.count({ where: { projectId, source: 'forecast' } })).toBe(1);

    await forecast.savePlanningSettings(projectId, { critDays: 10 });
    expect((await forecast.forecastReport(projectId, now)).rows[0].status).toBe('crit');
    await forecast.savePlanningSettings(projectId, { forecastAlerts: false, critDays: 3 });
    await forecast.forecastTick(now);
    expect((await prisma.finding.findUniqueOrThrow({ where: { id: open.id } })).status).toBe('RESOLVED');
    expect(await forecast.planningSettings(projectId)).toMatchObject({ forecastAlerts: false, warnDays: 14, critDays: 3, chaosEnabled: true });
  });

  it('profiles the daily volume of an entry point for the what-if', async () => {
    const now = Math.floor(Date.now() / HOUR) * HOUR;
    const rate: { at: number; value: number }[] = [];
    for (let at = now - 14 * DAY; at < now; at += HOUR) rate.push({ at, value: Math.floor((at % DAY) / HOUR) === 14 ? 900 : 300 });
    hourly.set(`${apiId}|api.request_rate`, rate);
    const profiles = await volume.entryProfiles(await system.systemModel(projectId), now);
    const profile = profiles[apiId];
    expect(profile.meanRate).toBeCloseTo(325, 6);
    expect(profile.dailyVolume).toBeCloseTo(325 * 86_400, 0);
    expect(profile.peakFactor).toBeCloseTo(900 / 325, 6);
    expect(profile.growthPerWeek ?? 1).toBeCloseTo(0, 0);
    expect(profiles[workerId]?.dailyVolume ?? null).toBeNull();
  });

  it('imports k6 summaries from CI with a scoped token and applies the measured capacity', async () => {
    const { token } = await tokens.createIngestToken(projectId, { name: 'CI', scopes: ['loadtests'], expiresInDays: 30 }, null);
    const { token: deployOnly } = await tokens.createIngestToken(projectId, { name: 'Deploy bot', scopes: ['deploys'], expiresInDays: null }, null);
    const send = (query: string, body: string, bearer: string | null = token) =>
      postLoadTests(new Request(`http://wizmoni.test/api/ingest/loadtests${query}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body }));
    const summary = JSON.stringify(handled);

    expect((await send('', summary, null)).status).toBe(401);
    expect((await send('', summary, deployOnly)).status).toBe(401);
    expect((await send('?resource=nope', summary)).status).toBe(404);
    const wrongKind = await send('?resource=session-cache', summary);
    expect(wrongKind.status).toBe(400);
    expect(((await wrongKind.json()) as { error: string }).error).toBe('Load tests attach to an API or a worker.');
    expect((await send('', 'not json')).status).toBe(400);
    expect((await send('', '{"hello":"world"}')).status).toBe(400);
    expect((await send('?startedAt=yesterday', summary)).status).toBe(400);
    expect((await send('?instances=0', summary)).status).toBe(400);
    expect((await send('', 'x'.repeat(2 * 1024 * 1024 + 1))).status).toBe(413);
    expect(await prisma.loadTest.count({ where: { projectId } })).toBe(0);

    const created = await send('?resource=orders-api&instances=2&name=Checkout%20ramp', summary);
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; url: string; startedAt: string; endedAt: string; requestRate: number; saturated: boolean; signals: string[]; perInstanceRate: number; capacityKind: string };
    expect(body).toMatchObject({ requestRate: 200, saturated: true, signals: ['thresholds'], perInstanceRate: 100, capacityKind: 'measured' });
    expect(body.url).toBe(`https://wizmoni.example.com/p/${slug}/tests/loadtests/${body.id}`);
    expect(Date.parse(body.endedAt) - Date.parse(body.startedAt)).toBe(300_000);
    expect(await prisma.auditEvent.count({ where: { projectId, kind: 'loadtest.imported' } })).toBe(1);

    expect(await loads.applyLoadTest(projectId, body.id)).toEqual({ resourceId: apiId, name: 'orders-api', previous: null, next: 100 });
    expect((await prisma.resource.findUniqueOrThrow({ where: { id: apiId } })).config).toMatchObject({ platform: 'none', perInstanceRate: 100 });
    const [row] = await loads.loadTestRows(projectId);
    expect(row).toMatchObject({ id: body.id, name: 'Checkout ramp', source: 'api', format: 'k6-data', resourceName: 'orders-api', instances: 2, appliedRate: 100 });
    expect((await loads.loadTestDetail(projectId, body.id))?.configured).toBe(100);

    const loose = (await (await send('', JSON.stringify(exported))).json()) as { id: string; perInstanceRate: number | null; requestRate: number };
    expect(loose).toMatchObject({ perInstanceRate: null, requestRate: 100 });
    await expect(loads.applyLoadTest(projectId, loose.id)).rejects.toThrow('loadtest.error.noResource');
    await expect(loads.applyLoadTest(otherId, body.id)).rejects.toThrow('loadtest.error.missing');
    expect(await loads.deleteLoadTest(otherId, loose.id)).toBe(false);
    expect(await loads.deleteLoadTest(projectId, loose.id)).toBe(true);
  });

  it('stores the declared failure behaviour per relation and reports it with the blast radius', async () => {
    const relation = await prisma.relation.create({ data: { projectId, fromId: apiId, toId: cacheId, kind: 'uses', config: {} } });
    expect(await deps.saveResilience(otherId, relation.id, { behaviour: 'fails', note: '' })).toBe(false);
    expect(await deps.saveResilience(projectId, relation.id, { behaviour: 'degrades', note: 'Serves cached sessions for ten minutes' })).toBe(true);
    const { rows, coverage } = await deps.dependencyReport(projectId);
    const cache = rows.find((row) => row.nodeId === cacheId);
    expect(cache?.impacted.find((item) => item.nodeId === apiId)).toMatchObject({ relationId: relation.id, behaviour: 'degrades', note: 'Serves cached sessions for ten minutes' });
    expect(cache).toMatchObject({ declared: 1, hard: 0 });
    expect(coverage.declared).toBe(1);
  });
});
