import { describe, expect, it } from 'vitest';
import type { GhReviewComment } from '@/core/delivery/pulls';
import { diffRows } from '@/core/delivery/pulls';
import type { CodeReview } from '@/core/delivery/review';
import {
  branchesBlock,
  checkComment,
  codeReviewOf,
  codeReviewReport,
  codeReviewSchema,
  collapsedReason,
  fileTree,
  isGenerated,
  lineCommentSchema,
  linePlaces,
  numberedDiff,
  patchHash,
  placeComment,
  placeComments,
  problemComment,
  referencesBlock,
  removedSymbols,
  reviewBodyOf,
  reviewSubmitSchema,
  singleCommentSchema,
  sourceBudget,
  threadStatesOf,
  threadsOf,
  treeOrder,
  usageLines,
} from '@/core/delivery/review';
import { checkedOutputSchema } from '@/services/claude/output-schema';

const SHA = 'a'.repeat(40);
const CREATE = [
  '@@ -8,4 +8,6 @@ export function createOrder(input) {',
  '   const items = input.items;',
  '   const total = sum(items);',
  '-  return save(total);',
  '+  const rounded = Math.round(total);',
  '+  const tax = rounded * 0.2;',
  '+  return save(rounded + tax);',
  ' }',
  '@@ -40,3 +42,3 @@ export function cancelOrder(id) {',
  '   const order = find(id);',
  "-  order.state = 'void';",
  "+  order.state = 'cancelled';",
  '   return order;',
].join('\n');
const REMOVED = ['@@ -1,3 +0,0 @@', '-export function legacyTotal(items) {', '-  return 0;', '-}'].join('\n');
const FILES = [
  { filename: 'src/orders/create.ts', patch: CREATE },
  { filename: 'src/orders/legacy.ts', patch: REMOVED },
];

function comment(value: Partial<GhReviewComment> & { id: number }): GhReviewComment {
  return { user: { login: 'dana' }, body: 'note', path: 'src/orders/create.ts', line: 11, side: 'RIGHT', created_at: '2026-12-14T09:00:00Z', html_url: null, ...value } as GhReviewComment;
}

describe('placing review comments on the diff', () => {
  it('numbers the rows of a removed file instead of treating them as meta lines', () => {
    const rows = diffRows(REMOVED).rows;
    expect(rows.map((row) => [row.kind, row.oldLine, row.newLine])).toEqual([
      ['hunk', null, null],
      ['del', 1, null],
      ['del', 2, null],
      ['del', 3, null],
    ]);
    expect(linePlaces(REMOVED).LEFT.has(2)).toBe(true);
  });

  it('keeps single lines on either side and drops lines outside the diff', () => {
    const places = linePlaces(CREATE);
    expect(placeComment({ line: 11, side: 'RIGHT' as const }, places)).toEqual({ line: 11, side: 'RIGHT', startLine: null, startSide: null });
    expect(placeComment({ line: 10, side: 'LEFT' as const }, places)).toEqual({ line: 10, side: 'LEFT', startLine: null, startSide: null });
    expect(placeComment({ line: 99, side: 'RIGHT' as const }, places)).toBeNull();
    expect(placeComment({ line: 11, side: 'LEFT' as const }, places)).toBeNull();
  });

  it('keeps ranges inside one hunk, swaps reversed ones and collapses those across hunks', () => {
    const places = linePlaces(CREATE);
    expect(placeComment({ line: 13, side: 'RIGHT' as const, startLine: 10, startSide: 'RIGHT' as const }, places)).toMatchObject({ line: 13, startLine: 10, startSide: 'RIGHT' });
    expect(placeComment({ line: 10, side: 'RIGHT' as const, startLine: 13, startSide: 'RIGHT' as const }, places)).toMatchObject({ line: 13, side: 'RIGHT', startLine: 10, startSide: 'RIGHT' });
    expect(placeComment({ line: 12, side: 'RIGHT' as const, startLine: 10, startSide: 'LEFT' as const }, places)).toMatchObject({ line: 12, side: 'RIGHT', startLine: 10, startSide: 'LEFT' });
    expect(placeComment({ line: 43, side: 'RIGHT' as const, startLine: 9, startSide: 'RIGHT' as const }, places)).toMatchObject({ line: 43, startLine: null, startSide: null });
    expect(placeComment({ line: 11, side: 'RIGHT' as const, startLine: 11, startSide: 'RIGHT' as const }, places)).toMatchObject({ line: 11, startLine: null });
  });

  it('counts the comments it cannot place', () => {
    const { kept, dropped } = placeComments(
      [
        { path: 'src/orders/create.ts', line: 42, side: 'RIGHT' as const, body: 'a' },
        { path: 'src/orders/legacy.ts', line: 3, side: 'LEFT' as const, body: 'b' },
        { path: 'src/orders/unknown.ts', line: 1, side: 'RIGHT' as const, body: 'c' },
        { path: 'src/orders/create.ts', line: 30, side: 'RIGHT' as const, body: 'd' },
      ],
      FILES,
    );
    expect(kept.map((item) => item.body)).toEqual(['a', 'b']);
    expect(dropped).toBe(2);
  });

  it('validates comments, single comments and reviews', () => {
    expect(lineCommentSchema.parse({ path: 'a.ts', line: 3, body: ' hi ' })).toEqual({ path: 'a.ts', line: 3, side: 'RIGHT', startLine: null, startSide: null, body: 'hi' });
    const single = singleCommentSchema.safeParse({ repositoryId: 'r1', number: 4, sha: 'nope', comment: { path: 'a.ts', line: 3, body: 'x' } });
    expect(single.success ? null : single.error.issues[0].message).toBe('delivery.pull.error.sha');
    const empty = lineCommentSchema.safeParse({ path: 'a.ts', line: 3, body: '   ' });
    expect(empty.success ? null : empty.error.issues[0].message).toBe('delivery.pull.error.body');
    const base = { repositoryId: 'r1', number: 4, sha: SHA };
    const changes = reviewSubmitSchema.safeParse({ ...base, event: 'REQUEST_CHANGES', body: '' });
    expect(changes.success ? null : changes.error.issues[0].message).toBe('delivery.pull.error.body');
    expect(reviewSubmitSchema.safeParse({ ...base, event: 'COMMENT', body: '' }).success).toBe(false);
    expect(reviewSubmitSchema.safeParse({ ...base, event: 'COMMENT', comments: [{ path: 'a.ts', line: 1, body: 'x' }] }).success).toBe(true);
    expect(reviewSubmitSchema.parse({ ...base, event: 'APPROVE' })).toMatchObject({ body: '', comments: [], drafted: false });
  });
});

describe('review threads', () => {
  it('groups replies under their root, keeps ranges and marks outdated threads', () => {
    const threads = threadsOf([
      comment({ id: 102, body: 'Tax rate comes from config.', user: { login: 'eli' }, in_reply_to_id: 101, created_at: '2026-12-14T09:05:00Z' }),
      comment({ id: 101, body: 'Why 0.2?', start_line: 10, start_side: 'RIGHT', html_url: 'https://github.example/pr/12#r101' }),
      comment({ id: 103, line: null, original_line: 3, body: 'Old note', created_at: '2026-12-13T09:00:00Z' }),
      comment({ id: 104, path: 'src/orders/legacy.ts', line: 2, side: 'LEFT', body: 'Removed on purpose?' }),
    ]);
    expect(threads.map((thread) => [thread.id, thread.path, thread.side, thread.line, thread.startLine, thread.outdated, thread.comments.map((item) => item.id)])).toEqual([
      [103, 'src/orders/create.ts', 'RIGHT', null, null, true, [103]],
      [101, 'src/orders/create.ts', 'RIGHT', 11, 10, false, [101, 102]],
      [104, 'src/orders/legacy.ts', 'LEFT', 2, null, false, [104]],
    ]);
    expect(threads[1].comments[1]).toMatchObject({ author: 'eli', body: 'Tax rate comes from config.', at: Date.parse('2026-12-14T09:05:00Z') });
    expect(threads[0].originalLine).toBe(3);
  });

  it('reads resolved states keyed by the first comment of each thread', () => {
    const states = threadStatesOf([
      { id: 'T1', isResolved: true, viewerCanResolve: false, viewerCanUnresolve: true, comments: { nodes: [{ databaseId: 101 }] } },
      null,
      { id: 'T2', isResolved: false, viewerCanResolve: null, comments: { nodes: [null, { databaseId: 104 }] } },
      { id: 'T3', isResolved: false, comments: { nodes: [] } },
    ]);
    expect([...states.entries()]).toEqual([
      [101, { threadId: 'T1', resolved: true, canResolve: false, canUnresolve: true }],
      [104, { threadId: 'T2', resolved: false, canResolve: false, canUnresolve: false }],
    ]);
  });
});

describe('files view helpers', () => {
  it('builds a compact, sorted file tree', () => {
    const tree = fileTree(['src/orders/create.ts', 'README.md', 'src/payments/charge.ts', 'docs/guide/intro.md', 'src/orders/legacy.ts']);
    expect(tree.map((node) => [node.name, node.file])).toEqual([
      ['docs/guide', null],
      ['src', null],
      ['README.md', 'README.md'],
    ]);
    expect(tree[1].children.map((node) => node.name)).toEqual(['orders', 'payments']);
    expect(treeOrder(tree)).toEqual(['docs/guide/intro.md', 'src/orders/create.ts', 'src/orders/legacy.ts', 'src/payments/charge.ts', 'README.md']);
  });

  it('hashes a patch so a viewed file shows when it changes', () => {
    const file = { filename: 'a.ts', status: 'modified', patch: CREATE };
    expect(patchHash(file)).toBe(patchHash({ ...file }));
    expect(patchHash(file)).not.toBe(patchHash({ ...file, patch: REMOVED }));
  });

  it('collapses generated and large files', () => {
    expect(['package-lock.json', 'web/yarn.lock', 'public/app.min.js', 'dist/index.js', 'api/orders.pb.go', 'src/__snapshots__/view.snap'].every(isGenerated)).toBe(true);
    expect(isGenerated('src/orders/create.ts')).toBe(false);
    expect(collapsedReason({ filename: 'go.sum', additions: 1, deletions: 0, patch: '' })).toBe('generated');
    expect(collapsedReason({ filename: 'src/big.ts', additions: 300, deletions: 150, patch: '' })).toBe('large');
    expect(collapsedReason({ filename: 'src/small.ts', additions: 3, deletions: 1, patch: CREATE })).toBeNull();
  });
});

describe('code review context', () => {
  it('finds names a change removes without adding them back', () => {
    const patch = ['@@ -1,4 +1,3 @@', '-export const keepRate = 1;', '+export const keepRate = 2;', '-def old_helper(x):', '-func ExportedThing() {', ' x'].join('\n');
    expect(removedSymbols([...FILES, { filename: 'tools/run.py', patch }])).toEqual(['legacyTotal', 'old_helper', 'ExportedThing']);
    expect(removedSymbols(FILES, 0)).toEqual([]);
  });

  it('quotes the lines around each use of a name', () => {
    const text = ['import { legacyTotal } from "./legacy";', 'const a = 1;', 'const b = 2;', 'const c = 3;', 'export const total = legacyTotal(items);', 'const d = 4;'].join('\n');
    expect(usageLines(text, 'legacyTotal', 1).map((line) => line.line)).toEqual([1, 2, 4, 5, 6]);
    expect(usageLines(text, 'missing')).toEqual([]);
  });

  it('numbers diff lines with old and new positions', () => {
    const lines = numberedDiff(CREATE).split('\n');
    expect(lines[0]).toBe('@@ -8,4 +8,6 @@ export function createOrder(input) {');
    expect(lines[3]).toBe('   10       -  return save(total);');
    expect(lines[4]).toBe('         10 +  const rounded = Math.round(total);');
  });

  it('cuts sources at a line end and leaves out what does not fit', () => {
    const long = Array.from({ length: 200 }, (_, index) => `line ${index}`).join('\n');
    const budget = sourceBudget(
      [
        { path: 'a.ts', text: long },
        { path: 'b.ts', text: 'short' },
      ],
      1100,
      800,
    );
    expect(budget.included.map((file) => [file.path, file.truncated])).toEqual([['a.ts', true]]);
    expect(budget.included[0].text.endsWith('\n')).toBe(false);
    expect(budget.included[0].text.length).toBeLessThanOrEqual(800);
    expect(budget.omitted).toEqual(['b.ts']);
  });

  it('describes branches and references', () => {
    const block = branchesBlock({ base: 'main', baseSha: 'b'.repeat(40), head: 'feature/tax', headSha: SHA, mergeBase: 'c'.repeat(40), behind: 3, movedOnBase: ['src/orders/create.ts'] });
    expect(block).toContain('the target branch has 3 commits the source branch does not have');
    expect(block).toContain('files the target branch changed since then: src/orders/create.ts');
    expect(referencesBlock([], 'main')).toContain('No name removed by this change');
    expect(referencesBlock([{ symbol: 'legacyTotal', files: [{ path: 'src/payments/charge.ts', lines: [{ line: 5, text: 'legacyTotal(items)' }] }] }], 'main')).toContain('--- src/payments/charge.ts\n5: legacyTotal(items)');
  });

  it('fits the structured output limits', () => {
    expect(checkedOutputSchema(codeReviewSchema).problems).toEqual([]);
  });
});

describe('code review results', () => {
  const raw: CodeReview = {
    summary: ' Adds tax to new orders. ',
    areas: [{ name: 'Orders', files: ['./src/orders/create.ts'], change: 'Rounds the total and adds tax.', purpose: 'Charge tax.' }],
    problems: [
      { title: 'Charge still calls legacyTotal', kind: 'build', path: 'src/orders/legacy.ts', line: 1, side: 'RIGHT', evidence: 'charge.ts imports it.', fix: 'Keep the export.' },
      { title: 'Charge still calls legacyTotal', kind: 'build', path: './src/orders/legacy.ts', line: 1, side: 'LEFT', evidence: 'again', fix: '' },
      { title: 'Save can reject', kind: 'runtime', path: 'src/orders/create.ts', line: 30, side: 'RIGHT', evidence: 'save() is not awaited.', fix: 'Await it.' },
      { title: '  ', kind: 'data', path: 'src/orders/create.ts', line: 10, side: 'RIGHT', evidence: '', fix: '' },
    ],
    checks: [
      { title: 'Tax rate is fixed', path: 'src/orders/create.ts', line: 11, detail: 'Countries differ.' },
      { title: 'No test for cancel', path: '', line: 0, detail: '' },
    ],
  };

  it('anchors problems to diff lines, flips a wrong side and drops repeats', () => {
    const review = codeReviewOf(raw, FILES);
    expect(review.summary).toBe('Adds tax to new orders.');
    expect(review.areas[0].files).toEqual(['src/orders/create.ts']);
    expect(review.problems.map((problem) => [problem.title, problem.path, problem.line, problem.side, problem.onDiff])).toEqual([
      ['Charge still calls legacyTotal', 'src/orders/legacy.ts', 1, 'LEFT', true],
      ['Save can reject', 'src/orders/create.ts', 30, 'RIGHT', false],
    ]);
    expect(review.checks.map((check) => [check.path, check.line, check.onDiff])).toEqual([
      ['src/orders/create.ts', 11, true],
      [null, null, false],
    ]);
  });

  it('caps the lists', () => {
    const many: CodeReview = {
      ...raw,
      problems: Array.from({ length: 30 }, (_, index) => ({ title: `p${index}`, kind: 'runtime' as const, path: 'src/orders/create.ts', line: 10, side: 'RIGHT' as const, evidence: '', fix: '' })),
      checks: Array.from({ length: 12 }, (_, index) => ({ title: `c${index}`, path: '', line: 0, detail: '' })),
    };
    const review = codeReviewOf(many, FILES);
    expect(review.problems).toHaveLength(20);
    expect(review.checks).toHaveLength(8);
  });

  it('turns findings into comments and a review summary in the chosen language', () => {
    const review = codeReviewOf(raw, FILES);
    expect(problemComment(review.problems[0], 'en')).toBe('**Charge still calls legacyTotal**\n\ncharge.ts imports it.\n\n**Fix:** Keep the export.');
    expect(problemComment(review.problems[0], 'tr')).toContain('**Düzeltme:** Keep the export.');
    expect(checkComment(review.checks[1])).toBe('**No test for cancel**');
    const body = reviewBodyOf(review, 'en');
    expect(body).toContain('**What changed**\n- **Orders**: Rounds the total and adds tax. (why: Charge tax.)');
    expect(body).toContain('1. **Charge still calls legacyTotal** (`src/orders/legacy.ts:1`) charge.ts imports it. **Fix:** Keep the export.');
    expect(body).toContain('**Worth checking**\n- Tax rate is fixed (`src/orders/create.ts:11`): Countries differ.\n- No test for cancel');
    const clean = reviewBodyOf({ ...review, problems: [], checks: [] }, 'tr');
    expect(clean).toContain('Derlemeyi kıran ya da hata üreten bir sorun bulunmadı.');
    expect(codeReviewReport(review, 'en')).toContain('### Problems\n- **Charge still calls legacyTotal** [build] (`src/orders/legacy.ts:1`)');
  });
});
