import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';
import { stamp } from './github';
import type { DiffRow, GhReviewComment } from './pulls';
import { REVIEW_EVENTS, diffRows, pullTargetSchema } from './pulls';

export const REVIEW_SIDES = ['LEFT', 'RIGHT'] as const;
export type ReviewSide = (typeof REVIEW_SIDES)[number];

const SHA = /^[0-9a-f]{40}$/;
const commentText = () => z.string().trim().min(1, 'delivery.pull.error.body').max(20_000, 'delivery.pull.error.long');

export const lineCommentSchema = z.object({
  path: z.string().trim().min(1).max(500),
  line: z.number().int().positive(),
  side: z.enum(REVIEW_SIDES).default('RIGHT'),
  startLine: z.number().int().positive().nullable().default(null),
  startSide: z.enum(REVIEW_SIDES).nullable().default(null),
  body: commentText(),
});
export type LineComment = z.infer<typeof lineCommentSchema>;
export type LineCommentInput = z.input<typeof lineCommentSchema>;

export const singleCommentSchema = pullTargetSchema.extend({ sha: z.string().trim().regex(SHA, 'delivery.pull.error.sha'), comment: lineCommentSchema });
export type SingleCommentInput = z.infer<typeof singleCommentSchema>;

export const threadReplySchema = pullTargetSchema.extend({ commentId: z.number().int().positive(), body: commentText() });
export type ThreadReplyInput = z.infer<typeof threadReplySchema>;

export const threadResolveSchema = pullTargetSchema.extend({ threadId: z.string().trim().min(1).max(200), resolved: z.boolean() });
export type ThreadResolveInput = z.infer<typeof threadResolveSchema>;

export const reviewSubmitSchema = pullTargetSchema
  .extend({
    event: z.enum(REVIEW_EVENTS),
    body: z.string().trim().max(20_000, 'delivery.pull.error.long').default(''),
    comments: z.array(lineCommentSchema).max(100).default([]),
    sha: z.string().trim().regex(SHA, 'delivery.pull.error.sha'),
    drafted: z.boolean().default(false),
  })
  .refine((value) => value.event !== 'REQUEST_CHANGES' || value.body.length > 0, { message: 'delivery.pull.error.body', path: ['body'] })
  .refine((value) => value.event !== 'COMMENT' || value.body.length > 0 || value.comments.length > 0, { message: 'delivery.pull.error.body', path: ['body'] });
export type ReviewSubmitInput = z.infer<typeof reviewSubmitSchema>;

export interface LinePlace {
  index: number;
  hunk: number;
}

export type LinePlaces = Record<ReviewSide, Map<number, LinePlace>>;

export function rowAnchor(row: Pick<DiffRow, 'kind' | 'oldLine' | 'newLine'>): { side: ReviewSide; line: number } | null {
  if (row.kind === 'del' && row.oldLine !== null) return { side: 'LEFT', line: row.oldLine };
  if ((row.kind === 'add' || row.kind === 'ctx') && row.newLine !== null) return { side: 'RIGHT', line: row.newLine };
  return null;
}

export function linePlaces(patch: string | null | undefined): LinePlaces {
  const places: LinePlaces = { LEFT: new Map(), RIGHT: new Map() };
  let hunk = -1;
  diffRows(patch, 200_000).rows.forEach((row, index) => {
    if (row.kind === 'hunk') hunk += 1;
    const anchor = rowAnchor(row);
    if (anchor) places[anchor.side].set(anchor.line, { index, hunk });
  });
  return places;
}

type Placeable = { line: number; side: ReviewSide; startLine?: number | null; startSide?: ReviewSide | null };

export function placeComment<T extends Placeable>(comment: T, places: LinePlaces): T | null {
  const end = places[comment.side].get(comment.line);
  if (!end) return null;
  if (!comment.startLine) return { ...comment, startLine: null, startSide: null };
  const startSide = comment.startSide ?? comment.side;
  const start = places[startSide].get(comment.startLine);
  if (!start || start.hunk !== end.hunk || start.index === end.index) return { ...comment, startLine: null, startSide: null };
  if (start.index < end.index) return { ...comment, startLine: comment.startLine, startSide };
  return { ...comment, line: comment.startLine, side: startSide, startLine: comment.line, startSide: comment.side };
}

export function placeComments<T extends Placeable & { path: string }>(comments: readonly T[], files: readonly { filename: string; patch?: string | null }[]): { kept: T[]; dropped: number } {
  const byPath = new Map(files.map((file) => [file.filename, linePlaces(file.patch)]));
  const kept: T[] = [];
  for (const comment of comments) {
    const places = byPath.get(comment.path);
    const placed = places ? placeComment(comment, places) : null;
    if (placed) kept.push(placed);
  }
  return { kept, dropped: comments.length - kept.length };
}

export interface ThreadComment {
  id: number;
  author: string | null;
  body: string;
  at: number | null;
  url: string | null;
}

export interface ReviewThread {
  id: number;
  path: string;
  side: ReviewSide;
  line: number | null;
  startLine: number | null;
  startSide: ReviewSide | null;
  originalLine: number | null;
  outdated: boolean;
  comments: ThreadComment[];
}

const sideOf = (value: string | null | undefined): ReviewSide => (value === 'LEFT' ? 'LEFT' : 'RIGHT');

export function threadsOf(comments: readonly GhReviewComment[]): ReviewThread[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const rootOf = (comment: GhReviewComment): GhReviewComment => {
    let current = comment;
    const seen = new Set<number>();
    for (;;) {
      const parent = current.in_reply_to_id ? byId.get(current.in_reply_to_id) : undefined;
      if (!parent || seen.has(parent.id)) return current;
      seen.add(current.id);
      current = parent;
    }
  };
  const threads = new Map<number, ReviewThread>();
  const ordered = [...comments].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id - b.id);
  for (const comment of ordered) {
    const root = rootOf(comment);
    let thread = threads.get(root.id);
    if (!thread) {
      const line = typeof root.line === 'number' ? root.line : null;
      thread = {
        id: root.id,
        path: root.path,
        side: sideOf(root.side),
        line,
        startLine: line !== null && typeof root.start_line === 'number' ? root.start_line : null,
        startSide: line !== null && typeof root.start_line === 'number' ? sideOf(root.start_side ?? root.side) : null,
        originalLine: typeof root.original_line === 'number' ? root.original_line : null,
        outdated: line === null,
        comments: [],
      };
      threads.set(root.id, thread);
    }
    thread.comments.push({ id: comment.id, author: comment.user?.login ?? null, body: comment.body ?? '', at: stamp(comment.created_at)?.getTime() ?? null, url: comment.html_url ?? null });
  }
  return [...threads.values()].sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? a.originalLine ?? 0) - (b.line ?? b.originalLine ?? 0) || a.id - b.id);
}

export const REVIEW_THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        nodes { id isResolved viewerCanResolve viewerCanUnresolve comments(first: 1) { nodes { databaseId } } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;

export const RESOLVE_THREAD_MUTATION = 'mutation($threadId: ID!) { resolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } } }';
export const UNRESOLVE_THREAD_MUTATION = 'mutation($threadId: ID!) { unresolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } } }';

const threadNodeSchema = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  viewerCanResolve: z.boolean().nullable().optional(),
  viewerCanUnresolve: z.boolean().nullable().optional(),
  comments: z.object({ nodes: z.array(z.object({ databaseId: z.number().nullable().optional() }).nullable()).default([]) }),
});

export const ghThreadPageSchema = z.object({
  data: z
    .object({
      repository: z
        .object({
          pullRequest: z
            .object({
              reviewThreads: z.object({
                nodes: z.array(threadNodeSchema.nullable()).default([]),
                pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable().optional() }),
              }),
            })
            .nullable(),
        })
        .nullable(),
    })
    .nullable()
    .optional(),
});
export type GhThreadNode = z.infer<typeof threadNodeSchema>;

export interface ThreadState {
  threadId: string;
  resolved: boolean;
  canResolve: boolean;
  canUnresolve: boolean;
}

export function threadStatesOf(nodes: readonly (GhThreadNode | null)[]): Map<number, ThreadState> {
  const out = new Map<number, ThreadState>();
  for (const node of nodes) {
    const root = node?.comments.nodes.find((comment) => typeof comment?.databaseId === 'number')?.databaseId;
    if (!node || typeof root !== 'number') continue;
    out.set(root, { threadId: node.id, resolved: node.isResolved, canResolve: Boolean(node.viewerCanResolve), canUnresolve: Boolean(node.viewerCanUnresolve) });
  }
  return out;
}

export const ghCodeSearchSchema = z.object({ items: z.array(z.object({ path: z.string() })).default([]) });

export function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function patchHash(file: { filename: string; status: string; patch: string | null }): string {
  return textHash(`${file.filename}\u0000${file.status}\u0000${file.patch ?? ''}`);
}

export interface FileTreeNode {
  name: string;
  path: string;
  file: string | null;
  children: FileTreeNode[];
}

export function fileTree(paths: readonly string[]): FileTreeNode[] {
  const root: FileTreeNode = { name: '', path: '', file: null, children: [] };
  for (const path of paths) {
    const parts = path.split('/').filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const at = parts.slice(0, index + 1).join('/');
      const leaf = index === parts.length - 1;
      let child = node.children.find((item) => item.name === part && (leaf ? item.file !== null : item.file === null));
      if (!child) {
        child = { name: part, path: at, file: leaf ? path : null, children: [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  const compact = (node: FileTreeNode): FileTreeNode => {
    let current = node;
    while (current.file === null && current.children.length === 1 && current.children[0].file === null) {
      const only = current.children[0];
      current = { name: `${current.name}/${only.name}`, path: only.path, file: null, children: only.children };
    }
    return { ...current, children: sortNodes(current.children.map(compact)) };
  };
  return sortNodes(root.children.map(compact));
}

function sortNodes(nodes: FileTreeNode[]): FileTreeNode[] {
  return nodes.sort((a, b) => Number(a.file !== null) - Number(b.file !== null) || a.name.localeCompare(b.name));
}

export function treeOrder(nodes: readonly FileTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly FileTreeNode[]) => {
    for (const node of list) {
      if (node.file !== null) out.push(node.file);
      else walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

export function branchesBlock(input: { base: string; baseSha: string; head: string; headSha: string; mergeBase: string | null; behind: number | null; movedOnBase: readonly string[] }): string {
  const lines = [
    `target branch: ${input.base}, now at ${input.baseSha.slice(0, 12)}`,
    `source branch: ${input.head}, head ${input.headSha.slice(0, 12)}`,
    input.mergeBase ? `branched from ${input.mergeBase.slice(0, 12)}${input.behind ? `; the target branch has ${input.behind} commits the source branch does not have` : '; the target branch has not moved since'}` : 'merge base unknown',
  ];
  if (input.movedOnBase.length) lines.push(`files the target branch changed since then: ${input.movedOnBase.slice(0, 100).join(', ')}${input.movedOnBase.length > 100 ? ` and ${input.movedOnBase.length - 100} more` : ''}`);
  return `<branches>\n${lines.join('\n')}\n</branches>`;
}

const GENERATED: readonly RegExp[] = [
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|Gemfile\.lock|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|go\.sum|mix\.lock|pubspec\.lock|Podfile\.lock|packages\.lock\.json|flake\.lock|gradle\.lockfile)$/,
  /\.min\.(js|css|mjs)$/,
  /\.(js|css)\.map$/,
  /(^|\/)(dist|vendor|node_modules|__generated__|generated)\//,
  /\.pb(\.gw)?\.go$/,
  /_pb2(_grpc)?\.pyi?$/,
  /\.generated\.[a-z]+$/i,
  /\.g\.dart$/,
  /(^|\/)__snapshots__\//,
  /\.snap$/,
];

export function isGenerated(path: string): boolean {
  return GENERATED.some((pattern) => pattern.test(path));
}

export const LARGE_DIFF_LINES = 400;
const LARGE_PATCH_CHARS = 60_000;

export function collapsedReason(file: { filename: string; additions: number; deletions: number; patch: string | null }): 'generated' | 'large' | null {
  if (isGenerated(file.filename)) return 'generated';
  if (file.additions + file.deletions > LARGE_DIFF_LINES || (file.patch?.length ?? 0) > LARGE_PATCH_CHARS) return 'large';
  return null;
}

const DEFINITIONS: readonly RegExp[] = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_][\w]*)/,
  /^\s*export\s+(?:const|let|var)\s+([A-Za-z_][\w]*)/,
  /^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_][\w]*)/,
  /^\s*export\s+(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_][\w]*)/,
  /^(?:async\s+)?def\s+([A-Za-z][\w]*)\s*\(/,
  /^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)\s*[([]/,
  /^\s*pub(?:\(crate\))?\s+(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function removedSymbols(files: readonly { filename: string; patch?: string | null }[], limit = 4): string[] {
  const removed: string[] = [];
  const added: string[] = [];
  for (const file of files) {
    for (const row of diffRows(file.patch, 200_000).rows) {
      if (row.kind === 'add') added.push(row.text);
      if (row.kind !== 'del') continue;
      for (const pattern of DEFINITIONS) {
        const name = pattern.exec(row.text)?.[1];
        if (name && name.length >= 3 && !removed.includes(name)) removed.push(name);
      }
    }
  }
  const after = added.join('\n');
  return removed.filter((name) => !new RegExp(`\\b${escapeRegExp(name)}\\b`).test(after)).slice(0, limit);
}

export function usageLines(text: string, symbol: string, context = 2, max = 4): { line: number; text: string }[] {
  const lines = text.split('\n');
  const pattern = new RegExp(`\\b${escapeRegExp(symbol)}\\b`);
  const keep = new Set<number>();
  let hits = 0;
  lines.forEach((line, index) => {
    if (hits >= max || !pattern.test(line)) return;
    hits += 1;
    for (let at = Math.max(0, index - context); at <= Math.min(lines.length - 1, index + context); at += 1) keep.add(at);
  });
  return [...keep].sort((a, b) => a - b).map((index) => ({ line: index + 1, text: lines[index].slice(0, 300) }));
}

export function numberedDiff(patch: string): string {
  return diffRows(patch, 200_000)
    .rows.map((row) => {
      if (row.kind === 'hunk' || row.kind === 'meta') return row.text;
      const sign = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ';
      return `${String(row.oldLine ?? '').padStart(5)} ${String(row.newLine ?? '').padStart(5)} ${sign}${row.text}`;
    })
    .join('\n');
}

export function numberedSource(text: string): string {
  const lines = text.split('\n');
  const width = String(lines.length).length;
  return lines.map((line, index) => `${String(index + 1).padStart(width)}: ${line}`).join('\n');
}

export interface SourceFile {
  path: string;
  text: string;
}

export function sourceBudget(files: readonly SourceFile[], total: number, perFile: number): { included: (SourceFile & { truncated: boolean })[]; omitted: string[] } {
  const included: (SourceFile & { truncated: boolean })[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const file of files) {
    const room = Math.min(perFile, total - used);
    if (room < 600) {
      omitted.push(file.path);
      continue;
    }
    const truncated = file.text.length > room;
    const text = truncated ? file.text.slice(0, file.text.lastIndexOf('\n', room) > 0 ? file.text.lastIndexOf('\n', room) : room) : file.text;
    used += text.length;
    included.push({ path: file.path, text, truncated });
  }
  return { included, omitted };
}

export function reviewDiffBlock(included: readonly { filename: string; patch: string; truncated: boolean }[], omitted: readonly string[]): string {
  const parts = included.map((file) => `--- ${file.filename}${file.truncated ? ' (diff cut)' : ''}\n${numberedDiff(file.patch)}`);
  if (omitted.length) parts.push(`Omitted, not shown: ${omitted.slice(0, 200).join(', ')}${omitted.length > 200 ? ` and ${omitted.length - 200} more` : ''}`);
  return `<diff>\nEach line shows its number in the old version, its number in the new version, then the change: + added, - removed, a space for unchanged context.\n${parts.join('\n\n')}\n</diff>`;
}

export function sourcesBlock(tag: 'head_files' | 'base_moved', note: string, budget: { included: readonly (SourceFile & { truncated: boolean })[]; omitted: readonly string[] }): string {
  if (!budget.included.length && !budget.omitted.length) return `<${tag}>\n${note}\nNone.\n</${tag}>`;
  const parts = budget.included.map((file) => `--- ${file.path}${file.truncated ? ' (cut)' : ''}\n${numberedSource(file.text)}`);
  if (budget.omitted.length) parts.push(`Not shown for lack of room: ${budget.omitted.join(', ')}`);
  return `<${tag}>\n${note}\n${parts.join('\n\n')}\n</${tag}>`;
}

export interface SymbolReference {
  symbol: string;
  files: { path: string; lines: { line: number; text: string }[] }[];
}

export function referencesBlock(references: readonly SymbolReference[], ref: string): string {
  const used = references.filter((reference) => reference.files.length);
  if (!used.length) return '<references>\nNo name removed by this change was found elsewhere on the target branch.\n</references>';
  const parts = used.map((reference) => [`\`${reference.symbol}\` is defined in a removed line and does not appear in an added line. GitHub code search finds it on ${ref} in:`, ...reference.files.map((file) => `--- ${file.path}\n${file.lines.map((line) => `${line.line}: ${line.text}`).join('\n')}`)].join('\n'));
  return `<references>\n${parts.join('\n\n')}\n</references>`;
}

export const PROBLEM_KINDS = ['build', 'runtime', 'data', 'security', 'contract'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

export const codeReviewSchema = z.object({
  summary: z.string(),
  areas: z.array(z.object({ name: z.string(), files: z.array(z.string()), change: z.string(), purpose: z.string() })),
  problems: z.array(z.object({ title: z.string(), kind: z.enum(PROBLEM_KINDS), path: z.string(), line: z.number(), side: z.enum(REVIEW_SIDES), evidence: z.string(), fix: z.string() })),
  checks: z.array(z.object({ title: z.string(), path: z.string(), line: z.number(), detail: z.string() })),
});
export type CodeReview = z.infer<typeof codeReviewSchema>;

export const CODE_REVIEW_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(codeReviewSchema));

export const CODE_REVIEW_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "areas": [{"name": string, "files": string[], "change": string, "purpose": string}], "problems": [{"title": string, "kind": "build"|"runtime"|"data"|"security"|"contract", "path": string, "line": number, "side": "LEFT"|"RIGHT", "evidence": string, "fix": string}], "checks": [{"title": string, "path": string, "line": number, "detail": string}]}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

export function codeReviewInstruction(language: OutputLanguage): string {
  return [
    'You review a GitHub pull request for correctness, the way a careful senior engineer of the team would before approving it. Be proportionate: a small, clean change gets a short review with empty lists.',
    'Read <pull_request>, <changed_files> and <diff>, and check the change against the code it lands in. <head_files> holds the full new version of the changed files. <base_moved> holds the current version, on the target branch, of changed files that the target branch also changed since this branch was cut. <references> lists places that still use names this change removes. Files listed as omitted or not shown were not given to you; say so instead of guessing their content.',
    'summary: two to four plain sentences on what the pull request does and why, for someone who has not read it.',
    'areas: the parts of the change, such as an API handler, a migration, the UI, tests or build files. For each give a short name, its files, what changed (change) and what it is for (purpose). Describe here; do not judge.',
    'problems: only what will break or produce an error. That is code that does not compile or type-check; a call to something that no longer exists or now has another signature; a runtime error on a normal path, such as a null access, a wrong type, a missing import or an unhandled rejection; data loss or corruption; a migration that fails or breaks the running code; a security hole such as an injection or a leaked secret; or a contract change that breaks a caller shown in <references> or <head_files>. Each problem needs evidence from the code you were given: quote the lines and say why they fail. kind is build, runtime, data, security or contract. path and line point at the line in <diff> where the problem shows: side RIGHT with the line number in the new version, or side LEFT with the old line number for a removed line. fix says concretely what to change. If you cannot show that it breaks, it is not a problem: put it under checks or leave it out.',
    'checks: things worth a look that are not known to break, such as a behaviour change a caller may not expect, a risky path without a test, an edge case or a leftover debug line. At most eight, each with the reason the code gives. Use path "" and line 0 when a check is not about one line.',
    'Never report style, naming, formatting or taste. Never repeat a point. Never pad with generic advice.',
    `Write every text in ${LANGUAGE[language]}; keep code, paths and identifiers as they are.`,
  ].join('\n\n');
}

export interface CodeReviewProblem {
  title: string;
  kind: ProblemKind;
  path: string;
  line: number | null;
  side: ReviewSide;
  evidence: string;
  fix: string;
  onDiff: boolean;
}

export interface CodeReviewCheck {
  title: string;
  path: string | null;
  line: number | null;
  side: ReviewSide;
  detail: string;
  onDiff: boolean;
}

export interface CodeReviewResult {
  summary: string;
  areas: { name: string; files: string[]; change: string; purpose: string }[];
  problems: CodeReviewProblem[];
  checks: CodeReviewCheck[];
}

const MAX_PROBLEMS = 20;
const MAX_CHECKS = 8;

function cleanPath(path: string): string {
  return path.trim().replace(/^\.?\/+/, '');
}

function anchorOf(path: string, line: number, side: ReviewSide, places: Map<string, LinePlaces>): { line: number | null; side: ReviewSide; onDiff: boolean } {
  const usable = Number.isInteger(line) && line > 0 ? line : null;
  const file = places.get(path);
  if (usable === null || !file) return { line: usable, side, onDiff: false };
  if (file[side].has(usable)) return { line: usable, side, onDiff: true };
  const other: ReviewSide = side === 'LEFT' ? 'RIGHT' : 'LEFT';
  if (file[other].has(usable)) return { line: usable, side: other, onDiff: true };
  return { line: usable, side, onDiff: false };
}

export function codeReviewOf(raw: CodeReview, files: readonly { filename: string; patch?: string | null }[]): CodeReviewResult {
  const places = new Map(files.map((file) => [file.filename, linePlaces(file.patch)]));
  const seen = new Set<string>();
  const problems: CodeReviewProblem[] = [];
  for (const item of raw.problems) {
    const title = item.title.trim();
    const path = cleanPath(item.path);
    if (!title || !path) continue;
    const anchor = anchorOf(path, item.line, item.side, places);
    const key = `${path}:${anchor.line ?? 0}:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    problems.push({ title, kind: item.kind, path, line: anchor.line, side: anchor.side, evidence: item.evidence.trim(), fix: item.fix.trim(), onDiff: anchor.onDiff });
  }
  const checks: CodeReviewCheck[] = [];
  for (const item of raw.checks) {
    const title = item.title.trim();
    if (!title) continue;
    const path = cleanPath(item.path) || null;
    const anchor = path ? anchorOf(path, item.line, 'RIGHT', places) : { line: null, side: 'RIGHT' as ReviewSide, onDiff: false };
    const key = `${path ?? ''}:${anchor.line ?? 0}:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    checks.push({ title, path, line: anchor.line, side: anchor.side, detail: item.detail.trim(), onDiff: anchor.onDiff });
  }
  return {
    summary: raw.summary.trim(),
    areas: raw.areas
      .map((area) => ({ name: area.name.trim(), files: area.files.map(cleanPath).filter(Boolean), change: area.change.trim(), purpose: area.purpose.trim() }))
      .filter((area) => area.name || area.change),
    problems: problems.slice(0, MAX_PROBLEMS),
    checks: checks.slice(0, MAX_CHECKS),
  };
}

const LABELS: Record<OutputLanguage, { changes: string; problems: string; checks: string; none: string; fix: string; why: string; kind: Record<ProblemKind, string> }> = {
  en: {
    changes: 'What changed',
    problems: 'Problems',
    checks: 'Worth checking',
    none: 'No problem that breaks the build or produces an error was found.',
    fix: 'Fix',
    why: 'why',
    kind: { build: 'build', runtime: 'runtime', data: 'data', security: 'security', contract: 'contract' },
  },
  tr: {
    changes: 'Neler değişti',
    problems: 'Sorunlar',
    checks: 'Kontrol edilmeye değer',
    none: 'Derlemeyi kıran ya da hata üreten bir sorun bulunmadı.',
    fix: 'Düzeltme',
    why: 'amaç',
    kind: { build: 'derleme', runtime: 'çalışma zamanı', data: 'veri', security: 'güvenlik', contract: 'sözleşme' },
  },
};

function place(path: string | null, line: number | null): string {
  if (!path) return '';
  return line ? ` (\`${path}:${line}\`)` : ` (\`${path}\`)`;
}

export function problemComment(problem: Pick<CodeReviewProblem, 'title' | 'evidence' | 'fix'>, language: OutputLanguage): string {
  const labels = LABELS[language];
  return [`**${problem.title}**`, problem.evidence, problem.fix ? `**${labels.fix}:** ${problem.fix}` : ''].filter(Boolean).join('\n\n');
}

export function checkComment(check: Pick<CodeReviewCheck, 'title' | 'detail'>): string {
  return [`**${check.title}**`, check.detail].filter(Boolean).join('\n\n');
}

export function reviewBodyOf(review: CodeReviewResult, language: OutputLanguage): string {
  const labels = LABELS[language];
  const lines: string[] = [review.summary];
  if (review.areas.length) lines.push('', `**${labels.changes}**`, ...review.areas.map((area) => `- **${area.name}**: ${area.change}${area.purpose ? ` (${labels.why}: ${area.purpose})` : ''}`));
  lines.push('', `**${labels.problems}**`);
  if (review.problems.length) lines.push(...review.problems.map((problem, index) => `${index + 1}. **${problem.title}**${place(problem.path, problem.line)} ${problem.evidence}${problem.fix ? ` **${labels.fix}:** ${problem.fix}` : ''}`));
  else lines.push(labels.none);
  if (review.checks.length) lines.push('', `**${labels.checks}**`, ...review.checks.map((check) => `- ${check.title}${place(check.path, check.line)}${check.detail ? `: ${check.detail}` : ''}`));
  return lines.join('\n').trim();
}

export function codeReviewReport(review: CodeReviewResult, language: OutputLanguage): string {
  const labels = LABELS[language];
  const lines: string[] = [review.summary];
  if (review.areas.length) lines.push('', `### ${labels.changes}`, ...review.areas.map((area) => `- **${area.name}**${area.files.length ? ` (${area.files.map((file) => `\`${file}\``).join(', ')})` : ''}: ${area.change}${area.purpose ? ` (${labels.why}: ${area.purpose})` : ''}`));
  lines.push('', `### ${labels.problems}`);
  if (review.problems.length) lines.push(...review.problems.map((problem) => `- **${problem.title}** [${labels.kind[problem.kind]}]${place(problem.path, problem.line)}: ${problem.evidence}${problem.fix ? ` **${labels.fix}:** ${problem.fix}` : ''}`));
  else lines.push(labels.none);
  if (review.checks.length) lines.push('', `### ${labels.checks}`, ...review.checks.map((check) => `- ${check.title}${place(check.path, check.line)}${check.detail ? `: ${check.detail}` : ''}`));
  return lines.join('\n').trim();
}
