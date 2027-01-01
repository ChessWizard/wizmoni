import type { Prisma } from '@prisma/client';
import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { languageOf } from '@/core/claude/scopes';
import type { ConflictBlocker, ConflictReason, ConflictSuggestion } from '@/core/delivery/conflicts';
import { COMPARE_FILE_LIMIT, CONFLICT_FILE_LIMIT, CONFLICT_JSON_SCHEMA, CONFLICT_JSON_SHAPE, conflictBlocks, conflictInstruction, conflictReport, conflictSuggestionSchema, mergeMessage, suggestionsOf } from '@/core/delivery/conflicts';
import type { GhCompareFile } from '@/core/delivery/github';
import type { MergeChunk } from '@/core/delivery/merge';
import { applyResolutions, conflictCount, markerLines, merge3, splitLines } from '@/core/delivery/merge';
import { describeError } from '@/core/format/errors';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { claudeFor, claudeTarget } from '@/services/settings/project-claude';
import type { GitHubClient } from './github';
import { GitHubError, gitHubDetail, gitHubFailure } from './github';
import { DeliveryError, clientOf } from './repos';

export const FILE_BYTES_LIMIT = 400_000;
const CLAUDE_BUDGET = 300_000;

export interface ConflictFileView {
  path: string;
  state: 'conflict' | 'clean' | 'unsupported' | 'deleted';
  reason: ConflictReason | null;
  chunks: MergeChunk[];
  conflicts: number;
}

export interface ConflictView {
  repository: { id: string; fullName: string; url: string | null };
  number: number;
  title: string;
  url: string | null;
  head: { ref: string; sha: string };
  base: { ref: string; sha: string };
  mergeBase: string | null;
  blocker: ConflictBlocker | null;
  files: ConflictFileView[];
  baseOnly: number;
  message: string;
}

interface PlannedFile extends ConflictFileView {
  merged: string | null;
}

interface Plan {
  view: ConflictView;
  files: PlannedFile[];
  baseOnly: GhCompareFile[];
  body: string;
  owner: string;
  name: string;
  client: GitHubClient;
}

async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

function pathsOf(file: GhCompareFile): string[] {
  return file.status === 'renamed' && file.previous_filename ? [file.filename, file.previous_filename] : [file.filename];
}

function touched(files: readonly GhCompareFile[]): Set<string> {
  return new Set(files.flatMap(pathsOf));
}

function indexed(files: readonly GhCompareFile[]): Map<string, GhCompareFile> {
  const map = new Map<string, GhCompareFile>();
  for (const file of files) for (const path of pathsOf(file)) map.set(path, file);
  return map;
}

function unsupported(path: string, reason: ConflictReason): PlannedFile {
  return { path, state: 'unsupported', reason, chunks: [], conflicts: 0, merged: null };
}

async function planFile(client: GitHubClient, owner: string, name: string, path: string, head: GhCompareFile, base: GhCompareFile, refs: { mergeBase: string; head: string; base: string }): Promise<PlannedFile> {
  if (head.status === 'renamed' || base.status === 'renamed') return unsupported(path, 'rename');
  const headRemoved = head.status === 'removed';
  const baseRemoved = base.status === 'removed';
  if (headRemoved && baseRemoved) return { path, state: 'deleted', reason: null, chunks: [], conflicts: 0, merged: null };
  if (headRemoved !== baseRemoved) return unsupported(path, 'modifyDelete');
  try {
    const added = head.status === 'added' && base.status === 'added';
    const [ancestor, ours, theirs] = await Promise.all([added ? Promise.resolve(null) : client.file(owner, name, path, refs.mergeBase), client.file(owner, name, path, refs.head), client.file(owner, name, path, refs.base)]);
    if (!ours || !theirs) return unsupported(path, 'unreadable');
    if (Math.max(ours.text.length, theirs.text.length, ancestor?.text.length ?? 0) > FILE_BYTES_LIMIT) return unsupported(path, 'tooLarge');
    const chunks = merge3(splitLines(ancestor?.text ?? ''), splitLines(ours.text), splitLines(theirs.text));
    const conflicts = conflictCount(chunks);
    if (conflicts) return { path, state: 'conflict', reason: null, chunks, conflicts, merged: null };
    return { path, state: 'clean', reason: null, chunks: [], conflicts: 0, merged: applyResolutions(chunks, []).text };
  } catch (error) {
    if (error instanceof GitHubError && error.key === 'delivery.error.invalid') {
      if (/binary/i.test(error.message)) return unsupported(path, 'binary');
      if (/too large/i.test(error.message)) return unsupported(path, 'tooLarge');
      if (/not a file/i.test(error.message)) return unsupported(path, 'submodule');
      return unsupported(path, 'unreadable');
    }
    throw error;
  }
}

async function planFor(projectId: string, repositoryId: string, number: number): Promise<Plan> {
  const repository = await prisma.codeRepository.findFirst({ where: { id: repositoryId, projectId }, include: { credential: true } });
  if (!repository) throw new DeliveryError('delivery.error.repository');
  const client = clientOf(repository.credential);
  const { owner, name } = repository;
  const fullName = `${owner}/${name}`;
  const pull = await client.pull(owner, name, number);
  const baseSha = await client.branchHead(owner, name, pull.base.ref);
  const view: ConflictView = {
    repository: { id: repository.id, fullName, url: repository.url },
    number: pull.number,
    title: pull.title,
    url: pull.html_url ?? null,
    head: { ref: pull.head.ref, sha: pull.head.sha },
    base: { ref: pull.base.ref, sha: baseSha },
    mergeBase: null,
    blocker: null,
    files: [],
    baseOnly: 0,
    message: mergeMessage(pull.base.ref, pull.head.ref),
  };
  const plan: Plan = { view, files: [], baseOnly: [], body: pull.body ?? '', owner, name, client };
  const stop = (blocker: ConflictBlocker): Plan => ({ ...plan, view: { ...view, blocker } });
  if (pull.state !== 'open' || pull.merged) return stop('notOpen');
  if (!pull.head.repo || pull.head.repo.full_name.toLowerCase() !== fullName.toLowerCase()) return stop('fork');
  const headSide = await client.compare(owner, name, baseSha, pull.head.sha);
  const mergeBase = headSide.merge_base_commit.sha;
  view.mergeBase = mergeBase;
  if (mergeBase === baseSha) return stop('upToDate');
  const baseSide = await client.compare(owner, name, mergeBase, baseSha);
  const headFiles = headSide.files ?? [];
  const baseFiles = baseSide.files ?? [];
  if (headFiles.length >= COMPARE_FILE_LIMIT || baseFiles.length >= COMPARE_FILE_LIMIT) return stop('tooManyFiles');
  const headTouched = touched(headFiles);
  const baseTouched = touched(baseFiles);
  const both = [...baseTouched].filter((path) => headTouched.has(path)).sort();
  if (both.length > CONFLICT_FILE_LIMIT) return stop('tooManyConflicts');
  const headBy = indexed(headFiles);
  const baseBy = indexed(baseFiles);
  const refs = { mergeBase, head: pull.head.sha, base: baseSha };
  const files = await pool(both, 4, (path) => planFile(client, owner, name, path, headBy.get(path) as GhCompareFile, baseBy.get(path) as GhCompareFile, refs));
  const baseOnly = baseFiles.filter((file) => !pathsOf(file).some((path) => headTouched.has(path)));
  view.files = files.map(({ merged: _merged, ...file }) => file);
  view.baseOnly = baseOnly.length;
  return { ...plan, view, files, baseOnly };
}

function failure(error: unknown): DeliveryError {
  if (error instanceof DeliveryError) return error;
  return new DeliveryError(gitHubFailure(error), gitHubDetail(error));
}

export async function conflictView(projectId: string, repositoryId: string, number: number): Promise<ConflictView> {
  try {
    return (await planFor(projectId, repositoryId, number)).view;
  } catch (error) {
    throw failure(error);
  }
}

export interface ResolveInput {
  repositoryId: string;
  number: number;
  headSha: string;
  baseSha: string;
  message: string;
  files: { path: string; content: string }[];
}

type TreeEntry = { path: string; mode: string; type: 'blob' | 'commit'; sha?: string | null; content?: string };

export async function resolveConflicts(projectId: string, input: ResolveInput): Promise<{ sha: string; url: string | null; files: number }> {
  try {
    const plan = await planFor(projectId, input.repositoryId, input.number);
    const { view, client, owner, name } = plan;
    if (view.blocker) throw new DeliveryError(`delivery.conflict.blocker.${view.blocker}`);
    if (view.head.sha !== input.headSha || view.base.sha !== input.baseSha) throw new DeliveryError('delivery.conflict.error.moved');
    const blocked = plan.files.filter((file) => file.state === 'unsupported');
    if (blocked.length) throw new DeliveryError('delivery.conflict.error.unsupported', blocked.map((file) => file.path).join(', '));
    const provided = new Map(input.files.map((file) => [file.path, file.content]));
    const [headCommit, baseCommit] = await Promise.all([client.gitCommit(owner, name, view.head.sha), client.gitCommit(owner, name, view.base.sha)]);
    const [headTree, baseTree] = await Promise.all([client.tree(owner, name, headCommit.tree.sha, true), client.tree(owner, name, baseCommit.tree.sha, true)]);
    if (headTree.truncated || baseTree.truncated) throw new DeliveryError('delivery.conflict.error.tooLarge');
    const headEntries = new Map(headTree.tree.map((entry) => [entry.path, entry]));
    const baseEntries = new Map(baseTree.tree.map((entry) => [entry.path, entry]));
    const entries: TreeEntry[] = [];
    for (const file of plan.files) {
      if (file.state === 'deleted') continue;
      let text: string;
      if (file.state === 'clean') text = file.merged ?? '';
      else {
        const content = provided.get(file.path);
        if (content === undefined) throw new DeliveryError('delivery.conflict.error.unresolved', file.path);
        if (markerLines(content).length) throw new DeliveryError('delivery.conflict.error.markers', file.path);
        text = content;
      }
      const mode = headEntries.get(file.path)?.mode ?? baseEntries.get(file.path)?.mode ?? '100644';
      if (mode !== '100644' && mode !== '100755') throw new DeliveryError('delivery.conflict.error.unsupported', file.path);
      entries.push({ path: file.path, mode, type: 'blob', content: text });
    }
    for (const file of plan.baseOnly) {
      if (file.status === 'removed' || (file.status === 'renamed' && file.previous_filename)) {
        const gone = file.status === 'removed' ? file.filename : (file.previous_filename as string);
        const old = headEntries.get(gone);
        if (old) entries.push({ path: gone, mode: old.mode, type: old.type === 'commit' ? 'commit' : 'blob', sha: null });
        if (file.status === 'removed') continue;
      }
      const entry = baseEntries.get(file.filename);
      if (!entry?.sha || (entry.type !== 'blob' && entry.type !== 'commit')) throw new DeliveryError('delivery.conflict.error.unsupported', file.filename);
      entries.push({ path: file.filename, mode: entry.mode, type: entry.type, sha: entry.sha });
    }
    const tree = await client.createTree(owner, name, headCommit.tree.sha, entries);
    const commit = await client.createCommit(owner, name, { message: input.message, tree: tree.sha, parents: [view.head.sha, view.base.sha] });
    try {
      await client.moveBranch(owner, name, view.head.ref, commit.sha);
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 422 || error.status === 409)) throw new DeliveryError('delivery.conflict.error.moved', error.message.slice(0, 300));
      throw error;
    }
    return { sha: commit.sha, url: commit.html_url ?? (view.repository.url ? `${view.repository.url.replace(/\/+$/, '')}/commit/${commit.sha}` : null), files: entries.length };
  } catch (error) {
    throw failure(error);
  }
}

export type SuggestOutcome = { suggestion: ConflictSuggestion; model: string; headSha: string; baseSha: string; omitted: string[] } | { error: string };

export async function suggestConflicts(request: { projectId: string; userId: string; repositoryId: string; number: number; language: OutputLanguage | null; pick?: { model?: string | null; effort?: string | null } | null }): Promise<SuggestOutcome> {
  let plan: Plan;
  try {
    plan = await planFor(request.projectId, request.repositoryId, request.number);
  } catch (error) {
    return { error: failure(error).key };
  }
  const { view } = plan;
  if (view.blocker) return { error: `delivery.conflict.blocker.${view.blocker}` };
  const conflicted = plan.files.filter((file) => file.state === 'conflict');
  if (!conflicted.length) return { error: 'delivery.conflict.error.none' };
  const run = await claudeFor(request.projectId, 'conflicts', request.pick);
  const target = await claudeTarget(run, request.userId);
  if ('error' in target) return { error: target.error === 'noAgent' ? 'delivery.pull.error.noAgent' : 'delivery.pull.error.noKey' };
  const language = languageOf(run.settings, 'manual', request.language);
  const blocks: string[] = [];
  const counts = new Map<string, number>();
  const omitted: string[] = [];
  let budget = CLAUDE_BUDGET;
  for (const file of conflicted) {
    const text = conflictBlocks(file.path, file.chunks);
    if (text.length > budget) {
      omitted.push(file.path);
      continue;
    }
    budget -= text.length;
    blocks.push(text);
    counts.set(file.path, file.conflicts);
  }
  if (!blocks.length) return { error: 'delivery.conflict.error.tooLargeForClaude' };
  const labels = { ours: view.head.ref, theirs: view.base.ref };
  const context = [
    ['<pull_request>', `repository: ${view.repository.fullName}`, `number: ${view.number}`, `title: ${view.title}`, `branch: ${view.head.ref} into ${view.base.ref}`, `description:\n${plan.body.slice(0, 4000)}`, '</pull_request>'].join('\n'),
    ['<conflicts>', ...blocks, '</conflicts>'].join('\n'),
  ].join('\n\n');
  const analysis = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine: run.engine,
      model: run.model,
      trigger: 'manual',
      kind: 'conflict',
      input: { effort: run.effort, language, label: `${view.repository.fullName}#${view.number} ${view.title}`.slice(0, 200), repositoryId: request.repositoryId, number: view.number, headSha: view.head.sha, baseSha: view.base.sha },
      createdById: request.userId,
    },
  });
  try {
    const outcome = await structuredCall({
      target: target.target,
      schema: conflictSuggestionSchema,
      jsonSchema: CONFLICT_JSON_SCHEMA,
      jsonShape: CONFLICT_JSON_SHAPE,
      context,
      instruction: conflictInstruction(language, labels),
      model: run.model,
      effort: run.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no resolution.');
    const suggestion = suggestionsOf(outcome.result, counts);
    const model = outcome.model ?? run.model;
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: suggestion.summary.slice(0, 1000) || null, text: conflictReport(suggestion), actions: suggestion as unknown as Prisma.InputJsonValue } });
    return { suggestion, model, headSha: view.head.sha, baseSha: view.base.sha, omitted };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error) };
  }
}
