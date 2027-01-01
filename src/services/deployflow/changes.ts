import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { languageOf } from '@/core/claude/scopes';
import type { ChangeSet, ReleaseReview, StepChanges } from '@/core/deployflow/changes';
import { PATCH_BUDGET, RELEASE_REVIEW_JSON_SCHEMA, RELEASE_REVIEW_JSON_SHAPE, changeSignals, changesBlock, releaseBlock, releaseReviewSchema, reviewInstruction, reviewOf, reviewReport } from '@/core/deployflow/changes';
import type { FlowDefinition } from '@/core/deployflow/model';
import { describeError } from '@/core/format/errors';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { providerOf } from '@/services/delivery/providers';
import type { ProviderRepository } from '@/services/delivery/providers/types';
import { claudeFor, claudeTarget } from '@/services/settings/project-claude';
import { usesOf } from './facts';

const SHOWN_COMMITS = 30;
const SHOWN_FILES = 60;

export type ChangeFetcher = (repository: ProviderRepository, from: string, to: string) => Promise<ChangeSet | null>;

const fetchChanges: ChangeFetcher = async (repository, from, to) => {
  const provider = providerOf(repository);
  return provider.changes ? provider.changes(repository, from, to) : null;
};

async function runningRevision(link: { resourceId: string; repositoryId: string; workflow: string | null }): Promise<string | null> {
  const marker = await prisma.deployMarker.findFirst({
    where: { resourceId: link.resourceId, pipelineRun: { repositoryId: link.repositoryId } },
    orderBy: { at: 'desc' },
    select: { revision: true, pipelineRun: { select: { sha: true } } },
  });
  const fromMarker = marker?.pipelineRun?.sha ?? marker?.revision ?? null;
  if (fromMarker) return fromMarker;
  const file = link.workflow?.split('/').pop() ?? null;
  const run = await prisma.pipelineRun.findFirst({
    where: { repositoryId: link.repositoryId, conclusion: 'success', deployedAt: { not: null }, sha: { not: null }, ...(file ? { workflowPath: { endsWith: file } } : {}) },
    orderBy: { deployedAt: 'desc' },
    select: { sha: true },
  });
  return run?.sha ?? null;
}

export interface CollectedChanges {
  steps: StepChanges[];
  patches: Map<string, Map<string, string>>;
}

export async function collectChanges(projectId: string, definition: FlowDefinition, selection: readonly string[], fetcher: ChangeFetcher = fetchChanges): Promise<CollectedChanges> {
  const chosen = selection.length ? new Set(selection) : null;
  const deploys = definition.steps.filter((step) => step.kind === 'deploy' && (!chosen || chosen.has(step.id)));
  const patches = new Map<string, Map<string, string>>();
  const steps = await Promise.all(
    deploys.map(async (step): Promise<StepChanges | null> => {
      if (step.kind !== 'deploy') return null;
      const link = await prisma.repoLink.findFirst({ where: { id: step.linkId, projectId }, include: { resource: { select: { id: true, name: true } }, repository: { include: { credential: true } } } });
      if (!link) return null;
      const repository = link.repository as ProviderRepository;
      const to = step.ref ?? link.ref ?? repository.defaultBranch ?? 'main';
      const base: StepChanges = { stepId: step.id, stepName: step.name, resourceId: link.resourceId, resource: link.resource.name, repository: `${repository.owner}/${repository.name}`, from: null, to, state: 'changes', error: null, commits: [], totalCommits: 0, files: [], totalFiles: 0, signals: [] };
      const from = await runningRevision(link);
      if (!from) return { ...base, state: 'firstDeploy' };
      const withFrom = { ...base, from };
      if (from === to) return { ...withFrom, state: 'same' };
      try {
        const changes = await fetcher(repository, from, to);
        if (!changes) return { ...withFrom, state: 'unsupported' };
        if (!changes.commits.length && !changes.files.length) return { ...withFrom, state: 'same' };
        patches.set(step.id, new Map(changes.files.filter((file) => file.patch).map((file) => [file.filename, file.patch as string])));
        return {
          ...withFrom,
          commits: changes.commits.slice(-SHOWN_COMMITS).reverse(),
          totalCommits: changes.totalCommits,
          files: changes.files.slice(0, SHOWN_FILES).map((file) => ({ filename: file.filename, status: file.status, additions: file.additions, deletions: file.deletions })),
          totalFiles: changes.files.length,
          signals: changeSignals(changes.files),
        };
      } catch (error) {
        return { ...withFrom, state: 'error', error: describeError(error).slice(0, 300) };
      }
    }),
  );
  return { steps: steps.filter((step): step is StepChanges => step !== null), patches };
}

export type ReviewOutcome = { review: ReleaseReview; analysisId: string; model: string } | { error: string; analysisId?: string };

export async function reviewRelease(
  request: { projectId: string; userId: string; name: string; definition: FlowDefinition; selection: readonly string[]; language: OutputLanguage | null; pick?: { model?: string | null; effort?: string | null } | null },
  fetcher: ChangeFetcher = fetchChanges,
): Promise<ReviewOutcome> {
  const collected = await collectChanges(request.projectId, request.definition, request.selection, fetcher);
  if (!collected.steps.some((step) => step.state === 'changes')) return { error: 'deployflow.review.error.nothing' };
  const run = await claudeFor(request.projectId, 'deployFlows', request.pick);
  const target = await claudeTarget(run, request.userId);
  if ('error' in target) return { error: target.error === 'noAgent' ? 'deployflow.plan.error.noAgent' : 'deployflow.plan.error.noKey' };
  const language = languageOf(run.settings, 'manual', request.language);
  const analysis = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine: run.engine,
      model: run.model,
      trigger: 'manual',
      kind: 'deployflow-review',
      input: { effort: run.effort, language, label: request.name.slice(0, 200), steps: collected.steps.map((step) => ({ step: step.stepId, from: step.from, to: step.to, commits: step.totalCommits })) },
      createdById: request.userId,
    },
  });
  try {
    const uses = await usesOf(request.projectId);
    const names = new Map(collected.steps.map((step) => [step.resourceId, step.resource]));
    const resources = await prisma.resource.findMany({ where: { projectId: request.projectId }, select: { id: true, name: true } });
    for (const resource of resources) if (!names.has(resource.id)) names.set(resource.id, resource.name);
    const involved = new Set(collected.steps.map((step) => step.resourceId));
    const dependencyLines = uses.filter((edge) => involved.has(edge.from) || involved.has(edge.to)).map((edge) => `- ${names.get(edge.from) ?? edge.from} uses ${names.get(edge.to) ?? edge.to}`);
    const budget = { left: PATCH_BUDGET };
    const context = [
      releaseBlock(request.definition, request.selection),
      `<dependencies>\n${dependencyLines.join('\n') || 'none'}\n</dependencies>`,
      ...collected.steps.map((step) => changesBlock(step, collected.patches.get(step.stepId) ?? new Map(), budget)),
    ].join('\n\n');
    const outcome = await structuredCall({
      target: target.target,
      schema: releaseReviewSchema,
      jsonSchema: RELEASE_REVIEW_JSON_SCHEMA,
      jsonShape: RELEASE_REVIEW_JSON_SHAPE,
      context,
      instruction: reviewInstruction(language),
      model: run.model,
      effort: run.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no review.');
    const review = reviewOf(outcome.result, new Set(request.definition.steps.map((step) => step.id)));
    const model = outcome.model ?? run.model;
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: review.summary || null, text: reviewReport(review), actions: review as object } });
    return { review, analysisId: analysis.id, model };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error), analysisId: analysis.id };
  }
}
