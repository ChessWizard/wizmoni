import { Prisma } from '@prisma/client';
import type { Credential } from '@prisma/client';
import { tokenExpiry } from '@/core/delivery/github';
import type { ConnectionInput, LinkInput, PipelineState } from '@/core/delivery/model';
import { HOST_TRAITS, hostLabel, pipelineState, splitFullName, tokenKind } from '@/core/delivery/model';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import type { GitHubClient } from './github';
import { GitHubError, gitHub, gitHubFailure } from './github';

export class DeliveryError extends Error {
  constructor(
    readonly key: string,
    readonly detail: string | null = null,
  ) {
    super(key);
    this.name = 'DeliveryError';
  }
}

const KIND = HOST_TRAITS.github.credentialKind;

interface GitHubMeta {
  label?: string;
  login?: string | null;
  apiUrl?: string | null;
  scopes?: string | null;
  tokenKind?: string;
  expiresAt?: string | null;
}

export function metaOf(credential: Pick<Credential, 'meta'>): GitHubMeta {
  return (credential.meta ?? {}) as GitHubMeta;
}

function unique(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export function clientOf(credential: Pick<Credential, 'kind' | 'secret' | 'meta'>): GitHubClient {
  if (credential.kind !== KIND) throw new DeliveryError('delivery.error.connection');
  const token = decryptSecret(credential.secret);
  if (!token) throw new DeliveryError('delivery.error.secret');
  return gitHub(token, metaOf(credential).apiUrl ?? null);
}

export interface ConnectionView {
  id: string;
  name: string;
  host: string;
  login: string | null;
  apiUrl: string | null;
  scopes: string | null;
  tokenKind: string;
  expiresAt: string | null;
  repositories: number;
  createdAt: number;
}

export async function listConnections(projectId: string): Promise<ConnectionView[]> {
  const rows = await prisma.credential.findMany({ where: { projectId, kind: KIND }, include: { _count: { select: { repositories: true } } }, orderBy: { name: 'asc' } });
  return rows.map((row) => {
    const meta = metaOf(row);
    return {
      id: row.id,
      name: row.name,
      host: hostLabel(meta.apiUrl ?? null),
      login: meta.login ?? null,
      apiUrl: meta.apiUrl ?? null,
      scopes: meta.scopes ?? null,
      tokenKind: meta.tokenKind ?? 'unknown',
      expiresAt: meta.expiresAt ?? null,
      repositories: row._count.repositories,
      createdAt: row.createdAt.getTime(),
    };
  });
}

async function verify(token: string, apiUrl: string | null): Promise<GitHubMeta> {
  try {
    const viewer = await gitHub(token, apiUrl).viewer();
    return { label: `${viewer.user.login} · ${hostLabel(apiUrl)}`, login: viewer.user.login, apiUrl, scopes: viewer.scopes, tokenKind: tokenKind(token), expiresAt: tokenExpiry(viewer.expires) };
  } catch (error) {
    throw new DeliveryError(gitHubFailure(error));
  }
}

export async function connectGitHub(projectId: string, input: ConnectionInput): Promise<{ id: string; login: string | null }> {
  if (await prisma.credential.findFirst({ where: { projectId, name: input.name }, select: { id: true } })) throw new DeliveryError('delivery.error.nameTaken');
  const meta = await verify(input.token, input.apiUrl);
  try {
    const row = await prisma.credential.create({ data: { projectId, name: input.name, kind: KIND, secret: encryptSecret(input.token), meta: { ...meta } } });
    return { id: row.id, login: meta.login ?? null };
  } catch (error) {
    if (unique(error)) throw new DeliveryError('delivery.error.nameTaken');
    throw error;
  }
}

export async function replaceToken(credentialId: string, token: string): Promise<{ login: string | null }> {
  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!credential || credential.kind !== KIND) throw new DeliveryError('delivery.error.connection');
  const meta = await verify(token, metaOf(credential).apiUrl ?? null);
  await prisma.credential.update({ where: { id: credentialId }, data: { secret: encryptSecret(token), meta: { ...meta }, secretChangedAt: new Date() } });
  return { login: meta.login ?? null };
}

export async function testConnection(credentialId: string): Promise<{ login: string; scopes: string | null; expiresAt: string | null }> {
  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!credential || credential.kind !== KIND) throw new DeliveryError('delivery.error.connection');
  try {
    const viewer = await clientOf(credential).viewer();
    const expiresAt = tokenExpiry(viewer.expires);
    await prisma.credential.update({ where: { id: credentialId }, data: { meta: { ...metaOf(credential), login: viewer.user.login, scopes: viewer.scopes, expiresAt } } });
    return { login: viewer.user.login, scopes: viewer.scopes, expiresAt };
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(gitHubFailure(error));
  }
}

export async function removeConnection(credentialId: string): Promise<{ name: string } | null> {
  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!credential || credential.kind !== KIND) return null;
  await prisma.credential.delete({ where: { id: credentialId } });
  return { name: credential.name };
}

export interface RepositoryChoice {
  fullName: string;
  private: boolean;
  description: string | null;
  defaultBranch: string | null;
  pushedAt: string | null;
  archived: boolean;
}

export async function availableRepositories(credentialId: string, query: string): Promise<RepositoryChoice[]> {
  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!credential) throw new DeliveryError('delivery.error.connection');
  try {
    const client = clientOf(credential);
    const pages = await Promise.all([1, 2, 3].map((page) => client.repositories(page).catch((error: unknown) => (page === 1 ? Promise.reject(error) : []))));
    const needle = query.trim().toLowerCase();
    return pages
      .flat()
      .filter((repo) => !needle || repo.full_name.toLowerCase().includes(needle))
      .slice(0, 200)
      .map((repo) => ({ fullName: repo.full_name, private: repo.private, description: repo.description ?? null, defaultBranch: repo.default_branch ?? null, pushedAt: repo.pushed_at ?? null, archived: Boolean(repo.archived) }));
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(gitHubFailure(error));
  }
}

export async function addRepository(projectId: string, credentialId: string, fullName: string): Promise<{ id: string; fullName: string }> {
  const parts = splitFullName(fullName);
  if (!parts) throw new DeliveryError('delivery.error.fullName');
  const credential = await prisma.credential.findFirst({ where: { id: credentialId, projectId, kind: KIND } });
  if (!credential) throw new DeliveryError('delivery.error.connection');
  let found;
  try {
    found = await clientOf(credential).repository(parts.owner, parts.name);
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(error instanceof GitHubError && error.status === 404 ? 'delivery.error.repoNotFound' : gitHubFailure(error));
  }
  if (await prisma.codeRepository.findFirst({ where: { projectId, provider: 'github', owner: found.owner.login, name: found.name }, select: { id: true } })) throw new DeliveryError('delivery.error.repoTaken');
  try {
    const row = await prisma.codeRepository.create({
      data: {
        projectId,
        credentialId,
        provider: 'github',
        owner: found.owner.login,
        name: found.name,
        externalId: String(found.id),
        defaultBranch: found.default_branch ?? null,
        url: found.html_url ?? null,
        private: found.private,
        description: found.description ? found.description.slice(0, 500) : null,
      },
    });
    return { id: row.id, fullName: `${row.owner}/${row.name}` };
  } catch (error) {
    if (unique(error)) throw new DeliveryError('delivery.error.repoTaken');
    throw error;
  }
}

export async function removeRepository(id: string): Promise<{ fullName: string } | null> {
  const row = await prisma.codeRepository.findUnique({ where: { id } });
  if (!row) return null;
  await prisma.codeRepository.delete({ where: { id } });
  return { fullName: `${row.owner}/${row.name}` };
}

export interface LinkView {
  id: string;
  resourceId: string;
  resourceName: string;
  resourceKind: string;
  workflow: string | null;
  ref: string | null;
  tagPattern: string | null;
  environment: string | null;
  paths: string[];
  inputs: Record<string, string>;
}

export interface RepositoryView {
  id: string;
  fullName: string;
  url: string | null;
  private: boolean;
  description: string | null;
  defaultBranch: string | null;
  connection: { id: string; name: string };
  syncedAt: number | null;
  syncError: string | null;
  links: LinkView[];
  lastRun: { state: PipelineState; status: string; conclusion: string | null; workflow: string; at: number | null } | null;
}

function inputsOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, item]) => typeof item === 'string')) as Record<string, string>;
}

export async function listRepositories(projectId: string): Promise<RepositoryView[]> {
  const rows = await prisma.codeRepository.findMany({
    where: { projectId },
    include: {
      credential: { select: { id: true, name: true } },
      links: { include: { resource: { select: { name: true, kind: true } } }, orderBy: { createdAt: 'asc' } },
      runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true, conclusion: true, workflow: true, startedAt: true } },
    },
    orderBy: [{ owner: 'asc' }, { name: 'asc' }],
  });
  return rows.map((row) => ({
    id: row.id,
    fullName: `${row.owner}/${row.name}`,
    url: row.url,
    private: row.private,
    description: row.description,
    defaultBranch: row.defaultBranch,
    connection: { id: row.credential.id, name: row.credential.name },
    syncedAt: row.syncedAt && row.syncedAt.getTime() > 0 ? row.syncedAt.getTime() : null,
    syncError: row.syncError,
    links: row.links.map((link) => ({
      id: link.id,
      resourceId: link.resourceId,
      resourceName: link.resource.name,
      resourceKind: link.resource.kind,
      workflow: link.workflow,
      ref: link.ref,
      tagPattern: link.tagPattern,
      environment: link.environment,
      paths: link.paths,
      inputs: inputsOf(link.inputs),
    })),
    lastRun: row.runs[0] ? { state: pipelineState(row.runs[0].status, row.runs[0].conclusion), status: row.runs[0].status, conclusion: row.runs[0].conclusion, workflow: row.runs[0].workflow, at: row.runs[0].startedAt?.getTime() ?? null } : null,
  }));
}

export async function saveLink(projectId: string, input: LinkInput, id?: string): Promise<{ id: string }> {
  const [repository, resource] = await Promise.all([
    prisma.codeRepository.findFirst({ where: { id: input.repositoryId, projectId }, select: { id: true } }),
    prisma.resource.findFirst({ where: { id: input.resourceId, projectId }, select: { id: true } }),
  ]);
  if (!repository) throw new DeliveryError('delivery.error.repository');
  if (!resource) throw new DeliveryError('delivery.error.resource');
  const data = { workflow: input.workflow, ref: input.ref, tagPattern: input.tagPattern, environment: input.environment, paths: [...new Set(input.paths)], inputs: input.inputs };
  if (await prisma.repoLink.findFirst({ where: { repositoryId: input.repositoryId, resourceId: input.resourceId, ...(id ? { id: { not: id } } : {}) }, select: { id: true } })) throw new DeliveryError('delivery.error.linkTaken');
  try {
    if (id) {
      const current = await prisma.repoLink.findFirst({ where: { id, projectId }, select: { id: true } });
      if (!current) throw new DeliveryError('delivery.error.link');
      await prisma.repoLink.update({ where: { id }, data: { ...data, repositoryId: input.repositoryId, resourceId: input.resourceId } });
      return { id };
    }
    const row = await prisma.repoLink.create({ data: { ...data, projectId, repositoryId: input.repositoryId, resourceId: input.resourceId } });
    return { id: row.id };
  } catch (error) {
    if (unique(error)) throw new DeliveryError('delivery.error.linkTaken');
    throw error;
  }
}

export async function deleteLink(id: string): Promise<boolean> {
  const removed = await prisma.repoLink.deleteMany({ where: { id } });
  return removed.count > 0;
}

export async function repositoryOptions(repositoryId: string): Promise<{ workflows: { name: string; path: string; active: boolean }[]; branches: string[]; tags: string[]; defaultBranch: string | null }> {
  const repository = await prisma.codeRepository.findUnique({ where: { id: repositoryId }, include: { credential: true } });
  if (!repository) throw new DeliveryError('delivery.error.repository');
  try {
    const client = clientOf(repository.credential);
    const [workflows, branches, tags] = await Promise.all([client.workflows(repository.owner, repository.name), client.branches(repository.owner, repository.name), client.tags(repository.owner, repository.name)]);
    return {
      workflows: workflows.map((workflow) => ({ name: workflow.name, path: workflow.path, active: workflow.state === 'active' })),
      branches: branches.map((branch) => branch.name),
      tags: tags.map((tag) => tag.name),
      defaultBranch: repository.defaultBranch,
    };
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(gitHubFailure(error));
  }
}
