import { describe, expect, it } from 'vitest';
import { deriveApi } from '@/core/apis/derive';
import { deriveProxy } from '@/core/proxies/derive';
import { emptyReading } from '@/core/proxies/status';
import type { ResourceDerived } from '@/core/resources/derived';
import { apiConfigSchema, proxyConfigSchema, stackConfigSchema, webappConfigSchema, zitadelConfigSchema } from '@/core/resources/kinds';
import { deriveStack } from '@/core/stacks/derive';
import type { WebSnapshot } from '@/core/webapps/derive';
import { deriveWeb } from '@/core/webapps/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { deriveZitadel } from '@/core/zitadel/derive';
import { summaryOf } from '@/services/claude/context';

const NOW = Date.UTC(2026, 11, 26, 9, 0, 0);
const rolling = { p50: null, p95: null, p99: null, samples: 0 };
const summary = (derived: unknown) => summaryOf(derived as ResourceDerived) as unknown as Record<string, unknown>;

describe('what Claude reads about the newer kinds', () => {
  it('gives a proxy its traffic in per cent and leaves unread values unknown', () => {
    const settings = proxyConfigSchema.parse({ statusUrl: 'http://10.0.0.1/s', statusAuth: { type: 'basic', username: 'reader' } });
    const reading = { ...emptyReading('nginx'), version: '1.29.1', backends: [{ key: 'shop/10.0.0.7:80', pool: 'shop', address: '10.0.0.7:80', up: false, state: 'down', active: 0, requests: null, failures: null, meanMs: null, weight: 1, downSec: 60 }] };
    const site = { url: 'https://shop.example.com/', at: NOW, ok: true, latencyMs: 41, statusCode: 200, error: null, certificate: null };
    const { derived } = deriveProxy(settings, { at: NOW, reading: reading as never, statusError: null, statusLatencyMs: 3, sites: [site], log: null, logError: null, platform: null }, null);
    const told = summary({ ...derived, traffic: { ...derived.traffic, requestRate: 12.3456, errorShare: 0.0123 } });
    expect(told).toMatchObject({
      engine: 'nginx',
      version: '1.29.1',
      traffic: { requestsPerSec: 12.35, errorSharePct: 1.23, clientErrorSharePct: null, latencyMs: { p50: null, p95: null, mean: null } },
      sites: [{ url: 'https://shop.example.com/', up: true, latencyMs: 41 }],
      serversBehind: [{ pool: 'shop', address: '10.0.0.7:80', up: false }],
      platform: null,
    });
    expect(JSON.stringify(told)).not.toContain('reader');
  });

  it('tells about the site of a web application as well as its server', () => {
    const settings = webappConfigSchema.parse({ url: 'https://shop.example.com/' });
    const base = deriveApi({ at: NOW, config: apiConfigSchema.parse({}), platform: EMPTY_PLATFORM, relations: [], nats: {}, targetUtilization: 0.7, traffic: null, trafficError: null, health: null });
    const page = { url: 'https://shop.example.com/', path: '/', at: NOW, ok: false, statusCode: 503, latencyMs: 40, error: null, bytes: 2_048, compressed: true, cache: null, finalUrl: 'https://shop.example.com/', html: true, certificate: null };
    const snapshot = { at: NOW, pages: [page], facts: null, headers: [], assets: null } as unknown as WebSnapshot;
    const told = summary({ ...base, kind: 'webapp', web: deriveWeb(settings, snapshot, rolling) });
    expect(told.site).toMatchObject({ url: 'https://shop.example.com/', framework: null, build: null, homePageMs: { p50: null, target: 2_000 }, pages: [{ path: '/', up: false, statusCode: 503 }], files: null });
    expect(summary({ ...base, kind: 'webapp', web: null }).site).toBeNull();
  });

  it('says what ZITADEL could not be asked, and never the token', () => {
    const settings = zitadelConfigSchema.parse({ url: 'https://auth.example.com' });
    const check = { ok: true, latencyMs: 12, statusCode: 200, error: null, certificate: null };
    const { derived } = deriveZitadel(settings, true, { at: NOW, issuer: 'https://auth.example.com', discovery: check, ready: check, metrics: null, metricsError: 'answered 404', api: null, apiError: 'answered 401', platform: null }, null, rolling);
    const told = summary(derived);
    expect(told).toMatchObject({ hosting: 'self_hosted', url: 'https://auth.example.com', up: true, apiAccess: { tokenSet: true, error: 'answered 401' }, traffic: { requestsPerSec: null, errorSharePct: null }, events: null, databasePool: { usedPct: null } });
    expect(told.weakSettings).toEqual([]);
  });

  it('shows a product as its parts, with what is missing', () => {
    const member = { id: 'z', name: 'auth', kind: 'zitadel' as const, memberKind: null, status: 'DOWN' as const, enabled: true, collectedAt: NOW - 5_000, intervalSec: 30, error: 'connect ECONNREFUSED', derived: null };
    const told = summary(deriveStack({ at: NOW, config: stackConfigSchema.parse({ template: 'zitadel', note: 'Sign-in of the shop' }), members: [member] }));
    expect(told).toMatchObject({ product: 'zitadel', note: 'Sign-in of the shop', missingParts: ['database'], health: { total: 1, down: 1 }, members: [{ name: 'auth', kind: 'zitadel', status: 'DOWN', error: 'connect ECONNREFUSED' }] });
  });
});
