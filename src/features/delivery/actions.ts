'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { connectionSchema, dispatchSchema, linkSchema, reviewSchema, tokenSchema } from '@/core/delivery/model';
import { pullCommentSchema, pullMergeSchema, pullReviewSchema } from '@/core/delivery/pulls';
import { claudePickSchema } from '@/core/claude/processes';
import { TEXT_TOO_LONG, claudeQuestion } from '@/core/claude/text';
import { audit } from '@/services/audit/log';
import { requireAnyFeature, requireFeature } from '@/services/auth/guard';
import type { RunDetail, RunFilter, RunView } from '@/services/delivery/pipelines';
import { RUN_FILTERS, cancelPipeline, dispatchDeploy, rerunPipeline, reviewDeployment, runDetail, runsPage, syncRepository } from '@/services/delivery/pipelines';
import type { RepositoryChoice } from '@/services/delivery/repos';
import { DeliveryError, addRepository, availableRepositories, connectGitHub, deleteLink, removeConnection, removeRepository, replaceToken, repositoryOptions, saveLink, testConnection } from '@/services/delivery/repos';
import { prisma } from '@/services/db/client';
import { analyzePull } from '@/services/delivery/impact';
import type { JobLogView } from '@/services/delivery/logs';
import type { RunDiagnosisView } from '@/services/delivery/diagnosis';
import type { SaveOutcome } from '@/services/delivery/authoring';
import { resolveConflicts, suggestConflicts } from '@/services/delivery/conflicts';
import type { ConflictSuggestion } from '@/core/delivery/conflicts';
import { draftWorkflow, saveWorkflow, workflowSource } from '@/services/delivery/authoring';
import type { WorkflowDraft } from '@/core/delivery/workflows';
import { WORKFLOW_MAX_BYTES, WORKFLOW_PATH, workflowSaveSchema } from '@/core/delivery/workflows';
import { diagnoseRun, runDiagnoses, startRunChat } from '@/services/delivery/diagnosis';
import { jobLogView } from '@/services/delivery/logs';
import type { PullDetail, PullListItem } from '@/services/delivery/pulls';
import { commentOnPull, mergePull, openPulls, pullDetail, reviewPull } from '@/services/delivery/pulls';
import { getLocale } from '@/services/panel/locale';
import { type Deferred, settleOrDefer } from '@/services/claude/deferred';
import { formSchema, startSchema } from '@/core/delivery/dispatch';
import type { DispatchFormView, RollbackPlan } from '@/services/delivery/dispatch';
import { dispatchForm, rollbackDeploy, rollbackPlan, startWorkflow } from '@/services/delivery/dispatch';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';

type Done = { ok: true } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return message === TEXT_TOO_LONG || /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

async function guarded<T extends object>(work: () => Promise<T>): Promise<T | { error: string; detail?: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DeliveryError) return error.detail ? { error: error.key, detail: error.detail } : { error: error.key };
    throw error;
  }
}

function field(input: unknown, key: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : '';
}

async function forgetEtag(repositoryId: string): Promise<void> {
  await prisma.codeRepository.updateMany({ where: { id: repositoryId }, data: { etag: null, syncedAt: new Date(0) } });
}

export async function connectGitHubAction(projectId: string, input: unknown): Promise<{ ok: true; login: string | null } | { error: string }> {
  const user = await requireFeature('delivery.connections', projectId);
  const parsed = connectionSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await connectGitHub(projectId, parsed.data);
    await audit('delivery.connection.added', { id: saved.id, name: parsed.data.name, login: saved.login, apiUrl: parsed.data.apiUrl }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, login: saved.login };
  });
}

export async function replaceTokenAction(projectId: string, credentialId: string, input: unknown): Promise<{ ok: true; login: string | null } | { error: string }> {
  const user = await requireFeature('delivery.connections', projectId, { credential: credentialId });
  const parsed = tokenSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await replaceToken(credentialId, parsed.data.token);
    await audit('delivery.connection.token', { id: credentialId, login: saved.login }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, login: saved.login };
  });
}

export async function testConnectionAction(projectId: string, credentialId: string): Promise<{ ok: true; login: string; scopes: string | null; expiresAt: string | null } | { error: string }> {
  await requireFeature('delivery.connections', projectId, { credential: credentialId });
  return guarded(async () => {
    const result = await testConnection(credentialId);
    refresh();
    return { ok: true as const, ...result };
  });
}

export async function removeConnectionAction(projectId: string, credentialId: string): Promise<Done> {
  const user = await requireFeature('delivery.connections', projectId, { credential: credentialId });
  const removed = await removeConnection(credentialId);
  if (!removed) return { error: 'delivery.error.connection' };
  await audit('delivery.connection.removed', { id: credentialId, name: removed.name }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function availableRepositoriesAction(projectId: string, credentialId: string, query: string): Promise<{ items: RepositoryChoice[] } | { error: string }> {
  await requireFeature('delivery.connections', projectId, { credential: credentialId });
  return guarded(async () => ({ items: await availableRepositories(credentialId, String(query ?? '').slice(0, 100)) }));
}

export async function addRepositoryAction(projectId: string, credentialId: string, fullName: string): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requireFeature('delivery.connections', projectId, { credential: credentialId });
  return guarded(async () => {
    const saved = await addRepository(projectId, credentialId, String(fullName ?? ''));
    await audit('delivery.repository.added', { id: saved.id, repository: saved.fullName }, { projectId, userId: user.id });
    await syncRepository(saved.id).catch(() => undefined);
    refresh();
    return { ok: true as const, id: saved.id };
  });
}

export async function removeRepositoryAction(projectId: string, repositoryId: string): Promise<Done> {
  const user = await requireFeature('delivery.connections', projectId, { repository: repositoryId });
  const removed = await removeRepository(repositoryId);
  if (!removed) return { error: 'delivery.error.repository' };
  await audit('delivery.repository.removed', { id: repositoryId, repository: removed.fullName }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function syncRepositoryAction(projectId: string, repositoryId: string): Promise<{ ok: true; changed: number } | { error: string }> {
  await requireFeature('delivery.sync', projectId, { repository: repositoryId });
  await forgetEtag(repositoryId);
  const result = await syncRepository(repositoryId);
  refresh();
  return result.error ? { error: result.error } : { ok: true, changed: result.changed };
}

export async function repositoryOptionsAction(projectId: string, repositoryId: string): Promise<{ workflows: { name: string; path: string; active: boolean }[]; branches: string[]; tags: string[]; defaultBranch: string | null; freeRef?: boolean } | { error: string }> {
  await requireAnyFeature(['delivery.runs.start', 'delivery.connections.links', 'delivery.deployFlows.manage'], projectId, { repository: repositoryId });
  return guarded(() => repositoryOptions(repositoryId));
}

export async function saveLinkAction(projectId: string, input: unknown, id?: string): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requireFeature('delivery.connections.links', projectId, id ? { repoLink: id } : undefined);
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveLink(projectId, parsed.data, id);
    await forgetEtag(parsed.data.repositoryId);
    await audit(id ? 'delivery.link.updated' : 'delivery.link.added', { id: saved.id, repositoryId: parsed.data.repositoryId, resourceId: parsed.data.resourceId, workflow: parsed.data.workflow, ref: parsed.data.ref, tagPattern: parsed.data.tagPattern }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, id: saved.id };
  });
}

export async function deleteLinkAction(projectId: string, id: string): Promise<Done> {
  const user = await requireFeature('delivery.connections.links', projectId, { repoLink: id });
  const removed = await deleteLink(id);
  if (!removed) return { error: 'delivery.error.link' };
  await audit('delivery.link.removed', { id }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function loadRunsAction(projectId: string, options: { filter?: string; repositoryId?: string | null; resourceId?: string | null; cursor?: string | null }): Promise<{ items: RunView[]; next: string | null }> {
  await requireFeature('delivery.runs', projectId);
  const filter: RunFilter = (RUN_FILTERS as readonly string[]).includes(options.filter ?? '') ? (options.filter as RunFilter) : 'all';
  return runsPage(projectId, { filter, repositoryId: options.repositoryId || null, resourceId: options.resourceId || null, cursor: options.cursor || null });
}

export async function runDetailAction(projectId: string, runId: string): Promise<RunDetail | { error: string }> {
  await requireFeature('delivery.runs', projectId, { pipelineRun: runId });
  const detail = await runDetail(runId);
  return detail ?? { error: 'delivery.error.run' };
}

export async function jobLogAction(projectId: string, runId: string, jobId: number): Promise<JobLogView | { error: string; detail?: string }> {
  await requireFeature('delivery.runs.logs', projectId, { pipelineRun: runId });
  if (!Number.isSafeInteger(jobId) || jobId <= 0) return { error: 'delivery.error.run' };
  return guarded(() => jobLogView(runId, jobId));
}

export async function runDiagnosesAction(projectId: string, runId: string): Promise<RunDiagnosisView[] | { error: string }> {
  await requireFeature('delivery.runs', projectId, { pipelineRun: runId });
  return runDiagnoses(projectId, runId);
}

export async function diagnoseRunAction(projectId: string, runId: string, pick?: unknown): Promise<Deferred<{ ok: true; analysisId: string } | Failed>> {
  const user = await requireFeature('delivery.runs.claude', projectId, { pipelineRun: runId });
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await diagnoseRun({ projectId, userId: user.id, runId, language, pick: chosen.success ? chosen.data : null });
    if ('error' in result) return { error: result.error };
    await audit('delivery.run.diagnosed', { runId, analysisId: result.analysisId, model: result.model }, { projectId, userId: user.id });
    return { ok: true as const, analysisId: result.analysisId };
  });
}

export async function runChatAction(projectId: string, runId: string): Promise<{ id: string; href: string } | Failed> {
  const user = await requireFeature('delivery.runs.claude', projectId, { pipelineRun: runId });
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } });
  if (!project) return { error: 'delivery.error.run' };
  const result = await startRunChat({ projectId, userId: user.id, runId, slug: project.slug });
  if ('error' in result) return result;
  revalidatePath('/p', 'layout');
  return { id: result.id, href: `/p/${project.slug}/assistant?s=${result.id}` };
}

const draftInput = z.object({
  repositoryId: z.string().trim().min(1),
  request: claudeQuestion().min(3, 'delivery.workflow.error.request'),
  path: z.string().trim().regex(WORKFLOW_PATH, 'delivery.workflow.error.path').nullable().default(null),
  current: z.string().max(WORKFLOW_MAX_BYTES, 'delivery.workflow.error.tooLarge').nullable().default(null),
  resourceId: z.string().trim().min(1).nullable().default(null),
  files: fileIdsSchema,
});

export async function draftWorkflowAction(projectId: string, input: unknown, pick?: unknown): Promise<Deferred<{ ok: true; draft: WorkflowDraft; model: string } | Failed>> {
  const user = await requireFeature('delivery.workflows.draft', projectId, { repository: field(input, 'repositoryId') });
  const parsed = draftInput.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'workflow', projectId }, (files) =>
      draftWorkflow({
        projectId,
        userId: user.id,
        repositoryId: parsed.data.repositoryId,
        request: parsed.data.request,
        path: parsed.data.path,
        current: parsed.data.current,
        resourceId: parsed.data.resourceId,
        language,
        pick: chosen.success ? chosen.data : null,
        files,
      }),
    );
    if ('error' in result) return { error: result.error };
    return { ok: true as const, draft: result.draft, model: result.model };
  });
}

export async function workflowSourceAction(projectId: string, repositoryId: string, path: string): Promise<{ path: string; text: string; sha: string } | Failed> {
  await requireFeature('delivery.workflows', projectId, { repository: repositoryId });
  if (!WORKFLOW_PATH.test(path)) return { error: 'delivery.workflow.error.path' };
  try {
    return (await workflowSource(projectId, repositoryId, path)) ?? { error: 'delivery.error.notFound' };
  } catch (error) {
    if (error instanceof DeliveryError) return error.detail ? { error: error.key, detail: error.detail } : { error: error.key };
    throw error;
  }
}

export async function saveWorkflowAction(projectId: string, input: unknown): Promise<({ ok: true } & SaveOutcome) | Failed> {
  const user = await requireFeature('delivery.workflows.save', projectId, { repository: field(input, 'repositoryId') });
  const parsed = workflowSaveSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (parsed.data.linkResourceId) {
    const owned = await prisma.resource.findFirst({ where: { id: parsed.data.linkResourceId, projectId }, select: { id: true } });
    if (!owned) return { error: 'delivery.error.resource' };
  }
  return guarded(async () => {
    const saved = await saveWorkflow(projectId, parsed.data);
    await audit('delivery.workflow.saved', { repositoryId: parsed.data.repositoryId, path: parsed.data.path, mode: saved.mode, branch: saved.branch, ...(saved.mode === 'pull' ? { number: saved.number } : { sha: saved.sha }), linked: saved.linked }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, ...saved };
  });
}

const resolveSchema = z.object({
  repositoryId: z.string().trim().min(1),
  number: z.number().int().positive(),
  headSha: z.string().regex(/^[0-9a-f]{40}$/i),
  baseSha: z.string().regex(/^[0-9a-f]{40}$/i),
  message: z.string().trim().min(1, 'delivery.workflow.error.message').max(500),
  files: z.array(z.object({ path: z.string().min(1).max(500), content: z.string().max(2_000_000) })).max(60),
});

export async function resolveConflictsAction(projectId: string, input: unknown): Promise<{ ok: true; sha: string; url: string | null } | Failed> {
  const user = await requireFeature('delivery.pulls.conflicts', projectId, { repository: field(input, 'repositoryId') });
  const parsed = resolveSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await resolveConflicts(projectId, parsed.data);
    await audit('delivery.pull.conflictsResolved', { repositoryId: parsed.data.repositoryId, number: parsed.data.number, head: parsed.data.headSha, base: parsed.data.baseSha, sha: done.sha, files: done.files }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, sha: done.sha, url: done.url };
  });
}

export async function suggestConflictsAction(projectId: string, repositoryId: string, number: number, pick?: unknown): Promise<Deferred<{ ok: true; suggestion: ConflictSuggestion; model: string; headSha: string; baseSha: string; omitted: string[] } | Failed>> {
  const user = await requireFeature(['delivery.pulls.conflicts', 'delivery.pulls.claude'], projectId, { repository: repositoryId });
  const parsed = pullNumber(number);
  if (parsed === null) return { error: 'delivery.pull.error.number' };
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await suggestConflicts({ projectId, userId: user.id, repositoryId, number: parsed, language, pick: chosen.success ? chosen.data : null });
    if ('error' in result) return { error: result.error };
    return { ok: true as const, ...result };
  });
}

export async function dispatchAction(projectId: string, input: unknown): Promise<{ ok: true; ref: string; runId: string | null; url: string | null } | { error: string; detail?: string }> {
  const user = await requireFeature('delivery.runs.start', projectId, { repoLink: field(input, 'linkId') });
  const parsed = dispatchSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const sent = await dispatchDeploy(projectId, parsed.data, user.id);
    await audit('delivery.dispatched', { linkId: parsed.data.linkId, repository: sent.repository, workflow: sent.workflow, ref: sent.ref, resourceId: sent.resourceId, runId: sent.runId, inputs: sent.inputs }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, ref: sent.ref, runId: sent.runId, url: sent.url };
  });
}

export async function dispatchFormAction(projectId: string, input: unknown): Promise<DispatchFormView | { error: string; detail?: string }> {
  await requireFeature('delivery.runs.start', projectId, { repository: field(input, 'repositoryId') });
  const parsed = formSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(() => dispatchForm(projectId, parsed.data));
}

export async function startWorkflowAction(projectId: string, input: unknown): Promise<{ ok: true; ref: string; runId: string | null; url: string | null } | { error: string; detail?: string }> {
  const user = await requireFeature('delivery.runs.start', projectId, { repository: field(input, 'repositoryId') });
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const sent = await startWorkflow(projectId, parsed.data, user.id);
    await audit('delivery.started', { repository: sent.repository, workflow: sent.workflow, ref: sent.ref, runId: sent.runId, inputs: sent.inputs }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, ref: sent.ref, runId: sent.runId, url: sent.url };
  });
}

export async function rollbackPlanAction(projectId: string, linkId: string): Promise<RollbackPlan | { error: string }> {
  await requireFeature('delivery.runs.rollback', projectId, { repoLink: linkId });
  return guarded(() => rollbackPlan(projectId, linkId));
}

export async function rollbackAction(projectId: string, linkId: string, expected?: { currentRunId: string; targetRunId: string }): Promise<{ ok: true; runId: string } | { error: string; detail?: string }> {
  const user = await requireFeature('delivery.runs.rollback', projectId, { repoLink: linkId });
  const shown = expected && typeof expected.currentRunId === 'string' && typeof expected.targetRunId === 'string' ? { currentRunId: expected.currentRunId, targetRunId: expected.targetRunId } : null;
  return guarded(async () => {
    const done = await rollbackDeploy(projectId, linkId, user.id, shown);
    await audit('delivery.rolled_back', { linkId, repository: done.repository, resourceId: done.resource.id, runId: done.runId, revision: done.revision }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, runId: done.runId };
  });
}

export async function reviewAction(projectId: string, input: unknown): Promise<{ ok: true; environments: string[] } | { error: string }> {
  const user = await requireFeature('delivery.runs.control', projectId, { pipelineRun: field(input, 'runId') });
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await reviewDeployment(parsed.data, user.name || user.email);
    await audit(parsed.data.decision === 'approved' ? 'delivery.approved' : 'delivery.rejected', { runId: parsed.data.runId, repository: done.repository, environments: done.environments, comment: parsed.data.comment.slice(0, 200) }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, environments: done.environments };
  });
}

export async function rerunAction(projectId: string, runId: string, failedOnly: boolean): Promise<{ ok: true; runId: string } | { error: string }> {
  const user = await requireFeature('delivery.runs.control', projectId, { pipelineRun: runId });
  return guarded(async () => {
    const done = await rerunPipeline(runId, Boolean(failedOnly), user.id);
    await audit('delivery.rerun', { runId, next: done.runId, repository: done.repository, workflow: done.workflow, failedOnly: Boolean(failedOnly) }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, runId: done.runId };
  });
}

export async function cancelAction(projectId: string, runId: string): Promise<Done> {
  const user = await requireFeature('delivery.runs.control', projectId, { pipelineRun: runId });
  return guarded(async () => {
    const done = await cancelPipeline(runId);
    await audit('delivery.cancelled', { runId, repository: done.repository, workflow: done.workflow }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const };
  });
}

type Failed = { error: string; detail?: string };

function pullNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(number) && number > 0 && number < 10_000_000 ? number : null;
}

export async function loadPullsAction(projectId: string, repositoryId: string | null): Promise<{ items: PullListItem[]; errors: { repository: string; error: string }[] } | Failed> {
  await requireFeature('delivery.pulls', projectId, repositoryId ? { repository: repositoryId } : undefined);
  return guarded(() => openPulls(projectId, repositoryId || null));
}

export async function pullDetailAction(projectId: string, repositoryId: string, number: number): Promise<PullDetail | Failed> {
  await requireFeature('delivery.pulls', projectId, { repository: repositoryId });
  const parsed = pullNumber(number);
  if (parsed === null) return { error: 'delivery.pull.error.number' };
  return guarded(() => pullDetail(projectId, repositoryId, parsed));
}

export async function commentPullAction(projectId: string, input: unknown): Promise<{ ok: true } | Failed> {
  const user = await requireFeature('delivery.pulls.review', projectId, { repository: field(input, 'repositoryId') });
  const parsed = pullCommentSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await commentOnPull(projectId, parsed.data, user.name || user.email);
    await audit('delivery.pull.commented', { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, length: parsed.data.body.length }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function reviewPullAction(projectId: string, input: unknown): Promise<{ ok: true; comments: number; dropped: number } | Failed> {
  const user = await requireFeature('delivery.pulls.review', projectId, { repository: field(input, 'repositoryId') });
  const parsed = pullReviewSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await reviewPull(projectId, parsed.data, user.name || user.email);
    await audit(
      'delivery.pull.reviewed',
      { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, event: parsed.data.event, comments: done.comments, dropped: done.dropped, drafted: parsed.data.drafted, sha: parsed.data.sha },
      { projectId, userId: user.id },
    );
    return { ok: true as const, comments: done.comments, dropped: done.dropped };
  });
}

export async function mergePullAction(projectId: string, input: unknown): Promise<{ ok: true; sha: string | null } | Failed> {
  const user = await requireFeature('delivery.pulls.merge', projectId, { repository: field(input, 'repositoryId') });
  const parsed = pullMergeSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await mergePull(projectId, parsed.data);
    await audit('delivery.pull.merged', { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, method: parsed.data.method, head: parsed.data.sha, sha: done.sha }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, sha: done.sha };
  });
}

export async function analyzePullAction(projectId: string, repositoryId: string, number: number, pick?: unknown): Promise<Deferred<{ ok: true; analysisId: string } | Failed>> {
  const user = await requireFeature('delivery.pulls.claude', projectId, { repository: repositoryId });
  const parsed = pullNumber(number);
  if (parsed === null) return { error: 'delivery.pull.error.number' };
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await analyzePull({ projectId, userId: user.id, repositoryId, number: parsed, language, pick: chosen.success ? chosen.data : null });
    if ('error' in result) return { error: result.error };
    return { ok: true as const, analysisId: result.analysisId };
  });
}

