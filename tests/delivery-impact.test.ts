import { describe, expect, it } from 'vitest';
import type { PullImpact } from '@/core/delivery/impact';
import { PULL_IMPACT_JSON_SCHEMA, endpointsBlock, filesBlock, impactInstruction, impactOf, impactReport, pullBlock, pullImpactSchema, targetsBlock } from '@/core/delivery/impact';
import { DEFAULT_WATCH, WATCH_RULES, changeText, checkStatus, compareWindow, pointsIn, watchWindows, watchedKeys } from '@/core/delivery/regression';
import { METRIC_IDS } from '@/core/metrics/catalog';

const PATCH = ['@@ -1,2 +1,3 @@', ' package api', '+import "time"', ' func Pay() {}'].join('\n');

function impact(patch: Partial<PullImpact> = {}): PullImpact {
  return {
    summary: 'Adds a timeout to the payment call.',
    risk: 'medium',
    riskReason: 'The payment endpoint gets a new upstream timeout.',
    servers: [
      { resourceId: 'res-api', effect: 'New timeout on /pay', risk: 'medium' },
      { resourceId: 'made-up', effect: 'invented', risk: 'low' },
    ],
    endpoints: [{ name: 'POST /pay', service: 'api', kind: 'behavior', change: 'Fails after 2 s instead of hanging', risk: 'medium', files: ['api/pay.go'] }],
    performance: [{ concern: 'Retries may double load', where: 'api/pay.go', severity: 'low', evidence: 'retry loop without backoff' }],
    breaking: [],
    operations: ['Set PAY_TIMEOUT before deploying'],
    checks: ['Load test POST /pay'],
    watch: [
      { resourceId: 'res-api', signal: 'p95 of POST /pay', expectation: 'stays under 400 ms' },
      { resourceId: 'made-up', signal: 'x', expectation: 'y' },
    ],
    review: {
      verdict: 'comment',
      body: 'Looks safe; one question.',
      comments: [
        { path: 'api/pay.go', line: 2, body: 'Is 2 s enough?' },
        { path: 'api/pay.go', line: 99, body: 'not in the diff' },
        { path: 'api/pay.go', line: 0, body: 'bad line' },
      ],
    },
    ...patch,
  };
}

describe('pull request impact', () => {
  it('publishes a JSON schema Claude can follow', () => {
    const schema = JSON.parse(PULL_IMPACT_JSON_SCHEMA) as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(['summary', 'risk', 'servers', 'endpoints', 'performance', 'breaking', 'operations', 'checks', 'watch', 'review']));
    expect(pullImpactSchema.safeParse(impact()).success).toBe(true);
  });

  it('keeps only known servers and comments on lines of the diff', () => {
    const result = impactOf(impact(), new Set(['res-api']), [{ filename: 'api/pay.go', patch: PATCH }]);
    expect(result.servers.map((item) => item.resourceId)).toEqual(['res-api']);
    expect(result.watch.map((item) => item.resourceId)).toEqual(['res-api', null]);
    expect(result.review.comments).toEqual([{ path: 'api/pay.go', line: 2, body: 'Is 2 s enough?' }]);
    expect(result.droppedComments).toBe(1);
  });

  it('keeps every item and the whole text of each one', () => {
    const long = `Check the consumer config: [LOGS](/p/shop/resources/r1/explorer?q=nats.consumer&p.stream=LOGS) ${'and more detail '.repeat(60)}`;
    const many = Array.from({ length: 20 }, (_, index) => `step ${index + 1}`);
    const result = impactOf(impact({ summary: long, operations: [long, ...many], checks: many }), new Set(['res-api']), [{ filename: 'api/pay.go', patch: PATCH }]);
    expect(result.summary).toBe(long.trim());
    expect(result.operations).toHaveLength(21);
    expect(result.operations[0]).toBe(long.trim());
    expect(result.checks).toHaveLength(20);
  });

  it('writes a readable report with server names', () => {
    const result = impactOf(impact(), new Set(['res-api']), [{ filename: 'api/pay.go', patch: PATCH }]);
    const report = impactReport(result, new Map([['res-api', 'api-prod']]));
    expect(report).toContain('**Risk: medium**');
    expect(report).toContain('**api-prod** (medium): New timeout on /pay');
    expect(report).toContain('`POST /pay` behavior');
    expect(report).not.toContain('### Breaking changes');
  });

  it('asks for run-time effect in the chosen language', () => {
    expect(impactInstruction('tr')).toContain('Turkish');
    expect(impactInstruction('en')).toContain('not for code style');
  });

  it('describes the pull request, files, targets and endpoints', () => {
    expect(pullBlock({ repository: 'acme/api', number: 7, title: 'Timeout', author: 'ana', base: 'main', head: 'fix/timeout', body: 'Why', additions: 3, deletions: 1, files: 2, commits: 1, labels: ['ops'] })).toContain('merges: fix/timeout → main');
    expect(filesBlock([{ filename: 'api/pay.go', status: 'modified', additions: 1, deletions: 0 }], new Map([['api/pay.go', ['api-prod']]]))).toContain('- modified api/pay.go +1 −0 → api-prod');
    const targets = targetsBlock([{ resourceId: 'res-api', name: 'api-prod', kind: 'service', workflow: 'deploy.yml', branch: 'main', environment: 'production', paths: [], matched: 2, deploysOnMerge: true }]);
    expect(targets).toContain('resourceId: res-api');
    expect(targets).toContain('this pull request deploys it when merged');
    expect(targetsBlock([])).toContain('No server is linked');
    expect(endpointsBlock([{ service: 'api', resource: 'api-prod', name: 'POST /pay', perMin: 12, p95Ms: 230.4, errorPct: 0.5 }])).toContain('POST /pay — 12.0/min, p95 230 ms, errors 0.50%');
  });
});

describe('regression watch', () => {
  it('watches only catalog metrics', () => {
    for (const rule of WATCH_RULES) expect(METRIC_IDS).toContain(rule.id);
    expect(watchedKeys(['api.latency_p95', 'api.request_rate', 'redis.mem_used', 'unknown']).map((entry) => entry.key)).toEqual(['api.latency_p95', 'api.request_rate']);
  });

  it('flags a metric only when it moves the wrong way by both margins', () => {
    const watched = watchedKeys(['api.latency_p95', 'api.error_pct', 'api.request_rate', 'platform.cpu']);
    const flat = (value: number) => Array.from({ length: 10 }, () => value);
    const results = compareWindow(
      watched,
      { 'api.latency_p95': flat(200), 'api.error_pct': flat(0.1), 'api.request_rate': flat(50), 'platform.cpu': flat(20) },
      { 'api.latency_p95': flat(320), 'api.error_pct': flat(0.3), 'api.request_rate': flat(10), 'platform.cpu': [1, 2, 3] },
    );
    const byKey = Object.fromEntries(results.map((result) => [result.key, result]));
    expect(byKey['api.latency_p95']).toMatchObject({ before: 200, after: 320, changePct: 60, regressed: true });
    expect(byKey['api.error_pct']).toMatchObject({ regressed: false });
    expect(byKey['api.request_rate']).toMatchObject({ regressed: true, worse: 'down' });
    expect(byKey['platform.cpu']).toBeUndefined();
    expect(results[0].regressed).toBe(true);
    expect(checkStatus(results)).toBe('regressed');
    expect(checkStatus(results.filter((result) => !result.regressed))).toBe('ok');
    expect(checkStatus([])).toBe('nodata');
    expect(changeText(byKey['api.latency_p95'])).toBe('api.latency_p95 +60%');
  });

  it('places the windows around the deploy and keeps only the points inside each', () => {
    const at = 1_000_000_000;
    const windows = watchWindows(at, DEFAULT_WATCH);
    expect(windows.before).toEqual({ from: at - 30 * 60_000, to: at });
    expect(windows.after).toEqual({ from: at + 10 * 60_000, to: at + 40 * 60_000 });
    expect(windows.confirm).toEqual({ from: at + 40 * 60_000, to: at + 70 * 60_000 });
    const points = [at - 31 * 60_000, at - 60_000, at + 60_000, at + 10 * 60_000, at + 40 * 60_000].map((time, index) => ({ at: time, avg: index }));
    expect(pointsIn(points, windows.before)).toEqual([1]);
    expect(pointsIn(points, windows.after)).toEqual([3]);
    expect(watchWindows(at, { ...DEFAULT_WATCH, confirmMin: 0 }).confirm).toBeNull();
  });
});
