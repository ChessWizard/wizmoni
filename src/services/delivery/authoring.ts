import type { Prisma } from '@prisma/client';
import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { EngineFile } from '@/core/files/claude';
import type { OutputLanguage } from '@/core/claude/prompts';
import { languageOf } from '@/core/claude/scopes';
import { linkSchema, orderBranches } from '@/core/delivery/model';
import type { WorkflowDraft, WorkflowSaveInput } from '@/core/delivery/workflows';
import { WORKFLOW_DIR, WORKFLOW_DRAFT_JSON_SCHEMA, WORKFLOW_DRAFT_JSON_SHAPE, blockingIssues, draftOf, hostSummary, lintWorkflow, proposalBranch, workflowDraftSchema, workflowInstruction, workflowPathFor } from '@/core/delivery/workflows';
import { describeError } from '@/core/format/errors';
import { hostOf } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { claudeFor, claudeTarget } from '@/services/settings/project-claude';
import { GitHubError, gitHubDetail, gitHubFailure } from './github';
import { DeliveryError, clientOf, saveLink } from './repos';

type AuthoringRepository = Prisma.CodeRepositoryGetPayload<{ include: { credential: true } }>;

async function repositoryOf(projectId: string, repositoryId: string): Promise<AuthoringRepository> {
  const repository = await prisma.codeRepository.findFirst({ where: { id: repositoryId, projectId }, include: { credential: true } });
  if (!repository) throw new DeliveryError('delivery.error.repository');
  return repository;
}

function failure(error: unknown): DeliveryError {
  if (error instanceof DeliveryError) return error;
  return new DeliveryError(gitHubFailure(error), gitHubDetail(error));
}

export interface WorkflowFileItem {
  path: string;
  name: string;
  sha: string;
}

export async function workflowFiles(projectId: string, repositoryId: string): Promise<{ items: WorkflowFileItem[]; branch: string }> {
  const repository = await repositoryOf(projectId, repositoryId);
  try {
    const entries = await clientOf(repository.credential).directory(repository.owner, repository.name, WORKFLOW_DIR, repository.defaultBranch);
    return {
      branch: repository.defaultBranch ?? '',
      items: entries.filter((entry) => entry.type === 'file' && /\.ya?ml$/.test(entry.name)).map((entry) => ({ path: entry.path, name: entry.name, sha: entry.sha })),
    };
  } catch (error) {
    throw failure(error);
  }
}

export async function workflowSource(projectId: string, repositoryId: string, path: string, ref?: string | null): Promise<{ path: string; text: string; sha: string } | null> {
  const repository = await repositoryOf(projectId, repositoryId);
  try {
    const file = await clientOf(repository.credential).file(repository.owner, repository.name, path, ref ?? repository.defaultBranch);
    return file ? { path, text: file.text, sha: file.sha } : null;
  } catch (error) {
    throw failure(error);
  }
}

export async function repositoryBranches(projectId: string, repositoryId: string): Promise<string[]> {
  const repository = await repositoryOf(projectId, repositoryId);
  try {
    const branches = await clientOf(repository.credential).branches(repository.owner, repository.name);
    return orderBranches(branches.map((branch) => branch.name), repository.defaultBranch);
  } catch (error) {
    throw failure(error);
  }
}

export type DraftOutcome = { draft: WorkflowDraft; model: string; analysisId: string } | { error: string };

export async function draftWorkflow(request: {
  projectId: string;
  userId: string;
  repositoryId: string;
  request: string;
  path: string | null;
  current?: string | null;
  resourceId: string | null;
  language: OutputLanguage | null;
  pick?: { model?: string | null; effort?: string | null } | null;
  files?: readonly EngineFile[];
}): Promise<DraftOutcome> {
  let repository: AuthoringRepository;
  try {
    repository = await repositoryOf(request.projectId, request.repositoryId);
  } catch (error) {
    return { error: failure(error).key };
  }
  const run = await claudeFor(request.projectId, 'workflows', request.pick);
  const target = await claudeTarget(run, request.userId);
  if ('error' in target) return { error: target.error === 'noAgent' ? 'delivery.pull.error.noAgent' : 'delivery.pull.error.noKey' };
  const language = languageOf(run.settings, 'manual', request.language);
  const client = clientOf(repository.credential);
  const fullName = `${repository.owner}/${repository.name}`;
  const resource = request.resourceId ? await prisma.resource.findFirst({ where: { id: request.resourceId, projectId: request.projectId }, select: { id: true, name: true, kind: true, config: true } }) : null;
  let root: { name: string; type: string }[] = [];
  let existing: { path: string; name: string }[] = [];
  let current: { path: string; text: string } | null = null;
  const samples: { path: string; text: string }[] = [];
  try {
    [root, existing] = await Promise.all([
      client.directory(repository.owner, repository.name, '', repository.defaultBranch).then((entries) => entries.map((entry) => ({ name: entry.name, type: entry.type }))),
      client.directory(repository.owner, repository.name, WORKFLOW_DIR, repository.defaultBranch).then((entries) => entries.filter((entry) => /\.ya?ml$/.test(entry.name)).map((entry) => ({ path: entry.path, name: entry.name }))),
    ]);
    if (request.path && request.current?.trim()) current = { path: request.path, text: request.current };
    else if (request.path) {
      const file = await client.file(repository.owner, repository.name, request.path, repository.defaultBranch);
      if (file) current = { path: request.path, text: file.text };
    }
    for (const item of existing.filter((entry) => entry.path !== request.path).slice(0, 2)) {
      const file = await client.file(repository.owner, repository.name, item.path, repository.defaultBranch).catch(() => null);
      if (file) samples.push({ path: item.path, text: file.text.slice(0, 40_000) });
    }
  } catch (error) {
    return { error: failure(error).key };
  }
  const host = resource ? hostOf(resource.kind as ResourceKind, resource.config) : null;
  const context = [
    ['<repository>', `name: ${fullName}`, `default branch: ${repository.defaultBranch ?? 'unknown'}`, `top-level entries: ${root.map((entry) => (entry.type === 'dir' ? `${entry.name}/` : entry.name)).join(', ') || 'none'}`, '</repository>'].join('\n'),
    ['<existing_workflows>', existing.length ? existing.map((entry) => entry.path).join('\n') : 'none', ...samples.map((sample) => `<sample path="${sample.path}">\n${sample.text}\n</sample>`), '</existing_workflows>'].join('\n'),
    current ? `<current_workflow path="${current.path}">\n${current.text}\n</current_workflow>` : '',
    resource && host ? ['<deploy_target>', `server: ${resource.name} (${resource.kind})`, `host: ${hostSummary(host)}`, '</deploy_target>'].join('\n') : '<deploy_target>\nNone chosen.\n</deploy_target>',
    `<request>\n${request.request}\n</request>`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const fallbackPath = request.path ?? workflowPathFor(resource ? `deploy ${resource.name}` : 'deploy');
  const analysis = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine: run.engine,
      model: run.model,
      trigger: 'manual',
      kind: 'workflow',
      input: { effort: run.effort, language, label: `${fullName} ${fallbackPath}`.slice(0, 200), repositoryId: repository.id, path: request.path, resourceId: resource?.id ?? null, request: request.request.slice(0, 2000) },
      createdById: request.userId,
    },
  });
  try {
    const outcome = await structuredCall({
      target: target.target,
      files: request.files,
      schema: workflowDraftSchema,
      jsonSchema: WORKFLOW_DRAFT_JSON_SCHEMA,
      jsonShape: WORKFLOW_DRAFT_JSON_SHAPE,
      context,
      instruction: workflowInstruction(language, Boolean(current)),
      model: run.model,
      effort: run.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no workflow.');
    const draft = draftOf(outcome.result, current ? current.path : fallbackPath);
    const model = outcome.model ?? run.model;
    await prisma.analysis.update({
      where: { id: analysis.id },
      data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: draft.summary.slice(0, 1000) || null, text: draft.content, actions: draft as unknown as Prisma.InputJsonValue },
    });
    return { draft, model, analysisId: analysis.id };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error) };
  }
}

export type SaveOutcome = { mode: 'pull'; number: number; url: string | null; branch: string; linked: boolean } | { mode: 'direct'; sha: string; url: string | null; branch: string; linked: boolean };

async function linkWorkflow(projectId: string, repositoryId: string, resourceId: string, path: string, branch: string): Promise<boolean> {
  const workflow = path.split('/').pop() ?? path;
  const existing = await prisma.repoLink.findUnique({ where: { repositoryId_resourceId: { repositoryId, resourceId } } });
  const parsed = linkSchema.safeParse({
    repositoryId,
    resourceId,
    workflow,
    ref: existing?.ref ?? branch,
    tagPattern: existing?.tagPattern ?? null,
    environment: existing?.environment ?? null,
    paths: existing?.paths ?? [],
    inputs: existing?.inputs ?? undefined,
  });
  if (!parsed.success) return false;
  await saveLink(projectId, parsed.data, existing?.id);
  return true;
}

export async function saveWorkflow(projectId: string, input: WorkflowSaveInput, now = Date.now()): Promise<SaveOutcome> {
  if (blockingIssues(lintWorkflow(input.content)).length) throw new DeliveryError('delivery.workflow.error.lint');
  const repository = await repositoryOf(projectId, input.repositoryId);
  const client = clientOf(repository.credential);
  const { owner, name } = repository;
  try {
    const current = await client.file(owner, name, input.path, input.branch);
    if (input.baseSha !== undefined && (current?.sha ?? null) !== input.baseSha) throw new DeliveryError('delivery.workflow.error.changed');
    if (current && current.text === input.content) throw new DeliveryError('delivery.workflow.error.unchanged');
    if (input.mode === 'direct') {
      const saved = await client.putFile(owner, name, input.path, { message: input.message, text: input.content, sha: current?.sha ?? null, branch: input.branch });
      const linked = input.linkResourceId ? await linkWorkflow(projectId, repository.id, input.linkResourceId, input.path, input.branch) : false;
      return { mode: 'direct', sha: saved.commit.sha, url: saved.commit.html_url ?? null, branch: input.branch, linked };
    }
    const head = await client.branchHead(owner, name, input.branch);
    const branch = proposalBranch(input.path, now);
    await client.createBranch(owner, name, branch, head);
    await client.putFile(owner, name, input.path, { message: input.message, text: input.content, sha: current?.sha ?? null, branch });
    const pull = await client.openPull(owner, name, { title: input.title || input.message, head: branch, base: input.branch, body: input.body });
    const linked = input.linkResourceId ? await linkWorkflow(projectId, repository.id, input.linkResourceId, input.path, input.branch) : false;
    return { mode: 'pull', number: pull.number, url: pull.html_url ?? null, branch, linked };
  } catch (error) {
    if (error instanceof GitHubError && (error.status === 403 || error.status === 404) && /workflow/i.test(error.message)) throw new DeliveryError('delivery.workflow.error.scope', error.message.slice(0, 300));
    throw failure(error);
  }
}
