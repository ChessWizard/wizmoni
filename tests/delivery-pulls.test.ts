import { describe, expect, it } from 'vitest';
import {
  affectedLinks,
  checkItems,
  checksSummary,
  commentable,
  diffBudget,
  diffLines,
  diffRows,
  globToRegExp,
  mergeBlockers,
  pathMatches,
  pullMergeSchema,
  pullReviewSchema,
  pullState,
  reviewSummary,
} from '@/core/delivery/pulls';

const SHA = 'a'.repeat(40);
const PATCH = ['@@ -10,4 +10,5 @@ func Serve() {', ' 	start()', '-	old()', '+	next()', '+	more()', ' 	end()', '\\ No newline at end of file'].join('\n');

describe('pull request state', () => {
  it('reads draft, open, merged and closed', () => {
    expect(pullState({ state: 'open', draft: true })).toBe('draft');
    expect(pullState({ state: 'open', draft: false })).toBe('open');
    expect(pullState({ state: 'closed', merged_at: '2026-12-10T10:00:00Z' })).toBe('merged');
    expect(pullState({ state: 'closed', merged: false, merged_at: null })).toBe('closed');
  });

  it('joins check runs and commit statuses and sorts failures first', () => {
    const items = checkItems(
      [
        { id: 1, name: 'build', status: 'completed', conclusion: 'success', html_url: 'https://ci/1' },
        { id: 2, name: 'test', status: 'completed', conclusion: 'failure' },
        { id: 3, name: 'lint', status: 'in_progress', conclusion: null },
        { id: 4, name: 'build', status: 'completed', conclusion: 'failure' },
      ],
      [
        { context: 'ci/legacy', state: 'pending', description: 'Waiting' },
        { context: 'test', state: 'success' },
      ],
    );
    expect(items.map((item) => [item.name, item.state])).toEqual([
      ['test', 'failure'],
      ['lint', 'running'],
      ['ci/legacy', 'queued'],
      ['build', 'success'],
    ]);
    expect(items.find((item) => item.name === 'build')?.url).toBe('https://ci/1');
    expect(checksSummary(items)).toEqual({ total: 4, passed: 1, failed: 1, pending: 2, state: 'failure' });
    expect(checksSummary([]).state).toBe('none');
  });

  it('keeps each reviewer’s latest decisive review', () => {
    const summary = reviewSummary([
      { user: { login: 'ana' }, state: 'CHANGES_REQUESTED', submitted_at: '2026-12-10T09:00:00Z' },
      { user: { login: 'ana' }, state: 'COMMENTED', submitted_at: '2026-12-10T09:30:00Z' },
      { user: { login: 'ana' }, state: 'APPROVED', submitted_at: '2026-12-10T10:00:00Z' },
      { user: { login: 'bo' }, state: 'CHANGES_REQUESTED', submitted_at: '2026-12-10T10:05:00Z' },
      { user: { login: 'cy' }, state: 'COMMENTED', submitted_at: '2026-12-10T10:06:00Z' },
    ]);
    expect(summary).toEqual({ approved: ['ana'], changes: ['bo'], commented: ['cy'] });
  });

  it('lists what blocks a merge', () => {
    const clean = { total: 1, passed: 1, failed: 0, pending: 0, state: 'success' as const };
    const none = { approved: [], changes: [], commented: [] };
    expect(mergeBlockers({ state: 'open', draft: false, mergeable: true, mergeable_state: 'clean' }, clean, none)).toEqual([]);
    expect(mergeBlockers({ state: 'closed', merged_at: '2026-12-10T10:00:00Z' }, clean, none)).toEqual(['closed']);
    expect(mergeBlockers({ state: 'open', draft: true, mergeable: false, mergeable_state: 'dirty' }, { ...clean, failed: 1, pending: 1 }, { ...none, changes: ['bo'] })).toEqual([
      'draft',
      'conflicts',
      'checksFailing',
      'checksPending',
      'changesRequested',
    ]);
    expect(mergeBlockers({ state: 'open', mergeable: true, mergeable_state: 'blocked' }, clean, none)).toEqual(['blocked']);
    expect(mergeBlockers({ state: 'open', mergeable: true, mergeable_state: 'behind' }, clean, none)).toEqual(['behind']);
    expect(mergeBlockers({ state: 'open', mergeable: null, mergeable_state: 'unknown' }, clean, none)).toEqual(['unknown']);
  });
});

describe('pull request inputs', () => {
  it('requires text except for an approval and checks the head commit', () => {
    expect(pullReviewSchema.safeParse({ repositoryId: 'r', number: 4, event: 'APPROVE', sha: SHA }).success).toBe(true);
    const missing = pullReviewSchema.safeParse({ repositoryId: 'r', number: 4, event: 'REQUEST_CHANGES', body: '  ', sha: SHA });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0].message).toBe('delivery.pull.error.body');
    expect(pullReviewSchema.safeParse({ repositoryId: 'r', number: 4, event: 'COMMENT', body: 'ok', sha: 'abc' }).error?.issues[0].message).toBe('delivery.pull.error.sha');
    const inline = pullReviewSchema.parse({ repositoryId: 'r', number: 4, event: 'COMMENT', body: 'see lines', sha: SHA, comments: [{ path: 'a.go', line: 3, body: 'why?' }] });
    expect(inline.comments).toEqual([{ path: 'a.go', line: 3, body: 'why?' }]);
    expect(inline.drafted).toBe(false);
    expect(pullMergeSchema.safeParse({ repositoryId: 'r', number: 4, method: 'fast-forward', sha: SHA }).success).toBe(false);
  });
});

describe('paths and diffs', () => {
  it('matches globs, folders and exclusions', () => {
    expect(globToRegExp('src/**/*.go').test('src/a/b/c.go')).toBe(true);
    expect(globToRegExp('src/**/*.go').test('src/c.go')).toBe(true);
    expect(globToRegExp('*.md').test('docs/a.md')).toBe(false);
    expect(pathMatches(['services/api'], 'services/api/main.go')).toBe(true);
    expect(pathMatches(['services/api/'], 'services/api-admin/main.go')).toBe(false);
    expect(pathMatches(['services/**', '!services/**/*_test.go'], 'services/api/x_test.go')).toBe(false);
    expect(pathMatches([], 'anything')).toBe(true);
    expect(pathMatches(['!docs/**'], 'docs/a.md')).toBe(false);
    expect(pathMatches(['!docs/**'], 'cmd/main.go')).toBe(true);
  });

  it('finds the links a change reaches', () => {
    const links = [
      { id: 'api', paths: ['cmd/api/**', 'internal/**'] },
      { id: 'worker', paths: ['cmd/worker/**'] },
      { id: 'all', paths: [] },
    ];
    const hits = affectedLinks(links, ['internal/db/pool.go', 'README.md']);
    expect(hits.map((hit) => [hit.link.id, hit.files])).toEqual([
      ['api', ['internal/db/pool.go']],
      ['all', ['internal/db/pool.go', 'README.md']],
    ]);
  });

  it('knows which new-file lines a patch shows', () => {
    expect([...diffLines(PATCH)]).toEqual([10, 11, 12, 13]);
    expect(diffLines(null).size).toBe(0);
    const { kept, dropped } = commentable(
      [
        { path: 'main.go', line: 11, body: 'ok' },
        { path: 'main.go', line: 40, body: 'outside' },
        { path: 'other.go', line: 1, body: 'missing' },
      ],
      [{ filename: 'main.go', patch: PATCH }],
    );
    expect(kept.map((comment) => comment.line)).toEqual([11]);
    expect(dropped).toBe(2);
  });

  it('turns a patch into numbered rows', () => {
    const { rows, cut } = diffRows(`${PATCH}\n`);
    expect(cut).toBe(false);
    expect(rows.map((row) => [row.kind, row.oldLine, row.newLine])).toEqual([
      ['hunk', null, null],
      ['ctx', 10, 10],
      ['del', 11, null],
      ['add', null, 11],
      ['add', null, 12],
      ['ctx', 12, 13],
      ['meta', null, null],
    ]);
    expect(diffRows(PATCH, 3)).toMatchObject({ cut: true });
  });

  it('spends the diff budget on the files that reach servers first', () => {
    const files = [
      { filename: 'docs/big.md', patch: 'x'.repeat(5000), changes: 900 },
      { filename: 'cmd/api/main.go', patch: 'y'.repeat(3000), changes: 10 },
      { filename: 'logo.png', patch: null, changes: 0 },
    ];
    const budget = diffBudget(files, new Set(['cmd/api/main.go']), 6000, 4000);
    expect(budget.included.map((file) => [file.filename, file.patch.length, file.truncated])).toEqual([
      ['cmd/api/main.go', 3000, false],
      ['docs/big.md', 3000, true],
    ]);
    expect(budget.omitted).toEqual(['logo.png']);
  });
});
