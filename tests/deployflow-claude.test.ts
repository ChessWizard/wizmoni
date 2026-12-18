import { describe, expect, it } from 'vitest';
import type { ReleaseReview, StepChanges } from '@/core/deployflow/changes';
import { changeSignals, changesBlock, releaseBlock, reviewOf } from '@/core/deployflow/changes';
import type { FlowDiagnosis } from '@/core/deployflow/diagnosis';
import { diagnosisOfFlow, flowRunBlock } from '@/core/deployflow/diagnosis';
import type { FlowDefinition, FlowStep } from '@/core/deployflow/model';
import { initialStates } from '@/core/deployflow/run';
import { releaseTopology } from '@/core/deployflow/topology';

const deploy = (id: string, linkId: string, needs: string[] = []): FlowStep => ({ id, name: id, kind: 'deploy', linkId, ref: null, inputs: {}, needs, onFailure: 'stop', timeoutMin: 60 }) as FlowStep;
const gate = (id: string, resourceId: string, needs: string[]): FlowStep => ({ id, name: id, kind: 'gate', resourceId, check: 'regression', minutes: 10, severity: 'CRIT', needs, onFailure: 'stop', timeoutMin: 60 });
const definition: FlowDefinition = { steps: [deploy('db', 'l-db'), deploy('api', 'l-api', ['db']), gate('watch', 'api', ['api'])], parallel: 2, rollbackOnFailure: false };

function step(over: Partial<StepChanges> = {}): StepChanges {
  return { stepId: 'api', stepName: 'api', resourceId: 'api', resource: 'orders-api', repository: 'acme/orders', from: 'aaaaaaaa1111', to: 'main', state: 'changes', error: null, commits: [{ sha: 'bbbbbbbb2222', title: 'Add refunds', author: 'dev' }], totalCommits: 3, files: [], totalFiles: 0, signals: [], ...over };
}

describe('release change signals', () => {
  it('flags migrations, contracts, config, dependencies, infrastructure and pipelines', () => {
    const files = ['db/migrations/0042_refunds.sql', 'api/openapi.yaml', 'proto/orders.proto', 'config/prod.yml', 'package.json', 'Dockerfile', '.github/workflows/deploy.yml', 'src/refunds.ts'].map((filename) => ({ filename }));
    const signals = Object.fromEntries(changeSignals(files).map((item) => [item.signal, item.files]));
    expect(signals.migration).toEqual(['db/migrations/0042_refunds.sql']);
    expect(signals.contract).toEqual(['api/openapi.yaml', 'proto/orders.proto']);
    expect(signals.config).toEqual(['config/prod.yml']);
    expect(signals.dependencies).toEqual(['package.json']);
    expect(signals.infrastructure).toEqual(['Dockerfile']);
    expect(signals.workflow).toEqual(['.github/workflows/deploy.yml']);
    expect(changeSignals([{ filename: 'src/refunds.ts' }])).toEqual([]);
  });

  it('describes the release and keeps diffs within the budget', () => {
    expect(releaseBlock(definition, ['api'])).toContain('api');
    const files = [
      { filename: 'a.ts', status: 'modified', additions: 1, deletions: 0 },
      { filename: 'b.ts', status: 'modified', additions: 1, deletions: 0 },
    ];
    const budget = { left: 120 };
    const text = changesBlock(step({ files, totalFiles: 2 }), new Map([['a.ts', 'x'.repeat(100)], ['b.ts', 'y'.repeat(100)]]), budget);
    expect(text).toContain('newest 1 shown');
    expect(text).toContain('x'.repeat(100));
    expect(text).not.toContain('y'.repeat(100));
    expect(text).toContain('Diff not included for: b.ts');
    expect(budget.left).toBe(20);
    expect(changesBlock(step({ state: 'same' }), new Map(), { left: 10 })).toContain('No change');
  });
});

describe('release review', () => {
  const raw = (over: Partial<ReleaseReview>): ReleaseReview => ({ verdict: 'safe', summary: ' ok ', risks: [], orderAdvice: null, checks: [], ...over });

  it('raises the verdict to match the risks and drops unknown steps', () => {
    const review = reviewOf(
      raw({
        risks: [
          { level: 'low', title: 'Logs', detail: 'More logs', steps: [] },
          { level: 'high', title: 'Column dropped', detail: 'api still reads it', steps: ['api', 'ghost'] },
        ],
      }),
      new Set(definition.steps.map((item) => item.id)),
    );
    expect(review.verdict).toBe('risky');
    expect(review.risks.map((risk) => risk.level)).toEqual(['high', 'low']);
    expect(review.risks[0].steps).toEqual(['api']);
    expect(review.summary).toBe('ok');
    expect(reviewOf(raw({ risks: [{ level: 'medium', title: 'Order', detail: 'd', steps: [] }] }), new Set()).verdict).toBe('caution');
    expect(reviewOf(raw({ verdict: 'caution', orderAdvice: '  ' }), new Set()).orderAdvice).toBeNull();
  });
});

describe('flow run diagnosis', () => {
  it('lists every step with its state and keeps only known failed steps', () => {
    const states = initialStates(definition, []);
    states.db = { ...states.db, status: 'success', startedAt: 0, endedAt: 30_000 };
    states.api = { ...states.api, status: 'failure', error: 'deployflow.run.error.pipeline' };
    const block = flowRunBlock({ name: 'Release', trigger: 'manual', startedAt: 0, endedAt: 60_000, error: null }, definition, states, []);
    expect(block).toContain('- db (deploy link l-db) "db" needs [] onFailure stop: success took 30s');
    expect(block).toContain('api (deploy link l-api) "api" needs [db] onFailure stop: failure error deployflow.run.error.pipeline');
    const raw: FlowDiagnosis = { summary: 's', failedStep: 'ghost', cause: 'pipeline', explanation: 'e', actions: [{ title: ' ', detail: 'x' }, { title: 'Fix', detail: 'd' }], retry: 'afterFix', rollback: ' ' };
    const result = diagnosisOfFlow(raw, new Set(['db', 'api']));
    expect(result.failedStep).toBeNull();
    expect(result.actions).toEqual([{ title: 'Fix', detail: 'd' }]);
    expect(result.rollback).toBeNull();
  });
});

describe('release topology', () => {
  const catalog = {
    links: [
      { id: 'l-db', resourceId: 'db' },
      { id: 'l-api', resourceId: 'api' },
    ],
    scenarios: [],
    resources: [
      { id: 'db', name: 'orders-db', kind: 'postgres' },
      { id: 'api', name: 'orders-api', kind: 'api' },
    ],
    uses: [{ from: 'api', to: 'db' }],
  };

  it('groups steps by resource, places dependencies first and aggregates status', () => {
    const { nodes, edges, loose } = releaseTopology([...definition.steps, { id: 'ok', name: 'ok', kind: 'approval', needs: [], onFailure: 'stop', timeoutMin: 60 } as unknown as FlowStep], catalog, (item) => (item.id === 'api' ? 'success' : item.id === 'watch' ? 'running' : null));
    const byId = Object.fromEntries(nodes.map((node) => [node.id, node]));
    expect(byId.api.steps.map((item) => item.id)).toEqual(['api', 'watch']);
    expect(byId.api.status).toBe('running');
    expect(byId.db.status).toBeNull();
    expect(byId.db.x).toBeLessThan(byId.api.x);
    expect(edges).toEqual([{ from: 'api', to: 'db' }]);
    expect(loose.map((item) => item.id)).toEqual(['ok']);
  });

  it('uses the saved topology layout when every resource has a position', () => {
    const { nodes } = releaseTopology(definition.steps, { ...catalog, layout: { db: { x: 500, y: 100 }, api: { x: 100, y: 100 } } }, () => null);
    const byId = Object.fromEntries(nodes.map((node) => [node.id, node]));
    expect(byId.api.x).toBeLessThan(byId.db.x);
  });
});
