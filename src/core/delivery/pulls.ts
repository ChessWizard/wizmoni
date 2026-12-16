import { z } from 'zod';
import type { PipelineState } from './model';
import { pipelineState } from './model';

const text = z.string().nullable().optional();
const login = z.object({ login: z.string() }).nullable().optional();

export const ghPullSchema = z.object({
  number: z.number(),
  title: z.string(),
  body: text,
  state: z.string(),
  draft: z.boolean().nullable().optional(),
  merged: z.boolean().nullable().optional(),
  merged_at: text,
  mergeable: z.boolean().nullable().optional(),
  mergeable_state: text,
  merge_commit_sha: text,
  user: login,
  head: z.object({ ref: z.string(), sha: z.string(), repo: z.object({ full_name: z.string() }).nullable().optional() }),
  base: z.object({ ref: z.string(), sha: z.string().optional() }),
  html_url: text,
  additions: z.number().optional(),
  deletions: z.number().optional(),
  changed_files: z.number().optional(),
  commits: z.number().optional(),
  created_at: text,
  updated_at: text,
  closed_at: text,
  requested_reviewers: z.array(z.object({ login: z.string() })).nullable().optional(),
  labels: z.array(z.object({ name: z.string() })).nullable().optional(),
});
export type GhPull = z.infer<typeof ghPullSchema>;

export const ghPullFileSchema = z.object({
  filename: z.string(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changes: z.number(),
  patch: text,
  previous_filename: text,
});
export type GhPullFile = z.infer<typeof ghPullFileSchema>;

export const ghReviewSchema = z.object({ id: z.number(), user: login, state: z.string(), body: text, submitted_at: text, html_url: text, commit_id: text });
export type GhReview = z.infer<typeof ghReviewSchema>;

export const ghIssueCommentSchema = z.object({ id: z.number(), user: login, body: text, created_at: text, html_url: text });
export const ghReviewCommentSchema = z.object({
  id: z.number(),
  user: login,
  body: text,
  path: z.string(),
  line: z.number().nullable().optional(),
  created_at: text,
  html_url: text,
  in_reply_to_id: z.number().nullable().optional(),
  side: text,
  start_line: z.number().nullable().optional(),
  start_side: text,
  original_line: z.number().nullable().optional(),
  diff_hunk: text,
});
export type GhReviewComment = z.infer<typeof ghReviewCommentSchema>;

export const ghCheckRunsSchema = z.object({
  check_runs: z
    .array(z.object({ id: z.number(), name: z.string(), status: z.string(), conclusion: text, html_url: text, details_url: text, started_at: text, completed_at: text }))
    .default([]),
});
export const ghStatusSchema = z.object({ state: z.string(), statuses: z.array(z.object({ context: z.string(), state: z.string(), description: text, target_url: text })).default([]) });

export const PULL_STATES = ['draft', 'open', 'merged', 'closed'] as const;
export type PullState = (typeof PULL_STATES)[number];

export function pullState(pull: { state: string; draft?: boolean | null; merged?: boolean | null; merged_at?: string | null }): PullState {
  if (pull.merged || pull.merged_at) return 'merged';
  if (pull.state === 'closed') return 'closed';
  return pull.draft ? 'draft' : 'open';
}

export interface CheckItem {
  name: string;
  state: PipelineState;
  url: string | null;
  detail: string | null;
}

export function checkItems(runs: z.infer<typeof ghCheckRunsSchema>['check_runs'], statuses: z.infer<typeof ghStatusSchema>['statuses']): CheckItem[] {
  const out = new Map<string, CheckItem>();
  for (const run of runs) if (!out.has(run.name)) out.set(run.name, { name: run.name, state: pipelineState(run.status, run.conclusion ?? null), url: run.html_url ?? run.details_url ?? null, detail: null });
  for (const status of statuses) {
    if (out.has(status.context)) continue;
    const state: PipelineState = status.state === 'success' ? 'success' : status.state === 'failure' || status.state === 'error' ? 'failure' : 'queued';
    out.set(status.context, { name: status.context, state, url: status.target_url ?? null, detail: status.description ?? null });
  }
  return [...out.values()].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.name.localeCompare(b.name));
}

const STATE_ORDER: Record<PipelineState, number> = { failure: 0, waiting: 1, running: 2, queued: 3, cancelled: 4, success: 5, neutral: 6, skipped: 7 };

export interface ChecksSummary {
  total: number;
  passed: number;
  failed: number;
  pending: number;
  state: 'success' | 'failure' | 'pending' | 'none';
}

export function checksSummary(items: readonly CheckItem[]): ChecksSummary {
  let passed = 0;
  let failed = 0;
  let pending = 0;
  for (const item of items) {
    if (item.state === 'failure' || item.state === 'cancelled') failed += 1;
    else if (item.state === 'queued' || item.state === 'running' || item.state === 'waiting') pending += 1;
    else passed += 1;
  }
  const state = !items.length ? 'none' : failed ? 'failure' : pending ? 'pending' : 'success';
  return { total: items.length, passed, failed, pending, state };
}

export interface ReviewSummary {
  approved: string[];
  changes: string[];
  commented: string[];
}

export function reviewSummary(reviews: readonly Pick<GhReview, 'user' | 'state' | 'submitted_at'>[]): ReviewSummary {
  const latest = new Map<string, string>();
  const commented = new Set<string>();
  const ordered = [...reviews].sort((a, b) => (a.submitted_at ?? '').localeCompare(b.submitted_at ?? ''));
  for (const review of ordered) {
    const who = review.user?.login;
    if (!who) continue;
    if (review.state === 'APPROVED' || review.state === 'CHANGES_REQUESTED' || review.state === 'DISMISSED') latest.set(who, review.state);
    else if (review.state === 'COMMENTED') commented.add(who);
  }
  const approved = [...latest].filter(([, state]) => state === 'APPROVED').map(([who]) => who);
  const changes = [...latest].filter(([, state]) => state === 'CHANGES_REQUESTED').map(([who]) => who);
  return { approved, changes, commented: [...commented].filter((who) => !latest.has(who) || latest.get(who) === 'DISMISSED') };
}

export const MERGE_BLOCKERS = ['closed', 'draft', 'conflicts', 'checksFailing', 'checksPending', 'changesRequested', 'blocked', 'behind', 'unknown'] as const;
export type MergeBlocker = (typeof MERGE_BLOCKERS)[number];

export function mergeBlockers(pull: Pick<GhPull, 'state' | 'draft' | 'merged' | 'merged_at' | 'mergeable' | 'mergeable_state'>, checks: ChecksSummary, reviews: ReviewSummary): MergeBlocker[] {
  const state = pullState(pull);
  if (state === 'merged' || state === 'closed') return ['closed'];
  const out: MergeBlocker[] = [];
  if (state === 'draft') out.push('draft');
  if (pull.mergeable === false || pull.mergeable_state === 'dirty') out.push('conflicts');
  if (checks.failed) out.push('checksFailing');
  if (checks.pending) out.push('checksPending');
  if (reviews.changes.length) out.push('changesRequested');
  if (pull.mergeable_state === 'blocked' && !out.length) out.push('blocked');
  if (pull.mergeable_state === 'behind') out.push('behind');
  if ((pull.mergeable === null || pull.mergeable === undefined) && !out.length) out.push('unknown');
  return out;
}

export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];
export const REVIEW_EVENTS = ['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] as const;
export type ReviewEvent = (typeof REVIEW_EVENTS)[number];

const SHA = /^[0-9a-f]{40}$/;

export const pullTargetSchema = z.object({ repositoryId: z.string().trim().min(1), number: z.number().int().positive() });

export const pullCommentSchema = pullTargetSchema.extend({ body: z.string().trim().min(1, 'delivery.pull.error.body').max(20_000, 'delivery.pull.error.long') });

export const inlineCommentSchema = z.object({ path: z.string().trim().min(1).max(500), line: z.number().int().positive(), body: z.string().trim().min(1).max(5_000) });
export type InlineComment = z.infer<typeof inlineCommentSchema>;

export const pullReviewSchema = pullTargetSchema
  .extend({
    event: z.enum(REVIEW_EVENTS),
    body: z.string().trim().max(20_000, 'delivery.pull.error.long').default(''),
    comments: z.array(inlineCommentSchema).max(50).default([]),
    sha: z.string().trim().regex(SHA, 'delivery.pull.error.sha'),
    drafted: z.boolean().default(false),
  })
  .refine((value) => value.event === 'APPROVE' || value.body.length > 0, { message: 'delivery.pull.error.body', path: ['body'] });
export type PullReviewInput = z.infer<typeof pullReviewSchema>;

export const pullMergeSchema = pullTargetSchema.extend({ method: z.enum(MERGE_METHODS), sha: z.string().trim().regex(SHA, 'delivery.pull.error.sha') });
export type PullMergeInput = z.infer<typeof pullMergeSchema>;

function escapeRegExp(value: string): string {
  return value.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

export function globToRegExp(glob: string): RegExp {
  let pattern = glob.trim().replace(/^\.?\//, '');
  if (pattern.endsWith('/')) pattern += '**';
  let out = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') {
          out += '(?:.*/)?';
          index += 2;
        } else {
          out += '.*';
          index += 1;
        }
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else out += escapeRegExp(char);
  }
  return new RegExp(`^${out}$`);
}

function oneGlob(glob: string, path: string): boolean {
  const clean = glob.trim().replace(/^\.?\//, '');
  if (!clean) return false;
  if (!/[*?]/.test(clean)) {
    const base = clean.replace(/\/+$/, '');
    return path === base || path.startsWith(`${base}/`);
  }
  return globToRegExp(clean).test(path);
}

export function pathMatches(globs: readonly string[], path: string): boolean {
  const include = globs.filter((glob) => glob.trim() && !glob.trim().startsWith('!'));
  const exclude = globs.filter((glob) => glob.trim().startsWith('!')).map((glob) => glob.trim().slice(1));
  if (exclude.some((glob) => oneGlob(glob, path))) return false;
  return !include.length || include.some((glob) => oneGlob(glob, path));
}

export function affectedLinks<L extends { paths: readonly string[] }>(links: readonly L[], files: readonly string[]): { link: L; files: string[] }[] {
  return links.map((link) => ({ link, files: files.filter((file) => pathMatches(link.paths, file)) })).filter((entry) => entry.files.length > 0);
}

export function diffLines(patch: string | null | undefined): Set<number> {
  const lines = new Set<number>();
  if (!patch) return lines;
  let line = 0;
  const rows = patch.split('\n');
  if (rows[rows.length - 1] === '') rows.pop();
  for (const row of rows) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!line) continue;
    if (row.startsWith('-')) continue;
    if (row.startsWith('\\')) continue;
    lines.add(line);
    line += 1;
  }
  return lines;
}

export function commentable(comments: readonly InlineComment[], files: readonly { filename: string; patch?: string | null }[]): { kept: InlineComment[]; dropped: number } {
  const byPath = new Map(files.map((file) => [file.filename, diffLines(file.patch)]));
  const kept = comments.filter((comment) => byPath.get(comment.path)?.has(comment.line));
  return { kept, dropped: comments.length - kept.length };
}

export interface DiffBudget {
  included: { filename: string; patch: string; truncated: boolean }[];
  omitted: string[];
}

export const DIFF_TOTAL = 120_000;
export const DIFF_PER_FILE = 12_000;

export function diffBudget(files: readonly { filename: string; patch?: string | null; changes: number }[], priority: ReadonlySet<string>, total = DIFF_TOTAL, perFile = DIFF_PER_FILE): DiffBudget {
  const ordered = [...files].sort((a, b) => Number(priority.has(b.filename)) - Number(priority.has(a.filename)) || b.changes - a.changes);
  const included: DiffBudget['included'] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const file of ordered) {
    if (!file.patch) {
      omitted.push(file.filename);
      continue;
    }
    const room = Math.min(perFile, total - used);
    if (room < 400) {
      omitted.push(file.filename);
      continue;
    }
    const truncated = file.patch.length > room;
    const patch = truncated ? file.patch.slice(0, room) : file.patch;
    used += patch.length;
    included.push({ filename: file.filename, patch, truncated });
  }
  return { included, omitted };
}

export interface DiffRow {
  kind: 'hunk' | 'add' | 'del' | 'ctx' | 'meta';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export function diffRows(patch: string | null | undefined, limit = 2000): { rows: DiffRow[]; cut: boolean } {
  const rows: DiffRow[] = [];
  if (!patch) return { rows, cut: false };
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const lines = patch.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  for (const row of lines) {
    if (rows.length >= limit) return { rows, cut: true };
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      rows.push({ kind: 'hunk', text: row, oldLine: null, newLine: null });
    } else if (row.startsWith('\\') || !inHunk) rows.push({ kind: 'meta', text: row, oldLine: null, newLine: null });
    else if (row.startsWith('+')) rows.push({ kind: 'add', text: row.slice(1), oldLine: null, newLine: newLine++ });
    else if (row.startsWith('-')) rows.push({ kind: 'del', text: row.slice(1), oldLine: oldLine++, newLine: null });
    else rows.push({ kind: 'ctx', text: row.startsWith(' ') ? row.slice(1) : row, oldLine: oldLine++, newLine: newLine++ });
  }
  return { rows, cut: false };
}
