import { describe, expect, it } from 'vitest';
import type { FlowStep } from '@/core/deployflow/model';
import { autoName, retarget } from '@/core/deployflow/names';

const catalog = {
  links: [
    { id: 'l-api', resourceName: 'orders-api' },
    { id: 'l-db', resourceName: 'orders-db' },
  ],
  scenarios: [
    { id: 's1', name: 'checkout smoke' },
    { id: 's2', name: 'login smoke' },
  ],
  resources: [
    { id: 'r-api', name: 'orders-api' },
    { id: 'r-db', name: 'orders-db' },
  ],
};

type DeployStep = Extract<FlowStep, { kind: 'deploy' }>;

const deploy = (name: string, linkId: string): DeployStep => ({ id: 'deploy-orders-api', name, kind: 'deploy', linkId, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 });

describe('step names that follow their target', () => {
  it('renames an automatically named step when its target changes', () => {
    const step = deploy('Deploy orders-api', 'l-api');
    expect(retarget(step, { ...step, linkId: 'l-db' }, catalog).name).toBe('Deploy orders-db');
    const gate: Extract<FlowStep, { kind: 'gate' }> = { id: 'verify-orders-api', name: 'Verify orders-api', kind: 'gate', resourceId: 'r-api', check: 'regression', minutes: 10, severity: 'CRIT', needs: [], onFailure: 'stop', timeoutMin: 60 };
    expect(retarget(gate, { ...gate, resourceId: 'r-db' }, catalog).name).toBe('Verify orders-db');
    const test: Extract<FlowStep, { kind: 'test' }> = { id: 'test-checkout', name: 'checkout smoke', kind: 'test', scenarioId: 's1', needs: [], onFailure: 'stop', timeoutMin: 30 };
    expect(retarget(test, { ...test, scenarioId: 's2' }, catalog).name).toBe('login smoke');
  });

  it('keeps a name the user wrote and fills an empty one', () => {
    const named = deploy('Ship the API', 'l-api');
    expect(retarget(named, { ...named, linkId: 'l-db' }, catalog).name).toBe('Ship the API');
    const empty = deploy('  ', 'l-api');
    expect(retarget(empty, { ...empty, linkId: 'l-db' }, catalog).name).toBe('Deploy orders-db');
    expect(autoName(deploy('x', 'missing'), catalog)).toBeNull();
  });
});
