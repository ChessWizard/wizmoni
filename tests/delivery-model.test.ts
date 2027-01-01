import { describe, expect, it } from 'vitest';
import { githubErrorKey, runRecord, tokenExpiry } from '@/core/delivery/github';
import type { RunFacts } from '@/core/delivery/model';
import {
  BACKFILL_MS,
  orderBranches,
  connectionSchema,
  deployLinks,
  deployTargets,
  linkBranch,
  matchingTags,
  tagMatches,
  dispatchSchema,
  hostLabel,
  inputsText,
  linkSchema,
  parseInputs,
  pipelineState,
  pipelineStats,
  signature,
  splitFullName,
  syncEveryMs,
  tokenKind,
  workflowFile,
  workflowMatches,
} from '@/core/delivery/model';

const TOKEN = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';

function run(patch: Partial<RunFacts> = {}): RunFacts {
  return {
    workflow: 'Deploy',
    workflowPath: '.github/workflows/deploy.yml',
    event: 'push',
    branch: 'main',
    status: 'completed',
    conclusion: 'success',
    finishedAt: new Date('2026-12-10T10:00:00Z'),
    ...patch,
  };
}

const LINK = { resourceId: 'api', workflow: '.github/workflows/deploy.yml', ref: null, createdAt: new Date('2026-12-11T00:00:00Z') };

describe('pipeline states', () => {
  it('maps GitHub status and conclusion to one state', () => {
    expect(pipelineState('completed', 'success')).toBe('success');
    expect(pipelineState('completed', 'failure')).toBe('failure');
    expect(pipelineState('completed', 'timed_out')).toBe('failure');
    expect(pipelineState('completed', 'startup_failure')).toBe('failure');
    expect(pipelineState('completed', 'cancelled')).toBe('cancelled');
    expect(pipelineState('completed', 'skipped')).toBe('skipped');
    expect(pipelineState('completed', 'action_required')).toBe('waiting');
    expect(pipelineState('completed', 'stale')).toBe('neutral');
    expect(pipelineState('completed', null)).toBe('neutral');
    expect(pipelineState('waiting', null)).toBe('waiting');
    expect(pipelineState('in_progress', null)).toBe('running');
    expect(pipelineState('queued', null)).toBe('queued');
    expect(pipelineState('requested', null)).toBe('queued');
    expect(pipelineState('pending', null)).toBe('queued');
  });

  it('polls faster while something runs and backs off after an error', () => {
    expect(syncEveryMs(true, false)).toBe(20_000);
    expect(syncEveryMs(false, false)).toBe(120_000);
    expect(syncEveryMs(true, true)).toBe(300_000);
  });
});

describe('deploy matching', () => {
  it('matches a workflow by path, file name or display name', () => {
    expect(workflowFile('.github/workflows/deploy.yml@refs/heads/main')).toBe('deploy.yml');
    expect(workflowMatches({ workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml@refs/heads/main' }, '.github/workflows/deploy.yml')).toBe(true);
    expect(workflowMatches({ workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml' }, 'deploy.yml')).toBe(true);
    expect(workflowMatches({ workflow: 'Deploy prod', workflowPath: null }, 'deploy PROD')).toBe(true);
    expect(workflowMatches({ workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml' }, '.github/workflows/test.yml')).toBe(false);
    expect(workflowMatches({ workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml' }, null)).toBe(false);
  });

  it('records a successful run on the deploy branch as a deploy of each linked server', () => {
    expect(deployTargets(run(), [LINK, { ...LINK, resourceId: 'worker' }], 'main')).toEqual(['api', 'worker']);
    expect(deployTargets(run({ branch: 'release' }), [{ ...LINK, ref: 'release' }], 'main')).toEqual(['api']);
    expect(deployTargets(run({ workflowPath: '.github/workflows/test.yml', workflow: 'Test' }), [LINK], 'main')).toEqual([]);
  });

  it('ignores failures, pull requests, other branches and runs older than the backfill window', () => {
    expect(deployTargets(run({ conclusion: 'failure' }), [LINK], 'main')).toEqual([]);
    expect(deployTargets(run({ event: 'pull_request' }), [LINK], 'main')).toEqual([]);
    expect(deployTargets(run({ branch: 'feature/x' }), [LINK], 'main')).toEqual([]);
    expect(deployTargets(run({ status: 'in_progress', conclusion: null }), [LINK], 'main')).toEqual([]);
    expect(deployTargets(run({ finishedAt: new Date(LINK.createdAt.getTime() - BACKFILL_MS - 1000) }), [LINK], 'main')).toEqual([]);
    expect(deployTargets(run({ finishedAt: new Date(LINK.createdAt.getTime() - BACKFILL_MS + 1000) }), [LINK], 'main')).toEqual(['api']);
    expect(deployTargets(run({ finishedAt: null }), [LINK], 'main')).toEqual([]);
  });

  it('names the servers a run would deploy, whatever its result', () => {
    expect(deployLinks(run({ conclusion: 'failure' }), [LINK], 'main')).toHaveLength(1);
    expect(deployLinks(run({ event: 'pull_request_target' }), [LINK], 'main')).toHaveLength(0);
    expect(deployLinks(run({ branch: 'dev' }), [LINK], 'main')).toHaveLength(0);
  });

  it('counts runs started by a tag that matches the link pattern', () => {
    const tagged = { ...LINK, tagPattern: 'v*' };
    expect(deployTargets(run({ branch: 'v1.4.0' }), [tagged], 'main')).toEqual(['api']);
    expect(deployTargets(run({ branch: 'main' }), [tagged], 'main')).toEqual([]);
    expect(deployTargets(run({ branch: 'release-1' }), [tagged], 'main')).toEqual([]);
    expect(deployTargets(run({ branch: 'v1.4.0', conclusion: 'failure' }), [tagged], 'main')).toEqual([]);
    expect(deployLinks(run({ branch: 'v2.0.0-rc.1' }), [tagged], 'main')).toHaveLength(1);
  });

  it('keeps the branch when a link has both a branch and a tag pattern', () => {
    const both = { ...LINK, ref: 'develop', tagPattern: 'v*' };
    expect(deployTargets(run({ branch: 'develop' }), [both], 'main')).toEqual(['api']);
    expect(deployTargets(run({ branch: 'v3.0.0' }), [both], 'main')).toEqual(['api']);
    expect(deployTargets(run({ branch: 'main' }), [both], 'main')).toEqual([]);
  });

  it('gives a tag-only link no branch, so a merge does not deploy it', () => {
    expect(linkBranch({ ref: null, tagPattern: 'v*' }, 'main')).toBeNull();
    expect(linkBranch({ ref: null, tagPattern: null }, 'main')).toBe('main');
    expect(linkBranch({ ref: 'develop', tagPattern: 'v*' }, 'main')).toBe('develop');
  });
});

describe('tag patterns', () => {
  it('matches * and ? and treats every other character literally', () => {
    expect(tagMatches('v*', 'v1.4.0')).toBe(true);
    expect(tagMatches('v*', 'release-v1')).toBe(false);
    expect(tagMatches('v?.*', 'v1.4.0')).toBe(true);
    expect(tagMatches('v?.*', 'v10.4.0')).toBe(false);
    expect(tagMatches('release-*.*', 'release-2026.12')).toBe(true);
    expect(tagMatches('v1.0', 'v1x0')).toBe(false);
    expect(tagMatches('api/v*', 'api/v2')).toBe(true);
    expect(tagMatches(null, 'v1')).toBe(false);
    expect(tagMatches('v*', null)).toBe(false);
  });

  it('lists the matching tags newest version first', () => {
    expect(matchingTags('v*', ['v1.2.0', 'v1.10.0', 'latest', 'v1.9.3', 'v1.10.0'])).toEqual(['v1.10.0', 'v1.9.3', 'v1.2.0']);
    expect(matchingTags(null, ['v1'])).toEqual([]);
  });

  it('validates the pattern on the link form', () => {
    expect(linkSchema.parse({ repositoryId: 'r', resourceId: 'a', tagPattern: ' v* ' }).tagPattern).toBe('v*');
    expect(linkSchema.parse({ repositoryId: 'r', resourceId: 'a', tagPattern: '' }).tagPattern).toBeNull();
    expect(linkSchema.parse({ repositoryId: 'r', resourceId: 'a' }).tagPattern).toBeNull();
    expect(linkSchema.safeParse({ repositoryId: 'r', resourceId: 'a', tagPattern: 'v *' }).success).toBe(false);
    expect(linkSchema.safeParse({ repositoryId: 'r', resourceId: 'a', tagPattern: 'v..*' }).success).toBe(false);
  });
});

describe('forms', () => {
  it('accepts a token, trims an Enterprise address and refuses plain http', () => {
    expect(connectionSchema.parse({ name: 'GitHub', token: TOKEN })).toEqual({ name: 'GitHub', token: TOKEN, apiUrl: null });
    expect(connectionSchema.parse({ name: 'GHES', token: TOKEN, apiUrl: 'https://git.example.com/api/v3/' }).apiUrl).toBe('https://git.example.com/api/v3');
    expect(connectionSchema.safeParse({ name: 'GHES', token: TOKEN, apiUrl: 'http://git.example.com/api/v3' }).success).toBe(false);
    expect(connectionSchema.safeParse({ name: 'GitHub', token: 'short' }).error?.issues[0].message).toBe('delivery.error.token');
    expect(connectionSchema.safeParse({ name: 'GitHub', token: `${TOKEN} x` }).success).toBe(false);
    expect(connectionSchema.safeParse({ name: '', token: TOKEN }).error?.issues[0].message).toBe('delivery.error.name');
  });

  it('reads owner/name from a name or a GitHub address', () => {
    expect(splitFullName('acme/payments-api')).toEqual({ owner: 'acme', name: 'payments-api' });
    expect(splitFullName('https://github.com/acme/payments-api.git')).toEqual({ owner: 'acme', name: 'payments-api' });
    expect(splitFullName('acme')).toBeNull();
    expect(splitFullName('acme/pay ments')).toBeNull();
  });

  it('validates links and dispatch input', () => {
    const link = linkSchema.parse({ repositoryId: 'r', resourceId: 's', workflow: ' ', ref: '', environment: 'production', paths: ['svc/**'], inputs: { image_tag: 'v1' } });
    expect(link).toEqual({ repositoryId: 'r', resourceId: 's', workflow: null, ref: null, tagPattern: null, environment: 'production', paths: ['svc/**'], inputs: { image_tag: 'v1' } });
    expect(linkSchema.safeParse({ repositoryId: 'r', resourceId: 's', ref: 'main..x' }).error?.issues[0].message).toBe('delivery.error.ref');
    expect(linkSchema.safeParse({ repositoryId: 'r', resourceId: 's', inputs: { 'bad key': 'x' } }).error?.issues[0].message).toBe('delivery.error.inputs');
    expect(linkSchema.safeParse({ repositoryId: 'r', resourceId: '' }).error?.issues[0].message).toBe('delivery.error.resource');
    expect(dispatchSchema.parse({ linkId: 'l', ref: 'release/1.2' })).toEqual({ linkId: 'l', ref: 'release/1.2', inputs: {} });
  });

  it('turns key=value lines into inputs and back', () => {
    expect(parseInputs('image_tag=v1.2\n\n dry_run = false \nnote=a=b')).toEqual({ image_tag: 'v1.2', dry_run: 'false', note: 'a=b' });
    expect(parseInputs('no equals sign')).toBeNull();
    expect(parseInputs('=value')).toBeNull();
    expect(parseInputs('9bad=1')).toBeNull();
    expect(inputsText({ image_tag: 'v1', dry: true, skip: { nested: 1 } })).toBe('image_tag=v1\ndry=true');
    expect(inputsText(null)).toBe('');
  });
});

describe('statistics', () => {
  it('counts runs, success rate, median duration, deploys and waiting approvals', () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 10, 10, minutes));
    const stats = pipelineStats([
      { status: 'completed', conclusion: 'success', startedAt: at(0), finishedAt: at(4), deployedAt: at(4), deployTarget: true },
      { status: 'completed', conclusion: 'failure', startedAt: at(10), finishedAt: at(12), deployedAt: null, deployTarget: true },
      { status: 'completed', conclusion: 'success', startedAt: at(20), finishedAt: at(26), deployedAt: null, deployTarget: false },
      { status: 'completed', conclusion: 'skipped', startedAt: at(30), finishedAt: at(30), deployedAt: null, deployTarget: false },
      { status: 'waiting', conclusion: null, startedAt: at(40), finishedAt: null, deployedAt: null, deployTarget: true },
      { status: 'in_progress', conclusion: null, startedAt: at(50), finishedAt: null, deployedAt: null, deployTarget: false },
    ]);
    expect(stats).toEqual({ runs: 6, finished: 3, successPct: 66.7, medianMs: 240_000, deploys: 1, failedDeploys: 1, waiting: 1, active: 2 });
    expect(pipelineStats([])).toEqual({ runs: 0, finished: 0, successPct: null, medianMs: null, deploys: 0, failedDeploys: 0, waiting: 0, active: 0 });
  });
});

describe('GitHub details', () => {
  it('names token kinds and hosts and signs comments', () => {
    expect(tokenKind('ghp_x')).toBe('classic');
    expect(tokenKind(TOKEN)).toBe('fine-grained');
    expect(tokenKind('ghs_x')).toBe('app');
    expect(tokenKind('abc')).toBe('unknown');
    expect(hostLabel(null)).toBe('github.com');
    expect(hostLabel('https://git.example.com/api/v3')).toBe('git.example.com');
    expect(signature('Looks good', 'Wizard <admin>')).toBe('Looks good\n\n<sub>Sent from wizmoni by Wizard admin</sub>');
    expect(signature('  ', 'Wizard')).toBe('<sub>Sent from wizmoni by Wizard</sub>');
  });

  it('maps GitHub errors to messages', () => {
    expect(githubErrorKey(401, null)).toBe('delivery.error.unauthorized');
    expect(githubErrorKey(403, '0')).toBe('delivery.error.rateLimited');
    expect(githubErrorKey(429, null)).toBe('delivery.error.rateLimited');
    expect(githubErrorKey(403, '4999')).toBe('delivery.error.forbidden');
    expect(githubErrorKey(404, null)).toBe('delivery.error.notFound');
    expect(githubErrorKey(409, null)).toBe('delivery.error.conflict');
    expect(githubErrorKey(422, null)).toBe('delivery.error.invalid');
    expect(githubErrorKey(502, null)).toBe('delivery.error.upstream');
  });

  it('reads the token expiry header in either form', () => {
    expect(tokenExpiry('2027-01-15 09:30:00 UTC')).toBe('2027-01-15T09:30:00.000Z');
    expect(tokenExpiry('2027-01-15 09:30:00 -0700')).toBe('2027-01-15T16:30:00.000Z');
    expect(tokenExpiry(null)).toBeNull();
    expect(tokenExpiry('soon')).toBeNull();
  });

  it('turns a workflow run into a record', () => {
    const record = runRecord({
      id: 9876543210,
      name: 'Deploy',
      display_title: 'Merge pull request #42',
      run_number: 311,
      run_attempt: 2,
      event: 'push',
      status: 'completed',
      conclusion: 'success',
      head_branch: 'main',
      head_sha: 'a1b2c3d4e5f6a7b8c9d0',
      path: '.github/workflows/deploy.yml',
      html_url: 'https://github.com/acme/api/actions/runs/9876543210',
      created_at: '2026-12-10T10:00:00Z',
      updated_at: '2026-12-10T10:06:00Z',
      run_started_at: '2026-12-10T10:01:00Z',
      actor: { login: 'wizard' },
      triggering_actor: { login: 'grace' },
      pull_requests: [{ number: 42 }],
    });
    expect(record).toMatchObject({ externalId: '9876543210', number: 311, attempt: 2, workflow: 'Deploy', actor: 'grace', pullNumbers: [42], branch: 'main' });
    expect(record.startedAt?.toISOString()).toBe('2026-12-10T10:01:00.000Z');
    expect(record.finishedAt?.toISOString()).toBe('2026-12-10T10:06:00.000Z');
    const running = runRecord({ id: 1, run_number: 1, event: 'push', status: 'in_progress', updated_at: '2026-12-10T10:06:00Z', created_at: '2026-12-10T10:00:00Z' });
    expect(running.finishedAt).toBeNull();
    expect(running.workflow).toBe('workflow');
    expect(running.startedAt?.toISOString()).toBe('2026-12-10T10:00:00.000Z');
  });
});

describe('ordering branches', () => {
  it('puts the default branch first and the rest in a readable order', () => {
    expect(orderBranches(['CU-12', 'develop', 'CU-2', 'main', 'feature/a', 'develop'], 'main')).toEqual(['main', 'CU-2', 'CU-12', 'develop', 'feature/a']);
    expect(orderBranches(['b', 'A'], 'missing')).toEqual(['A', 'b']);
    expect(orderBranches([], null)).toEqual([]);
  });
});
