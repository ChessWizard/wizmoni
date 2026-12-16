import { describe, expect, it } from 'vitest';
import { RERUN_WINDOW_MS, checkInputs, dispatchSpec, initialValues, pickStarted, rollbackChoice, startSchema, workflowPathOf } from '@/core/delivery/dispatch';

const WORKFLOW = `name: Deploy
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      image_tag:
        description: Image to deploy
        required: true
      environment:
        type: environment
        required: true
      dry_run:
        type: boolean
        default: false
      level:
        type: choice
        options: [low, high]
        default: low
      replicas:
        type: number
        required: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - run: echo deploy
`;

describe('dispatchSpec', () => {
  it('reads every input with its type, default, options and whether it is required', () => {
    const spec = dispatchSpec(WORKFLOW);
    expect(spec.state).toBe('ok');
    if (spec.state !== 'ok') return;
    expect(spec.fields).toEqual([
      { name: 'image_tag', type: 'string', description: 'Image to deploy', required: true, default: null, options: [] },
      { name: 'environment', type: 'environment', description: null, required: true, default: null, options: [] },
      { name: 'dry_run', type: 'boolean', description: null, required: false, default: 'false', options: [] },
      { name: 'level', type: 'choice', description: null, required: false, default: 'low', options: ['low', 'high'] },
      { name: 'replicas', type: 'number', description: null, required: false, default: null, options: [] },
    ]);
  });

  it('accepts workflow_dispatch written as a string, a list or a key without inputs', () => {
    expect(dispatchSpec('on: workflow_dispatch\njobs: {}\n')).toEqual({ state: 'ok', fields: [] });
    expect(dispatchSpec('on: [push, workflow_dispatch]\n')).toEqual({ state: 'ok', fields: [] });
    expect(dispatchSpec('on:\n  workflow_dispatch:\n  push: {}\n')).toEqual({ state: 'ok', fields: [] });
  });

  it('tells a workflow without workflow_dispatch from one that is not YAML', () => {
    expect(dispatchSpec('on:\n  push:\n    branches: [main]\n')).toEqual({ state: 'none' });
    expect(dispatchSpec('on: [push]\n')).toEqual({ state: 'none' });
    expect(dispatchSpec('on: [push\n  : :')).toEqual({ state: 'invalid' });
    expect(dispatchSpec('just text')).toEqual({ state: 'invalid' });
  });

  it('treats an unknown type as text and a boolean without a default as false', () => {
    const spec = dispatchSpec('on:\n  workflow_dispatch:\n    inputs:\n      a:\n        type: secret\n      b:\n        type: boolean\n');
    expect(spec.state === 'ok' && spec.fields.map((field) => [field.name, field.type, field.default])).toEqual([
      ['a', 'string', null],
      ['b', 'boolean', 'false'],
    ]);
  });
});

describe('initialValues and checkInputs', () => {
  const spec = dispatchSpec(WORKFLOW);
  const fields = spec.state === 'ok' ? spec.fields : [];

  it('starts from saved values, then defaults, and names saved keys the workflow no longer declares', () => {
    expect(initialValues(fields, { image_tag: 'v1.4.0', old_flag: 'yes' })).toEqual({
      values: { image_tag: 'v1.4.0', environment: '', dry_run: 'false', level: 'low', replicas: '' },
      ignored: ['old_flag'],
    });
  });

  it('sends only filled values and leaves the rest to the workflow defaults', () => {
    expect(checkInputs(fields, { image_tag: 'v1', environment: 'production', dry_run: 'true', level: '', replicas: ' 3 ' }, ['production', 'staging'])).toEqual({
      inputs: { image_tag: 'v1', environment: 'production', dry_run: 'true', replicas: '3' },
      problems: [],
    });
  });

  it('names each input that is missing, unknown or out of its type', () => {
    const result = checkInputs(fields, { image_tag: '', environment: 'qa', dry_run: 'maybe', level: 'mid', replicas: 'many', extra: 'x' }, ['production']);
    expect(result.problems).toEqual([
      { key: 'delivery.dispatch.error.unknown', input: 'extra' },
      { key: 'delivery.dispatch.error.required', input: 'image_tag' },
      { key: 'delivery.dispatch.error.environment', input: 'environment' },
      { key: 'delivery.dispatch.error.boolean', input: 'dry_run' },
      { key: 'delivery.dispatch.error.choice', input: 'level' },
      { key: 'delivery.dispatch.error.number', input: 'replicas' },
    ]);
  });

  it('accepts any environment name when the repository list could not be read', () => {
    expect(checkInputs(fields, { image_tag: 'v1', environment: 'anything' }, null).problems).toEqual([]);
  });
});

describe('workflowPathOf and startSchema', () => {
  it('turns a file name or path into the workflow path and refuses anything else', () => {
    expect(workflowPathOf('.github/workflows/deploy.yml')).toBe('.github/workflows/deploy.yml');
    expect(workflowPathOf('deploy.yaml')).toBe('.github/workflows/deploy.yaml');
    expect(workflowPathOf('.github/workflows/deploy.yml@refs/heads/main')).toBe('.github/workflows/deploy.yml');
    expect(workflowPathOf('Deploy')).toBeNull();
    expect(workflowPathOf('dynamic/pages/pages-build-deployment')).toBeNull();
  });

  it('checks the ref and input keys of a start request', () => {
    expect(startSchema.safeParse({ repositoryId: 'r', workflow: 'deploy.yml', ref: 'main', inputs: { a: '1' } }).success).toBe(true);
    expect(startSchema.safeParse({ repositoryId: 'r', workflow: 'deploy.yml', ref: 'bad ref', inputs: {} }).success).toBe(false);
    expect(startSchema.safeParse({ repositoryId: 'r', workflow: 'deploy.yml', ref: 'main', inputs: { 'bad key': '1' } }).success).toBe(false);
    expect(startSchema.parse({ repositoryId: 'r', workflow: 'deploy.yml', ref: '' }).ref).toBeNull();
  });
});

describe('pickStarted', () => {
  const sentAt = Date.parse('2026-12-16T10:00:00Z');
  it('picks the newest manual run on the ref that began around the dispatch', () => {
    const runs = [
      { externalId: 'old', createdAt: sentAt - 60_000, event: 'workflow_dispatch', branch: 'main' },
      { externalId: 'push', createdAt: sentAt + 1_000, event: 'push', branch: 'main' },
      { externalId: 'other-ref', createdAt: sentAt + 2_000, event: 'workflow_dispatch', branch: 'release' },
      { externalId: 'ours', createdAt: sentAt + 1_500, event: 'workflow_dispatch', branch: 'main' },
      { externalId: 'early', createdAt: sentAt - 2_000, event: 'workflow_dispatch', branch: 'main' },
    ];
    expect(pickStarted(runs, sentAt, 'main')?.externalId).toBe('ours');
    expect(pickStarted(runs.slice(0, 3), sentAt, 'main')).toBeNull();
  });
});

describe('rollbackChoice', () => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const item = (runId: string, revision: string | null, hoursAgo: number, startedDaysAgo?: number) => ({ runId, number: Number(runId.replace(/\D/g, '')) || 1, revision, at: now - hoursAgo * 3_600_000, runStartedAt: startedDaysAgo === undefined ? null : now - startedDaysAgo * 86_400_000, branch: 'main', author: 'ana' });

  it('goes back to the newest earlier deploy of a different commit', () => {
    const choice = rollbackChoice([item('r3', 'ccc', 1), item('r2', 'ccc', 5), item('r1', 'bbb', 30), item('r0', 'aaa', 60)], now);
    expect(choice.state).toBe('ready');
    if (choice.state === 'none') return;
    expect([choice.current.runId, choice.target.runId]).toEqual(['r3', 'r1']);
  });

  it('has nothing to go back to with one deploy or one commit', () => {
    expect(rollbackChoice([], now)).toEqual({ state: 'none', current: null });
    expect(rollbackChoice([item('r1', 'aaa', 1), item('r0', 'aaa', 9)], now).state).toBe('none');
  });

  it('refuses a run GitHub no longer re-runs', () => {
    const choice = rollbackChoice([item('r2', 'bbb', 1), item('r1', 'aaa', 24 * 31, 31)], now);
    expect(choice.state).toBe('expired');
    expect(rollbackChoice([item('r2', 'bbb', 1), item('r1', 'aaa', 24, (RERUN_WINDOW_MS - 3_600_000) / 86_400_000)], now).state).toBe('ready');
  });
});
