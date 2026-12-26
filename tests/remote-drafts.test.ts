import { describe, expect, it } from 'vitest';
import { draftName, draftsOf, spotOf, watchedOn } from '@/core/remote/drafts';
import { readState } from '@/core/remote/model';
import type { ApiConfig, WorkerConfig } from '@/core/resources/kinds';
import { configSchemaFor, shownPlatform } from '@/core/resources/kinds';

const KEY = 'abcdefghjkmnpq';
const service = (name: string, type: string, ports: object[], rest: object = {}) => ({ name, title: '', type, container: name, project: 'suite', state: 'running', ports, ...rest });
const state = readState({
  services: [
    service('orders-db', 'postgres', [{ port: 5432, guard: 'postgres' }], { database: 'orders' }),
    service('cache', 'redis', [{ port: 6379, guard: 'redis' }]),
    service('analytics', 'clickhouse', [{ port: 8123, guard: 'clickhouse' }]),
    service('events', 'nats', [{ port: 4222, guard: 'nats' }, { port: 8222, guard: 'nats-monitor' }]),
    service('orders-api', 'app', [{ port: 8080, guard: 'http', paths: ['/health'] }]),
    service('mailer', 'app', []),
    service('managed-db', 'postgres', [{ port: 5432, guard: 'postgres' }], { state: 'external' }),
  ],
});
const drafts = draftsOf(state, KEY);

describe('the resources of a customer’s server', () => {
  it('offers every service as the kind it is', () => {
    expect(drafts.map((draft) => [draft.service, draft.kind])).toEqual([
      ['agent', 'machine'],
      ['orders-db', 'postgres'],
      ['cache', 'redis'],
      ['analytics', 'clickhouse'],
      ['events', 'nats'],
      ['orders-api', 'api'],
      ['mailer', 'worker'],
      ['managed-db', 'postgres'],
    ]);
    for (const draft of drafts) expect(configSchemaFor(draft.kind).safeParse(draft.config).success, draft.service).toBe(true);
  });

  it('reaches them only through the names of the agent and holds no password', () => {
    const text = JSON.stringify(drafts);
    expect(text.match(/[\w-]+\.abcdefghjkmnpq\.agent\.internal/g)?.length).toBeGreaterThan(8);
    expect(text).not.toMatch(/localhost|127\.0\.0\.1|password/i);
  });

  it('looks for logs in Docker only where there is a container', () => {
    const host = (name: string) => (drafts.find((draft) => draft.service === name)?.config as { host?: string }).host;
    expect([host('orders-db'), host('managed-db')]).toEqual(['docker', undefined]);
  });

  it('says systemd where a service runs without a container', () => {
    const units = draftsOf(readState({ services: [service('orders-api', 'app', [{ port: 8080, guard: 'http' }], { unit: true, project: '' }), service('mailer', 'app', [], { unit: true, project: '' }), service('web', 'app', [])] }), KEY).slice(1);
    const read = (draft: (typeof units)[number]) => configSchemaFor(draft.kind).parse(draft.config) as WorkerConfig | ApiConfig;
    expect(units.map((draft) => [draft.kind, read(draft).platform, shownPlatform(read(draft))])).toEqual([['api', 'docker', 'systemd'], ['worker', 'docker', 'systemd'], ['webapp', 'docker', 'docker']]);
  });

  it('knows which containers of a server are resources of their own', () => {
    const parsed = drafts.map((draft) => ({ kind: draft.kind, config: configSchemaFor(draft.kind).parse(draft.config) }));
    const elsewhere = draftsOf(state, 'zzzzzzzzzzzzzz').map((draft) => ({ kind: draft.kind, config: draft.config }));
    expect([...watchedOn(`agent.${KEY}.agent.internal`, [...parsed, ...elsewhere.slice(0, 6)])].sort()).toEqual(['mailer', 'orders-api']);
    expect(watchedOn('agent.aaaaaaaaaaaaaa.agent.internal', parsed).size).toBe(0);
    expect(watchedOn('10.0.0.4', parsed).size).toBe(0);
  });

  it('recognises a resource that is there already', () => {
    const spots = drafts.map((draft) => spotOf(draft.kind, configSchemaFor(draft.kind).parse(draft.config)));
    expect(new Set(spots).size).toBe(drafts.length);
    expect(spots).not.toContain(null);
    expect(spots).toEqual(drafts.map((draft) => spotOf(draft.kind, draft.config)));
    expect(spotOf('postgres', {})).toBeNull();
  });

  it('finds a free name', () => {
    expect(draftName('core-1', 'orders-db', new Set())).toBe('core-1 · orders-db');
    expect(draftName('core-1', 'orders-db', new Set(['core-1 · orders-db', 'core-1 · orders-db (2)']))).toBe('core-1 · orders-db (3)');
    expect(draftName('x'.repeat(90), 'y', new Set(['x'.repeat(80)])).length).toBeLessThanOrEqual(80);
  });
});
