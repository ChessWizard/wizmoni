import type { Prisma } from '@prisma/client';
import type { Attempt, TriedAttempt } from '@/core/claude/attempts';
import { failureReason, nextAttempt, saidInstead, StructuredFailure, toldFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { resolveChoice } from '@/core/claude/processes';
import { analysisEngine, languageOf } from '@/core/claude/scopes';
import { filesBlock, pullBlock } from '@/core/delivery/impact';
import type { GhPull, GhPullFile } from '@/core/delivery/pulls';
import { DIFF_PER_FILE, DIFF_TOTAL, diffBudget } from '@/core/delivery/pulls';
import type { CodeReviewResult, SourceFile, SymbolReference } from '@/core/delivery/review';
import { CODE_REVIEW_JSON_SCHEMA, CODE_REVIEW_JSON_SHAPE, branchesBlock, codeReviewInstruction, codeReviewOf, codeReviewReport, codeReviewSchema, isGenerated, referencesBlock, removedSymbols, reviewDiffBlock, sourceBudget, sourcesBlock, usageLines } from '@/core/delivery/review';
import { describeError } from '@/core/format/errors';
import { readyAgentFor } from '@/services/agent/registry';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { GitHubClient } from './github';
import { gitHubFailure } from './github';
import { DeliveryError, clientOf } from './repos';

const HEAD_FETCH = 25;
const BASE_FETCH = 10;
const REFERENCE_FETCH = 8;
const HEAD_TOTAL = 240_000;
const HEAD_PER_FILE = 80_000;
const BASE_TOTAL = 90_000;
const BASE_PER_FILE = 40_000;

export interface CodeReviewSeen {
  diffs: number;
  omitted: number;
  headFiles: number;
  baseFiles: number;
  references: number;
}

export interface CodeReviewView {
  id: string;
  at: number;
  by: string | null;
  model: string | null;
  status: string;
  headSha: string | null;
  baseSha: string | null;
  stale: boolean;
  review: CodeReviewResult | null;
  error: string | null;
  effort: string | null;
  tries: number;
  shortened: boolean;
  language: OutputLanguage;
  seen: CodeReviewSeen | null;
}

function isReview(value: unknown): value is CodeReviewResult {
  if (!value || typeof value !== 'object') return false;
  const review = value as Partial<CodeReviewResult>;
  return typeof review.summary === 'string' && Array.isArray(review.areas) && Array.isArray(review.problems) && Array.isArray(review.checks);
}

function seenOf(value: unknown): CodeReviewSeen | null {
  if (!value || typeof value !== 'object') return null;
  const seen = value as Record<string, unknown>;
  const number = (key: string) => (typeof seen[key] === 'number' ? (seen[key] as number) : 0);
  return { diffs: number('diffs'), omitted: number('omitted'), headFiles: number('headFiles'), baseFiles: number('baseFiles'), references: number('references') };
}

export async function codeReviewViews(projectId: string, repositoryId: string, number: number, headSha: string | null, take = 5): Promise<CodeReviewView[]> {
  const rows = await prisma.analysis.findMany({
    where: { projectId, kind: 'pullReview', AND: [{ input: { path: ['repositoryId'], equals: repositoryId } }, { input: { path: ['number'], equals: number } }] },
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, createdAt: true, createdById: true, model: true, status: true, actions: true, input: true, error: true },
  });
  const users = [...new Set(rows.map((row) => row.createdById).filter((id): id is string => Boolean(id)))];
  const names = new Map((users.length ? await prisma.user.findMany({ where: { id: { in: users } }, select: { id: true, name: true } }) : []).map((user) => [user.id, user.name]));
  return rows.map((row) => {
    const input = (row.input ?? {}) as { headSha?: unknown; baseSha?: unknown; effort?: unknown; share?: unknown; attempts?: unknown; language?: unknown; seen?: unknown };
    const sha = typeof input.headSha === 'string' ? input.headSha : null;
    const review = row.status === 'SUCCEEDED' && isReview(row.actions) ? row.actions : null;
    return {
      id: row.id,
      at: row.createdAt.getTime(),
      by: row.createdById ? names.get(row.createdById) ?? null : null,
      model: row.model,
      status: row.status,
      headSha: sha,
      baseSha: typeof input.baseSha === 'string' ? input.baseSha : null,
      stale: Boolean(headSha && sha && sha !== headSha),
      review,
      error: row.error,
      effort: typeof input.effort === 'string' ? input.effort : null,
      tries: (Array.isArray(input.attempts) ? input.attempts.length : 0) + 1,
      shortened: typeof input.share === 'number' && input.share < 1,
      language: input.language === 'tr' ? 'tr' : 'en',
      seen: seenOf(input.seen),
    };
  });
}

interface Gathered {
  baseSha: string | null;
  mergeBase: string | null;
  behind: number | null;
  movedOnBase: string[];
  head: SourceFile[];
  base: SourceFile[];
  references: SymbolReference[];
}

async function readFiles(client: GitHubClient, owner: string, name: string, paths: readonly string[], ref: string): Promise<SourceFile[]> {
  const read = await Promise.all(
    paths.map(async (path) => {
      try {
        const file = await client.file(owner, name, path, ref);
        return file ? { path, text: file.text } : null;
      } catch {
        return null;
      }
    }),
  );
  return read.filter((file): file is SourceFile => file !== null);
}

async function findReferences(client: GitHubClient, owner: string, name: string, files: readonly GhPullFile[], ref: string): Promise<SymbolReference[]> {
  const changed = new Set(files.map((file) => file.filename));
  const out: SymbolReference[] = [];
  let budget = REFERENCE_FETCH;
  for (const symbol of removedSymbols(files)) {
    let paths: string[];
    try {
      paths = await client.searchCode(owner, name, symbol, 8);
    } catch {
      continue;
    }
    const hits: SymbolReference['files'] = [];
    for (const path of paths) {
      if (budget <= 0) break;
      if (changed.has(path) || isGenerated(path)) continue;
      budget -= 1;
      try {
        const file = await client.file(owner, name, path, ref);
        const lines = file ? usageLines(file.text, symbol) : [];
        if (lines.length) hits.push({ path, lines });
      } catch {
        continue;
      }
    }
    out.push({ symbol, files: hits });
  }
  return out;
}

async function gather(client: GitHubClient, owner: string, name: string, pull: GhPull, files: readonly GhPullFile[]): Promise<Gathered> {
  const changed = new Set(files.map((file) => file.filename));
  let baseSha: string | null = null;
  let mergeBase: string | null = null;
  let behind: number | null = null;
  let movedOnBase: string[] = [];
  try {
    baseSha = await client.branchHead(owner, name, pull.base.ref);
    const headSide = await client.compare(owner, name, baseSha, pull.head.sha);
    mergeBase = headSide.merge_base_commit.sha;
    behind = headSide.behind_by ?? null;
    if (mergeBase !== baseSha) movedOnBase = ((await client.compare(owner, name, mergeBase, baseSha)).files ?? []).map((file) => file.filename);
  } catch {
    movedOnBase = [];
  }
  const readable = files
    .filter((file) => file.status !== 'removed' && !isGenerated(file.filename))
    .sort((a, b) => b.changes - a.changes)
    .slice(0, HEAD_FETCH)
    .map((file) => file.filename);
  const overlap = movedOnBase.filter((path) => changed.has(path) && !isGenerated(path)).slice(0, BASE_FETCH);
  const [head, base, references] = await Promise.all([
    readFiles(client, owner, name, readable, pull.head.sha),
    baseSha ? readFiles(client, owner, name, overlap, baseSha) : Promise.resolve([]),
    findReferences(client, owner, name, files, baseSha ?? pull.base.ref),
  ]);
  return { baseSha, mergeBase, behind, movedOnBase, head, base, references };
}

export type CodeReviewOutcome = { review: CodeReviewResult; analysisId: string; model: string } | { error: string };

export async function reviewPullCode(request: { projectId: string; userId: string; repositoryId: string; number: number; language: OutputLanguage; pick?: { model?: string | null; effort?: string | null } | null }): Promise<CodeReviewOutcome> {
  const repository = await prisma.codeRepository.findFirst({ where: { id: request.repositoryId, projectId: request.projectId }, include: { credential: true } });
  if (!repository) return { error: 'delivery.error.repository' };
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, 'manual');
  const scope = resolveChoice(settings, await projectClaude(request.projectId), 'pullImpact', request.pick);
  const language = languageOf(settings, 'manual', request.language);
  let target: StructuredTarget;
  if (engine === 'claude-code') target = { engine: 'claude-code' };
  else if (engine === 'agent') {
    const agent = await readyAgentFor(request.userId);
    if (!agent) return { error: 'delivery.pull.error.noAgent' };
    target = { engine: 'agent', agentId: agent.id, machine: agent.name };
  } else {
    const { key } = await anthropicKey();
    if (!key) return { error: 'delivery.pull.error.noKey' };
    target = { engine: 'api', apiKey: key, fallbacks: settings.fallbacks };
  }
  const client = clientOf(repository.credential);
  const fullName = `${repository.owner}/${repository.name}`;
  let pull: GhPull;
  let files: GhPullFile[];
  try {
    [pull, files] = await Promise.all([client.pull(repository.owner, repository.name, request.number), client.pullFiles(repository.owner, repository.name, request.number)]);
  } catch (error) {
    return { error: error instanceof DeliveryError ? error.key : gitHubFailure(error) };
  }
  const input = { effort: scope.effort, language, label: `${fullName}#${pull.number} ${pull.title}`.slice(0, 200), repositoryId: repository.id, repository: fullName, number: pull.number, headSha: pull.head.sha };
  const row = await prisma.analysis.create({ data: { projectId: request.projectId, engine, model: scope.model, trigger: 'manual', kind: 'pullReview', input, createdById: request.userId } });
  const tried: TriedAttempt[] = [];
  let extra: Record<string, unknown> = {};
  try {
    const sources = await gather(client, repository.owner, repository.name, pull, files);
    extra = { baseSha: sources.baseSha, mergeBase: sources.mergeBase };
    const facts = [
      pullBlock({
        repository: fullName,
        number: pull.number,
        title: pull.title,
        author: pull.user?.login ?? null,
        base: pull.base.ref,
        head: pull.head.ref,
        body: pull.body ?? null,
        additions: pull.additions ?? 0,
        deletions: pull.deletions ?? 0,
        files: pull.changed_files ?? files.length,
        commits: pull.commits ?? 0,
        labels: (pull.labels ?? []).map((label) => label.name),
      }),
      branchesBlock({ base: pull.base.ref, baseSha: sources.baseSha ?? pull.base.ref, head: pull.head.ref, headSha: pull.head.sha, mergeBase: sources.mergeBase, behind: sources.behind, movedOnBase: sources.movedOnBase }),
      filesBlock(files, new Map()),
    ].join('\n\n');
    const reviewable = files.filter((file) => !isGenerated(file.filename));
    const generated = files.filter((file) => isGenerated(file.filename)).map((file) => `${file.filename} (generated)`);
    const build = (share: number) => {
      const diff = diffBudget(reviewable, new Set(), Math.round(DIFF_TOTAL * share), Math.round(DIFF_PER_FILE * share));
      const head = sourceBudget(sources.head, Math.round(HEAD_TOTAL * share), Math.round(HEAD_PER_FILE * share));
      const base = sourceBudget(sources.base, Math.round(BASE_TOTAL * share), Math.round(BASE_PER_FILE * share));
      const context = [
        facts,
        reviewDiffBlock(diff.included, [...diff.omitted, ...generated]),
        sourcesBlock('head_files', 'The full new version of changed files, with line numbers.', head),
        sourcesBlock('base_moved', `The current version on ${pull.base.ref} of changed files that ${pull.base.ref} also changed after this branch was cut, with line numbers.`, base),
        referencesBlock(sources.references, pull.base.ref),
      ].join('\n\n');
      const seen = { diffs: diff.included.length, omitted: diff.omitted.length + generated.length, headFiles: head.included.length, baseFiles: base.included.length, references: sources.references.reduce((sum, reference) => sum + reference.files.length, 0) };
      return { context, seen };
    };
    let attempt: Attempt = { effort: scope.effort, share: 1 };
    for (;;) {
      try {
        const built = build(attempt.share);
        const outcome = await structuredCall({
          target,
          schema: codeReviewSchema,
          jsonSchema: CODE_REVIEW_JSON_SCHEMA,
          jsonShape: CODE_REVIEW_JSON_SHAPE,
          context: built.context,
          instruction: codeReviewInstruction(language),
          model: scope.model,
          effort: attempt.effort,
        });
        if (!outcome.result) throw new StructuredFailure(saidInstead(outcome.text) || 'Claude returned no review.', 'shape');
        const review = codeReviewOf(outcome.result, files);
        const model = outcome.model ?? scope.model;
        await prisma.analysis.update({
          where: { id: row.id },
          data: {
            status: 'SUCCEEDED',
            finishedAt: new Date(),
            model,
            input: { ...input, ...extra, effort: attempt.effort, share: attempt.share, seen: built.seen, attempts: tried as unknown as Prisma.InputJsonValue } as Prisma.InputJsonValue,
            summary: review.summary.slice(0, 1000) || null,
            text: codeReviewReport(review, language),
            actions: review as unknown as Prisma.InputJsonValue,
          },
        });
        return { review, analysisId: row.id, model };
      } catch (error) {
        const reason = failureReason(error);
        tried.push({ ...attempt, reason, error: describeError(error).slice(0, 400) });
        const next = nextAttempt(attempt, reason, tried.length);
        if (!next) throw error;
        attempt = next;
      }
    }
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message, input: { ...input, ...extra, attempts: tried as unknown as Prisma.InputJsonValue } as Prisma.InputJsonValue } });
    return { error: toldFailure(error) };
  }
}
