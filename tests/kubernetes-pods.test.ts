import { describe, expect, it } from 'vitest';
import type { PodLike } from '@/core/kubernetes/pods';
import { podInstance, selectorText } from '@/core/kubernetes/pods';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const pod = (status: PodLike['status'], rest: Partial<PodLike> = {}): PodLike => ({
  metadata: { name: 'orders-7d9-abc', uid: 'u1' },
  spec: { nodeName: 'node-1', containers: [{ name: 'proxy' }, { name: 'api', image: 'orders:1', resources: { limits: { cpu: '500m', memory: '512Mi' } } }] },
  status,
  ...rest,
});

describe('a pod as an instance', () => {
  it('reads the watched container, its use and its limits', () => {
    const shown = podInstance(pod({ phase: 'Running', podIP: '10.2.0.4', containerStatuses: [{ name: 'proxy', ready: true, restartCount: 1 }, { name: 'api', ready: true, restartCount: 2, image: 'orders:1', state: { running: { startedAt: '2027-01-10T10:00:00Z' } } }] }), 'api', { cpu: '250m', memory: '128Mi' }, NOW);
    expect(shown).toMatchObject({ id: 'u1', state: 'running', restarts: 3, cores: 0.25, cpuLimit: 0.5, cpuShare: 0.5, memoryShare: 0.25, node: 'node-1', address: '10.2.0.4', startedAt: Date.parse('2027-01-10T10:00:00Z') });
  });

  it('says why a pod does not run', () => {
    const state = (status: PodLike['status'], rest?: Partial<PodLike>) => {
      const { state: found, detail, oom, exitCode } = podInstance(pod(status, rest), 'api', null, NOW);
      return [found, detail, oom, exitCode];
    };
    expect(state({ phase: 'Running', containerStatuses: [{ name: 'api', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } }, lastState: { terminated: { reason: 'OOMKilled', exitCode: 137 } } }] })).toEqual(['restarting', 'OOMKilled', true, 137]);
    expect(state({ phase: 'Pending', containerStatuses: [{ name: 'api', state: { waiting: { reason: 'ImagePullBackOff' } } }] })).toEqual(['waiting', 'ImagePullBackOff', false, null]);
    expect(state({ phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: '0/3 nodes are available' }] })).toEqual(['waiting', 'Unschedulable: 0/3 nodes are available', false, null]);
    expect(state({ phase: 'Failed', reason: 'Evicted' })).toEqual(['failed', 'Evicted', false, null]);
    expect(state({ phase: 'Succeeded' })).toEqual(['finished', '', false, null]);
    expect(state({ phase: 'Running', containerStatuses: [{ name: 'api', ready: false, state: { running: { startedAt: '2027-01-10T11:59:30Z' } } }] })[0]).toBe('starting');
    expect(state({ phase: 'Running', containerStatuses: [{ name: 'api', ready: false, state: { running: { startedAt: '2027-01-10T10:00:00Z' } } }] })[0]).toBe('unhealthy');
    expect(state({ phase: 'Running' }, { metadata: { name: 'x', deletionTimestamp: '2027-01-10T11:59:00Z' } })[0]).toBe('stopping');
  });

  it('writes a selector with its expressions', () => {
    expect(selectorText({ matchLabels: { app: 'orders' }, matchExpressions: [{ key: 'tier', operator: 'In', values: ['a', 'b'] }, { key: 'old', operator: 'DoesNotExist' }, { key: 'x', operator: 'Exists' }, { key: 'y', operator: 'NotIn', values: ['z'] }] })).toBe('app=orders,tier in (a,b),!old,x,y notin (z)');
    expect(selectorText(undefined)).toBe('');
  });
});
