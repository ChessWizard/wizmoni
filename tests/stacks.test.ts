import { describe, expect, it } from 'vitest';
import { flattenStack } from '@/core/metrics/flatten';
import type { ResourceDerived } from '@/core/resources/derived';
import { stackConfigSchema, zitadelConfigSchema } from '@/core/resources/kinds';
import { evaluateRules, RULES } from '@/core/rules/catalog';
import type { StackMemberReading } from '@/core/stacks/derive';
import { deriveStack, stackRole, stackStatus } from '@/core/stacks/derive';
import { ownersOf, withMembers } from '@/core/stacks/members';
import type { ResourceInput } from '@/core/system/adapters';
import { nodeOf } from '@/core/system/adapters';
import { deriveZitadel } from '@/core/zitadel/derive';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const T0 = Date.UTC(2026, 11, 10, 10, 0, 0);

function member(id: string, patch: Partial<StackMemberReading> = {}): StackMemberReading {
  return { id, name: id, kind: 'api', memberKind: null, status: 'UP', enabled: true, collectedAt: T0 - 10_000, intervalSec: 30, error: null, derived: null, ...patch };
}

const stack = (members: StackMemberReading[], config: Record<string, unknown> = {}) => deriveStack({ at: T0, config: stackConfigSchema.parse(config), members });

describe('stack membership', () => {
  const resources = [
    { id: 'stack' },
    { id: 'cluster', stackId: 'stack' },
    { id: 'node', clusterId: 'cluster' },
    { id: 'db', stackId: 'stack' },
    { id: 'other' },
  ];

  it('reaches the servers of a cluster inside a stack', () => {
    expect([...withMembers(['stack'], resources)].sort()).toEqual(['cluster', 'db', 'node', 'stack']);
    expect([...withMembers(['node'], resources)]).toEqual(['node']);
  });

  it('names every owner of a resource', () => {
    expect(ownersOf('node', resources)).toEqual(['cluster', 'stack']);
    expect(ownersOf('db', resources)).toEqual(['stack']);
    expect(ownersOf('other', resources)).toEqual([]);
    expect(ownersOf('missing', resources)).toEqual([]);
  });
});

describe('stack derive', () => {
  it('gives each member a role from its kind, the template and its name', () => {
    expect(stackRole('custom', { kind: 'cluster', memberKind: 'redis', name: 'c' })).toBe('cache');
    expect(stackRole('custom', { kind: 'cluster', memberKind: null, name: 'c' })).toBe('broker');
    expect(stackRole('zitadel', { kind: 'webapp', memberKind: null, name: 'ui' })).toBe('login');
    expect(stackRole('custom', { kind: 'webapp', memberKind: null, name: 'Login page' })).toBe('login');
    expect(stackRole('custom', { kind: 'webapp', memberKind: null, name: 'shop' })).toBe('service');
    expect(stackRole('keycloak', { kind: 'api', memberKind: null, name: 'sso' })).toBe('auth');
    expect(stackRole('custom', { kind: 'api', memberKind: null, name: 'sso' })).toBe('service');
    expect(stackRole('custom', { kind: 'endpoint', memberKind: null, name: 'x' })).toBe('other');
  });

  it('turns an old reading into unknown, but keeps a member that was down as down', () => {
    const out = stack([member('old', { collectedAt: T0 - 600_000 }), member('never', { collectedAt: null }), member('dead', { collectedAt: T0 - 600_000, status: 'DOWN' }), member('slow', { collectedAt: T0 - 600_000, intervalSec: 300 })]);
    expect(out.members.map((item) => [item.id, item.status, item.fresh])).toEqual([
      ['old', 'UNKNOWN', false],
      ['never', 'UNKNOWN', false],
      ['dead', 'DOWN', false],
      ['slow', 'UP', true],
    ]);
  });

  it('leaves paused members out of the counts', () => {
    const out = stack([member('a'), member('b', { enabled: false, status: 'DOWN' })]);
    expect(out.health).toEqual({ total: 1, up: 1, degraded: 0, down: 0, unknown: 0, requiredDown: 0 });
    expect(stackStatus(out)).toBe('UP');
  });

  it.each([
    ['no members', [], {}, 'UNKNOWN'],
    ['a required member down', [member('a'), member('b', { status: 'DOWN' })], {}, 'DOWN'],
    ['an optional member down', [member('a'), member('b', { status: 'DOWN' })], { optional: ['b'] }, 'DEGRADED'],
    ['a degraded member', [member('a', { status: 'DEGRADED' })], {}, 'DEGRADED'],
    ['nothing read yet', [member('a', { collectedAt: null })], {}, 'UNKNOWN'],
    ['one of two not read', [member('a'), member('b', { collectedAt: null })], {}, 'DEGRADED'],
  ])('is %s', (_name, members, config, status) => {
    expect(stackStatus(stack(members as StackMemberReading[], config as Record<string, unknown>))).toBe(status);
  });

  it('says what the template still needs', () => {
    expect(stack([member('z', { kind: 'zitadel' })], { template: 'zitadel' }).missing).toEqual(['database']);
    expect(stack([], { template: 'custom' }).missing).toEqual([]);
  });

  it('keeps only the facts that were read, with a real zero kept', () => {
    const derived = { kind: 'zitadel', version: null, latencyMs: 0, counts: { users: null }, events: null, projections: { maxLagSec: null } } as unknown as ResourceDerived;
    const proxy = { kind: 'proxy', version: '1.27', traffic: { requestRate: null }, sites: [] } as unknown as ResourceDerived;
    const out = stack([member('z', { kind: 'zitadel', derived }), member('p', { kind: 'proxy', derived: proxy }), member('n')]);
    expect(out.members.map((item) => item.facts.map((fact) => [fact.id, fact.value]))).toEqual([[['latency', 0]], [['version', '1.27']], []]);
  });

  it('records the counts as history', () => {
    const frame = flattenStack(stack([member('a'), member('b', { status: 'DOWN' })]));
    expect(frame).toEqual({ 'stack.ok': 0, 'stack.size': 2, 'stack.up': 1, 'stack.degraded': 0, 'stack.down': 1, 'stack.unknown': 0 });
  });
});

describe('stack rules', () => {
  const config = stackConfigSchema.parse({ template: 'zitadel', optional: ['proxy'] });
  const run = (derived: ReturnType<typeof stack> | null, error: string | null = null) => evaluateRules({ now: T0, resource: { id: 's1', name: 'acme', kind: 'stack', config }, derived, error, history: [] }, {}).map((hit) => `${hit.ruleKey}:${hit.severity}:${hit.subject}`);

  it('raises on every down member by its weight and on a missing role', () => {
    const derived = stack([member('auth', { kind: 'zitadel', status: 'DOWN' }), member('proxy', { kind: 'proxy', status: 'DOWN' }), member('paused', { status: 'DOWN', enabled: false })], { template: 'zitadel', optional: ['proxy'] });
    expect(run(derived).sort()).toEqual(['stack.member.down:CRIT:member:auth', 'stack.member.down:WARN:member:proxy', 'stack.role.missing:INFO:role:database']);
  });

  it('raises the empty rule for no members or the collector saying so, not for another error', () => {
    expect(run(stack([]))).toContain('stack.empty:INFO:members');
    expect(run(null, 'collect.error.stack')).toContain('stack.empty:INFO:members');
    expect(run(null, 'connect ECONNREFUSED')).not.toContain('stack.empty:INFO:members');
    expect(run(stack([member('a', { kind: 'zitadel' }), member('b', { kind: 'postgres' })], { template: 'zitadel' }))).toEqual([]);
  });

  it('has every rule, role and template text in both languages', () => {
    const rules = RULES.filter((rule) => rule.appliesTo === 'stack');
    expect(rules.map((rule) => rule.key)).toEqual(expect.arrayContaining(['stack.member.down', 'stack.role.missing', 'stack.empty']));
    const wanted = [
      ...rules.flatMap((rule) => ['title', 'message', 'about', ...Array.from({ length: rule.fixes }, (_item, index) => `fix.${index + 1}`)].map((part) => `rule.${rule.key}.${part}`)),
      'rule.stack.member.down.effect.required',
      'rule.stack.member.down.effect.optional',
      ...['auth', 'login', 'database', 'cache', 'proxy', 'broker', 'worker', 'service', 'other'].map((role) => `stack.role.${role}`),
      ...['zitadel', 'keycloak', 'custom'].map((template) => `stack.template.${template}`),
    ];
    for (const messages of [en, tr] as Record<string, string>[]) expect(wanted.filter((key) => !messages[key])).toEqual([]);
  });
});

describe('system nodes', () => {
  const input = (kind: ResourceInput['kind'], derived: unknown): ResourceInput => ({ id: 'r1', name: 'shop', kind, enabled: true, platform: null, status: 'UP' as ResourceInput['status'], derived: derived as ResourceDerived | null });

  it('shows a stack with its template and no invented throughput', () => {
    const node = nodeOf(input('stack', stack([member('a')], { template: 'keycloak' })));
    expect(node).toMatchObject({ variant: 'keycloak', latencyMs: null, errorShare: null, dimensions: [], throughput: { rate: null } });
  });

  const proxy = (patch: Record<string, unknown> = {}) => ({ kind: 'proxy', engine: 'traefik', connections: { active: null, limit: null }, traffic: { requestRate: null, source: 'log', latency: { p95: null, mean: 41 }, errorShare: null }, platformInfo: null, ...patch });

  it('reads a proxy from its own traffic', () => {
    const node = nodeOf(input('proxy', proxy()));
    expect(node).toMatchObject({ variant: 'traefik', latencyMs: 41, dimensions: [], redundancy: { level: 'unknown' }, throughput: { rate: null, sourceKey: 'system.source.accessLog' } });
    expect(nodeOf(input('proxy', proxy({ connections: { active: 0, limit: 1024 } }))).dimensions).toMatchObject([{ key: 'connections', current: 0, limit: 1024 }]);
  });

  it('takes a web app’s latency from its traffic, then its page checks', () => {
    const web = (traffic: unknown, rolling: number | null) => ({ kind: 'webapp', web: { framework: 'nextjs', rolling: { p95: rolling }, pages: [{ latencyMs: 90 }] }, traffic, health: null, capacity: { limit: null, used: null }, errorShare: null, instances: null, consumes: [], produces: [], platformInfo: { reachable: false, maxInstances: null, instances: null }, platform: 'none' });
    expect(nodeOf(input('webapp', web(null, null)))).toMatchObject({ variant: 'nextjs', latencyMs: 90 });
    expect(nodeOf(input('webapp', web(null, 70))).latencyMs).toBe(70);
  });

  it('reads a self hosted and a cloud zitadel, with a pool only when metrics were read', () => {
    const at = { at: T0, issuer: null, discovery: { ok: true, latencyMs: 25, statusCode: 200, error: null, certificate: null }, ready: null, metrics: null, metricsError: null, api: null, apiError: null, platform: null };
    const read = (hosting: string) => deriveZitadel(zitadelConfigSchema.parse({ url: 'https://auth.acme.test', hosting }), false, at, null, { p50: null, p95: null, p99: null, samples: 0 }).derived;
    expect(nodeOf(input('zitadel', read('cloud')))).toMatchObject({ latencyMs: 25, dimensions: [], throughput: { rate: null }, redundancy: { level: 'unknown', noteKey: 'system.redundancy.external' } });
    expect(nodeOf(input('zitadel', read('self_hosted'))).redundancy.noteKey).toBe('system.redundancy.unknown');
  });
});
