import { describe, expect, it } from 'vitest';
import type { FlowDefinition, FlowStep } from '@/core/deployflow/model';
import { flowDefinitionSchema, graphIssues, layersOf, nextStepId } from '@/core/deployflow/model';
import type { FlowPlan } from '@/core/deployflow/plan';
import { plannedFlow } from '@/core/deployflow/plan';
import type { LinkFact, PreflightFacts } from '@/core/deployflow/preflight';
import { orderedDeploySteps, preflight } from '@/core/deployflow/preflight';
import type { StepStates } from '@/core/deployflow/run';
import { LATE_LIMIT_MS, dueDecision, nextRunOf, scheduleInputSchema, scheduleResultOf, upcoming } from '@/core/deployflow/schedule';
import { blankState, initialStates, outcome, plan, statesOf, stoppingFailure, timedOut } from '@/core/deployflow/run';

const deploy = (id: string, linkId: string, needs: string[] = [], extra: Partial<FlowStep> = {}): FlowStep => ({ id, name: id, kind: 'deploy', linkId, ref: null, inputs: {}, needs, onFailure: 'stop', timeoutMin: 60, ...extra }) as FlowStep;
const gate = (id: string, resourceId: string, needs: string[]): FlowStep => ({ id, name: id, kind: 'gate', resourceId, check: 'regression', minutes: 10, severity: 'CRIT', needs, onFailure: 'stop', timeoutMin: 60 });
const flow = (steps: FlowStep[], parallel = 4, rollbackOnFailure = false): FlowDefinition => ({ steps, parallel, rollbackOnFailure });

const link = (id: string, resourceId: string, repositoryId = 'repo-1', extra: Partial<LinkFact> = {}): LinkFact => ({ id, resourceId, resourceName: resourceId.toUpperCase(), repositoryId, repository: `acme/${repositoryId}`, workflow: 'deploy.yml', ref: null, tagPattern: null, environment: null, ...extra });

function facts(over: Partial<PreflightFacts> = {}): PreflightFacts {
  return {
    links: [link('l-db', 'db', 'repo-db'), link('l-api', 'api', 'repo-api'), link('l-web', 'web', 'repo-web'), link('l-worker', 'worker', 'repo-api')],
    scenarios: [{ id: 's1', name: 'checkout', resourceId: 'api' }],
    resources: ['db', 'api', 'web', 'worker'].map((id) => ({ id, name: id.toUpperCase(), kind: 'api', openIncidents: 0, criticalFindings: 0, recentRegression: false })),
    uses: [
      { from: 'api', to: 'db' },
      { from: 'web', to: 'api' },
    ],
    busyRepositories: [],
    ...over,
  };
}

const keys = (definition: FlowDefinition, input: PreflightFacts, selection: string[] = []) => preflight(definition, input, selection).issues.map((issue) => `${issue.level}:${issue.key.split('.').pop()}:${issue.step ?? '-'}`);

describe('release flow graph', () => {
  it('finds duplicate ids, unknown and self needs, and cycles', () => {
    expect(graphIssues([deploy('a', 'x'), deploy('a', 'y')]).map((issue) => issue.key)).toEqual(['deployflow.error.duplicateStep']);
    expect(graphIssues([deploy('a', 'x', ['ghost', 'a'])]).map((issue) => issue.key)).toEqual(['deployflow.error.unknownNeed', 'deployflow.error.selfNeed']);
    const cycle = graphIssues([deploy('a', 'x', ['c']), deploy('b', 'x', ['a']), deploy('c', 'x', ['b'])]);
    expect(cycle).toEqual([{ key: 'deployflow.error.cycle', step: 'a', other: 'a → c → b → a' }]);
    expect(graphIssues([deploy('a', 'x'), deploy('b', 'x', ['a'])])).toEqual([]);
  });

  it('lays out parallel steps side by side and dependent ones after', () => {
    const steps = [deploy('db', 'l'), deploy('api', 'l', ['db']), deploy('worker', 'l', ['db']), gate('verify', 'api', ['api', 'worker']), deploy('docs', 'l')];
    expect(layersOf(steps)).toEqual([['db', 'docs'], ['api', 'worker'], ['verify']]);
    expect(nextStepId(steps, 'Deploy API!')).toBe('deploy-api');
    expect(nextStepId([...steps, deploy('deploy-api', 'l')], 'deploy api')).toBe('deploy-api-2');
    expect(nextStepId(steps, '123')).toBe('step');
  });

  it('rejects definitions outside the limits', () => {
    expect(flowDefinitionSchema.safeParse({ steps: [] }).error?.issues[0]?.message).toBe('deployflow.error.noSteps');
    expect(flowDefinitionSchema.safeParse({ steps: [{ ...deploy('Bad Id', 'l') }] }).success).toBe(false);
    expect(flowDefinitionSchema.parse({ steps: [{ id: 'a', name: 'A', kind: 'wait' }] })).toMatchObject({ parallel: 4, rollbackOnFailure: false, steps: [{ minutes: 5, needs: [], onFailure: 'stop', timeoutMin: 60 }] });
  });
});

describe('release flow runs', () => {
  const definition = flow([deploy('db', 'l-db'), deploy('api', 'l-api', ['db']), deploy('worker', 'l-worker', ['db']), gate('verify', 'api', ['api']), deploy('web', 'l-web', ['verify'])], 4);

  it('starts what is ready within the parallel limit and waits for needs', () => {
    const states = initialStates(definition, []);
    expect(plan(definition, states, false)).toEqual({ start: ['db'], cancel: [] });
    states.db = { ...blankState('success') };
    expect(plan(definition, states, false).start).toEqual(['api', 'worker']);
    expect(plan({ ...definition, parallel: 1 }, states, false).start).toEqual(['api']);
    states.api = { ...blankState('running') };
    expect(plan({ ...definition, parallel: 1 }, states, false).start).toEqual([]);
  });

  it('cancels what follows a stopping failure, keeps going past an optional one, and reports the outcome', () => {
    const states: StepStates = { ...initialStates(definition, []), db: blankState('success'), api: blankState('failure'), worker: blankState('running') };
    expect(stoppingFailure(definition, states)).toBe(true);
    expect(plan(definition, states, true)).toEqual({ start: [], cancel: ['verify', 'web'] });
    const optional = flow(definition.steps.map((step) => (step.id === 'api' ? { ...step, onFailure: 'continue' as const } : step)));
    expect(stoppingFailure(optional, states)).toBe(false);
    expect(plan(optional, states, false).start).toEqual(['verify']);
    const finished: StepStates = { db: blankState('success'), api: blankState('success'), worker: blankState('success'), verify: blankState('success'), web: blankState('success') };
    expect(outcome(definition, finished)).toBe('success');
    expect(outcome(definition, { ...finished, web: blankState('running') })).toBeNull();
    expect(outcome(definition, { ...finished, worker: blankState('failure') })).toBe('failure');
    expect(outcome(definition, { ...finished, web: blankState('cancelled') })).toBe('cancelled');
  });

  it('closes a waiting approval and a running wait when the run stops, but keeps running deploys', () => {
    const approval = { id: 'ok', name: 'ok', kind: 'approval', note: '', needs: [], onFailure: 'stop', timeoutMin: 720 } as unknown as FlowStep;
    const pause = { id: 'pause', name: 'pause', kind: 'wait', minutes: 30, needs: [], onFailure: 'stop', timeoutMin: 60 } as unknown as FlowStep;
    const halting = flow([deploy('db', 'l-db'), deploy('api', 'l-api'), approval, pause]);
    const states: StepStates = { db: blankState('failure'), api: blankState('running'), ok: blankState('waiting'), pause: blankState('running') };
    expect(plan(halting, states, true)).toEqual({ start: [], cancel: ['ok', 'pause'] });
    expect(plan(halting, states, false)).toEqual({ start: [], cancel: [] });
  });

  it('skips unselected steps in a partial run and lets the rest go on without them', () => {
    const states = initialStates(definition, ['api', 'verify']);
    expect(Object.entries(states).map(([id, state]) => `${id}:${state.status}`)).toEqual(['db:skipped', 'api:pending', 'worker:skipped', 'verify:pending', 'web:skipped']);
    expect(plan(definition, states, false).start).toEqual(['api']);
    expect(statesOf({ api: { status: 'bogus' } }, definition).api.status).toBe('pending');
  });

  it('times steps out by their own limits', () => {
    const wait: FlowStep = { id: 'w', name: 'w', kind: 'wait', minutes: 10, needs: [], onFailure: 'stop', timeoutMin: 1 };
    expect(timedOut(wait, { ...blankState('running'), startedAt: 0 }, 14 * 60_000)).toBe(false);
    expect(timedOut(wait, { ...blankState('running'), startedAt: 0 }, 16 * 60_000)).toBe(true);
    expect(timedOut(deploy('d', 'l', [], { timeoutMin: 5 }), { ...blankState('running'), startedAt: 0 }, 6 * 60_000)).toBe(true);
    expect(timedOut(deploy('d', 'l'), blankState('pending'), 10 ** 12)).toBe(false);
  });
});

describe('release flow preflight', () => {
  it('passes a flow that deploys dependencies first and checks every deploy', () => {
    const good = flow([deploy('db', 'l-db'), gate('db-ok', 'db', ['db']), deploy('api', 'l-api', ['db-ok']), { id: 'checkout', name: 'checkout', kind: 'test', scenarioId: 's1', needs: ['api'], onFailure: 'stop', timeoutMin: 60 }]);
    expect(preflight(good, facts())).toMatchObject({ ok: true, issues: [] });
  });

  it('warns when a service goes out before what it uses, or two deploys of one repository overlap', () => {
    const parallel = flow([deploy('api', 'l-api'), deploy('db', 'l-db'), deploy('worker', 'l-worker')]);
    const found = keys(parallel, facts());
    expect(found).toContain('warn:dependencyOrder:api');
    expect(found).toContain('warn:sameRepositoryParallel:api');
    expect(found.filter((key) => key.startsWith('info:unverified'))).toHaveLength(3);
    const reversed = flow([deploy('api', 'l-api'), deploy('db', 'l-db', ['api'])]);
    expect(keys(reversed, facts())).toContain('warn:dependencyOrder:api');
    const ordered = flow([deploy('db', 'l-db'), deploy('api', 'l-api', ['db'])]);
    expect(keys(ordered, facts()).some((key) => key.includes('dependencyOrder'))).toBe(false);
    const transitive = flow([deploy('web', 'l-web'), deploy('db', 'l-db')]);
    expect(keys(transitive, facts())).toContain('warn:dependencyOrder:web');
  });

  it('blocks missing targets and untagged tag deploys, and reports the state of the targets', () => {
    const input = facts({
      links: [link('l-api', 'api', 'repo-api', { tagPattern: 'v*' }), link('l-db', 'db', 'repo-db', { workflow: null })],
      resources: [
        { id: 'api', name: 'API', kind: 'api', openIncidents: 2, criticalFindings: 1, recentRegression: true },
        { id: 'db', name: 'DB', kind: 'postgres', openIncidents: 0, criticalFindings: 0, recentRegression: false },
      ],
      busyRepositories: ['repo-api'],
    });
    const result = preflight(flow([deploy('api', 'l-api'), deploy('db', 'l-db'), deploy('gone', 'l-missing'), gate('g', 'nowhere', [])]), input);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => `${issue.level}:${issue.key.split('.').pop()}:${issue.step}`)).toEqual(
      expect.arrayContaining(['error:tagRequired:api', 'error:noWorkflow:db', 'error:missingLink:gone', 'error:missingResource:g', 'warn:openIncident:api', 'warn:criticalFindings:api', 'warn:recentRegression:api', 'warn:busyRepository:api']),
    );
    expect(result.issues[0].level).toBe('error');
    expect(preflight(flow([deploy('api', 'l-api', [], { ref: 'v1.2.0' })]), input).issues.some((issue) => issue.key.endsWith('tagRequired'))).toBe(false);
  });

  it('checks a partial selection', () => {
    const definition = flow([deploy('db', 'l-db'), deploy('api', 'l-api', ['db']), gate('verify', 'api', ['api'])]);
    expect(keys(definition, facts(), ['api', 'verify'])).toEqual(['warn:skippedNeed:api']);
    expect(keys(definition, facts(), ['nope'])).toContain('error:unknownSelection:nope');
  });

  it('builds a project release that deploys dependencies first and verifies each service', () => {
    const steps = orderedDeploySteps([link('l-web', 'web', 'repo-web'), link('l-api', 'api', 'repo-api'), link('l-db', 'db', 'repo-db')], facts().uses, true);
    expect(steps.map((step) => `${step.id}<${step.needs.join(',')}`)).toEqual(['deploy-web<verify-api,verify-db', 'verify-web<deploy-web', 'deploy-api<verify-db', 'verify-api<deploy-api', 'deploy-db<', 'verify-db<deploy-db']);
    expect(graphIssues(steps)).toEqual([]);
    const plain = orderedDeploySteps([link('l-api', 'api'), link('l-db', 'db')], facts().uses, false);
    expect(plain.map((step) => `${step.id}<${step.needs.join(',')}`)).toEqual(['deploy-api<deploy-db', 'deploy-db<']);
  });
});

describe('release flow planning', () => {
  const catalog = { links: [link('l-db', 'db'), link('l-api', 'api')], scenarios: [{ id: 's1', name: 'checkout', type: 'http', resourceId: 'api', resourceName: 'API' }], resources: [{ id: 'api', name: 'API', kind: 'api' }], uses: [] };
  const raw = (over: Record<string, unknown>) => ({ id: 'x', name: 'X', kind: 'wait' as const, needs: [] as string[], onFailure: null, timeoutMin: null, linkId: null, ref: null, scenarioId: null, resourceId: null, check: null, minutes: null, note: null, ...over }) as FlowPlan['steps'][number];

  it('keeps only steps that point at this project and rewires needs around the dropped ones', () => {
    const planned = plannedFlow(
      {
        name: ' Release ',
        summary: 'db, then api',
        parallel: 99,
        rollbackOnFailure: true,
        gaps: ['No target for the web app.'],
        schedule: { cron: ' 0 2 * * * ', timeZone: 'Europe/Istanbul' },
        steps: [
          raw({ id: 'db', name: 'Deploy DB', kind: 'deploy', linkId: 'l-db' }),
          raw({ id: 'ghost', name: 'Deploy ghost', kind: 'deploy', linkId: 'invented', needs: ['db'] }),
          raw({ id: 'API Deploy', name: 'Deploy API', kind: 'deploy', linkId: 'l-api', needs: ['ghost'], ref: ' v2 ' }),
          raw({ id: 'check', name: 'Checkout', kind: 'test', scenarioId: 's1', needs: ['API Deploy'] }),
          raw({ id: 'verify', name: 'Verify', kind: 'gate', resourceId: 'api', needs: ['check'], minutes: 999 }),
          raw({ id: 'bad-test', name: 'Bad', kind: 'test', scenarioId: 'nope' }),
        ],
      },
      catalog,
    );
    expect(planned.name).toBe('Release');
    expect(planned.definition.parallel).toBe(10);
    expect(planned.definition.rollbackOnFailure).toBe(true);
    expect(planned.dropped).toEqual([
      { step: 'Deploy ghost', reason: 'link' },
      { step: 'Bad', reason: 'scenario' },
    ]);
    expect(planned.definition.steps.map((step) => `${step.id}<${step.needs.join(',')}`)).toEqual(['db<', 'api-deploy<db', 'check<api-deploy', 'verify<check']);
    expect(planned.definition.steps[1]).toMatchObject({ kind: 'deploy', ref: 'v2' });
    expect(planned.definition.steps[3]).toMatchObject({ kind: 'gate', minutes: 240, check: 'regression' });
    expect(planned.gaps).toEqual(['No target for the web app.']);
    expect(planned.schedule).toEqual({ cron: '0 2 * * *', timeZone: 'Europe/Istanbul' });
  });

  it('breaks a cycle Claude wrote by keeping only needs on earlier steps', () => {
    const planned = plannedFlow({ name: 'x', summary: '', parallel: null, rollbackOnFailure: null, gaps: [], schedule: { cron: 'every night', timeZone: null }, steps: [raw({ id: 'a', needs: ['b'] }), raw({ id: 'b', needs: ['a'] })] }, catalog);
    expect(graphIssues(planned.definition.steps)).toEqual([]);
    expect(planned.definition.steps.map((step) => step.needs)).toEqual([[], ['a']]);
    expect(planned.schedule).toBeNull();
  });
});

describe('scheduled deploys', () => {
  const at = (iso: string) => Date.parse(iso);

  it('finds the next run of a repeating or one-time schedule in its time zone', () => {
    const from = at('2026-12-18T12:00:00Z');
    expect(nextRunOf({ cron: '0 2 * * *', runAt: null, timeZone: 'Europe/Istanbul', enabled: true, lastRunAt: null }, from)).toBe(at('2026-12-18T23:00:00Z'));
    expect(upcoming({ cron: '0 22 * * 1-5', runAt: null, timeZone: 'UTC', enabled: true, lastRunAt: null }, from, 3)).toEqual([at('2026-12-18T22:00:00Z'), at('2026-12-21T22:00:00Z'), at('2026-12-22T22:00:00Z')]);
    expect(nextRunOf({ cron: '0 2 * * *', runAt: null, timeZone: 'UTC', enabled: false, lastRunAt: null }, from)).toBeNull();
    const once = at('2026-12-19T01:30:00Z');
    expect(nextRunOf({ cron: null, runAt: once, timeZone: 'UTC', enabled: true, lastRunAt: null }, from)).toBe(once);
    expect(nextRunOf({ cron: null, runAt: once, timeZone: 'UTC', enabled: true, lastRunAt: once + 1000 }, from)).toBeNull();
    expect(upcoming({ cron: null, runAt: from - 1, timeZone: 'UTC', enabled: true, lastRunAt: null }, from, 3)).toEqual([]);
  });

  it('runs a due schedule and calls one that is over an hour late missed', () => {
    expect(dueDecision(1000, 999)).toBeNull();
    expect(dueDecision(1000, 1000 + 30 * 60_000)).toEqual({ kind: 'run' });
    expect(dueDecision(1000, 1000 + LATE_LIMIT_MS + 1)).toEqual({ kind: 'missed' });
  });

  it('validates what to run and when', () => {
    const base = { name: 'Nightly', mode: 'flow', flowId: 'f1', timing: 'cron', cron: '0 2 * * *', timeZone: 'Europe/Istanbul' };
    expect(scheduleInputSchema.parse(base)).toMatchObject({ enabled: true, skipIfIncident: true, verify: true, selection: [], linkIds: [] });
    const message = (value: object) => scheduleInputSchema.safeParse(value).error?.issues[0]?.message;
    expect(message({ ...base, flowId: null })).toBe('deployflow.schedule.error.flow');
    expect(message({ ...base, mode: 'project' })).toBe('deployflow.schedule.error.links');
    expect(message({ ...base, cron: 'every night' })).toBe('deployflow.schedule.error.cron');
    expect(message({ ...base, timing: 'once' })).toBe('deployflow.schedule.error.runAt');
    expect(message({ ...base, timeZone: 'Mars/Base' })).toBe('deployflow.schedule.error.timeZone');
    expect(scheduleResultOf('skippedIncident')).toBe('skippedIncident');
    expect(scheduleResultOf('whatever')).toBeNull();
  });
});
