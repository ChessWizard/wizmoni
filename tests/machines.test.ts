import { describe, expect, it } from 'vitest';
import type { MachineReading } from '@/core/machines/derive';
import { deriveMachine, machineReadingSchema, troubleOf, withoutContainers } from '@/core/machines/derive';
import { flattenMachine } from '@/core/metrics/flatten';
import { machineConfigSchema } from '@/core/resources/kinds';
import { evaluateRules } from '@/core/rules/catalog';

const T0 = 1_800_000_000_000;
const GB = 1024 ** 3;
const config = machineConfigSchema.parse({ address: 'agent.abcdefghjkmnpq.agent.internal' });
const container = { name: 'suite-web-1', service: 'web', image: 'web:1', state: 'running', health: 'healthy', restart: 'unless-stopped', restarts: 0, exitCode: 0, startedAt: '2027-01-10T10:00:00Z', cores: 0.5, memory: GB, memoryLimit: null };

const reading = (rest: Partial<Record<keyof MachineReading, unknown>> = {}) =>
  machineReadingSchema.parse({
    at: T0,
    name: 'orders-1',
    kernel: '6.8.0',
    arch: 'x64',
    cores: 4,
    uptimeSec: 86_400,
    load: [1, 2, 3],
    cpu: { busy: 0.25, steal: 0.01 },
    memory: { total: 16 * GB, available: 12 * GB, swapTotal: 0, swapFree: 0 },
    disks: [{ name: 'docker', total: 100 * GB, free: 40 * GB, inodes: 1000, inodesFree: 900 }],
    containers: [container],
    ...rest,
  });

const rulesOf = (given: MachineReading, frames = 12, more: { watched?: ReadonlySet<string>; before?: MachineReading } = {}) => {
  const derived = deriveMachine(given, 20);
  const history = Array.from({ length: frames }, (_, step) => ({ at: T0 + step * 60_000, values: flattenMachine(more.before && step < frames - 1 ? deriveMachine(more.before, 20) : derived) }));
  return evaluateRules({ now: T0 + frames * 60_000, resource: { id: 'r', name: 'orders-1', kind: 'machine', config }, derived, error: null, history, ...(more.watched ? { watched: more.watched } : {}) }, {});
};

describe('the state of a customer’s server', () => {
  it('derives shares only from what was measured', () => {
    const derived = deriveMachine(reading(), 20);
    expect(derived).toMatchObject({ cpuPct: 25, stealPct: 1, memory: { used: 4 * GB, usedPct: 25, swapUsed: 0 }, disks: [{ usedPct: 60, inodesPct: 10 }] });
    const unknown = deriveMachine(reading({ cpu: 'nothing', memory: null, load: null, disks: [{ name: 'docker', total: 0, free: 0 }] }), 20);
    expect(unknown).toMatchObject({ cpuPct: null, load: null, memory: { used: null, usedPct: null }, disks: [] });
    expect(flattenMachine(unknown)).not.toHaveProperty('machine.cpu_pct');
  });

  it('refuses an answer that is not a reading', () => {
    expect(machineReadingSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(reading({ name: 'bad\u001b[31mname', containers: [{ ...container, name: 5 }, container] })).toMatchObject({ name: 'bad [31mname', containers: [{ name: '' }, { name: 'suite-web-1' }] });
  });

  it('tells a server that runs plain services from one that runs containers', () => {
    const plain = { ...container, name: 'orders-api', image: 'systemd' };
    expect([[plain], [container], [plain, container], []].map((containers) => withoutContainers(deriveMachine(reading({ containers }), 20)))).toEqual([true, false, false, false]);
  });

  it('knows which stopped container is trouble', () => {
    expect(troubleOf({ state: 'exited', health: '', restart: 'no', exitCode: 0 })).toBeNull();
    expect(troubleOf({ state: 'exited', health: '', restart: 'no', exitCode: 1 })).toBe('stopped');
    expect(troubleOf({ state: 'exited', health: '', restart: 'always', exitCode: 0 })).toBe('stopped');
    expect(troubleOf({ state: 'restarting', health: '', restart: 'always', exitCode: 1 })).toBe('restarting');
    expect(troubleOf({ state: 'running', health: 'unhealthy', restart: 'always', exitCode: 0 })).toBe('unhealthy');
    expect(troubleOf({ state: 'running', health: 'starting', restart: 'always', exitCode: 0 })).toBeNull();
  });
});

describe('the findings of a customer’s server', () => {
  it('stays quiet when everything is fine', () => {
    expect(rulesOf(reading())).toEqual([]);
  });

  it('says which disk is nearly full, by space or by files', () => {
    const [space] = rulesOf(reading({ disks: [{ name: 'docker', total: 100 * GB, free: 4 * GB, inodes: 1000, inodesFree: 900 }] }));
    expect(space).toMatchObject({ ruleKey: 'machine.disk.full', severity: 'CRIT', params: { disk: 'msg:rule.machine.disk.full.disk.docker', pct: 96, freeGb: 4 } });
    const [files] = rulesOf(reading({ disks: [{ name: 'docker', total: 100 * GB, free: 40 * GB, inodes: 1000, inodesFree: 100 }] }));
    expect(files).toMatchObject({ severity: 'WARN', params: { what: 'msg:rule.machine.disk.full.what.inodes' } });
  });

  it('waits for a while before it speaks of memory and processor', () => {
    const busy = reading({ cpu: { busy: 0.98, steal: 0 }, memory: { total: 16 * GB, available: 0.5 * GB, swapTotal: 0, swapFree: 0 } });
    expect(rulesOf(busy, 2)).toEqual([]);
    expect(rulesOf(busy).map((hit) => hit.ruleKey).sort()).toEqual(['machine.cpu.high', 'machine.memory.high']);
  });

  it('names the container that is down', () => {
    const hits = rulesOf(reading({ containers: [container, { ...container, name: 'suite-worker-1', service: 'worker', state: 'exited', exitCode: 137 }] }));
    expect(hits).toMatchObject([{ ruleKey: 'machine.container.down', subject: 'suite-worker-1', severity: 'CRIT', params: { code: 137 } }]);
  });

  it('leaves a container that is watched as a resource to that resource, except for what only the machine sees', () => {
    const given = reading({
      containers: [
        { ...container, state: 'restarting', restarts: 9 },
        { ...container, name: 'suite-worker-1', service: 'worker', restarts: 9 },
        { ...container, name: 'suite-mailer-1', service: 'mailer', health: 'unhealthy' },
        { ...container, name: 'pinger', service: '', state: 'exited', exitCode: 1 },
      ],
    });
    const before = reading({ containers: [container, { ...container, name: 'suite-worker-1', service: 'worker' }] });
    const keysOf = (watched?: ReadonlySet<string>) => rulesOf(given, 12, { before, watched }).map((hit) => `${hit.ruleKey}|${hit.subject}`).sort();
    expect(keysOf()).toEqual(['machine.container.down|pinger', 'machine.container.down|suite-mailer-1', 'machine.container.down|suite-web-1', 'machine.container.restarting|suite-web-1', 'machine.container.restarting|suite-worker-1']);
    expect(keysOf(new Set(['web', 'worker', 'mailer', 'pinger']))).toEqual(['machine.container.down|suite-mailer-1']);
  });

  it('raises nothing of its own when the customer’s agent is away, closed or not allowed to answer', () => {
    const failed = (error: string) => evaluateRules({ now: T0, resource: { id: 'r', name: 'orders-1', kind: 'machine', config }, derived: null, error, history: [] }, {}).map((hit) => hit.ruleKey);
    expect(failed('connect ECONNREFUSED 10.0.0.1:80')).toContain('machine.down');
    for (const error of ['The agent on the customer’s server is not connected.', 'The check code of this server is not confirmed yet.', 'The access is paused on the server.', 'Reading the state is not allowed on this server.']) expect(failed(error), error).toEqual([]);
  });
});
