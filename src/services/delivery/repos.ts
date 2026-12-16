import { Prisma } from '@prisma/client';
import type { Credential } from '@prisma/client';
import { tokenExpiry } from '@/core/delivery/github';
import type { CodeHost, ConnectionInput, LinkInput, PipelineState } from '@/core/delivery/model';
import { CREDENTIAL_HOSTS, HOST_TRAITS, codeHostOf, hostLabel, pipelineState, splitFullName, tokenKind } from '@/core/delivery/model';
import type { ArgoConnectionInput } from '@/core/delivery/providers/argocd';
import { appSource, argoAppUrl } from '@/core/delivery/providers/argocd';
import type { CloudBuildConnectionInput } from '@/core/delivery/providers/cloudbuild';
import { buildsConsoleUrl, splitBuildScope } from '@/core/delivery/providers/cloudbuild';
import type { GitLabConnectionInput } from '@/core/delivery/providers/gitlab';
import { ciConfigPath, splitProjectPath } from '@/core/delivery/providers/gitlab';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { GCP_CREDENTIAL_KINDS } from '@/services/gcp/auth';
import { DeliveryError } from './errors';
import { GitHubError, gitHub, gitHubFailure } from './github';
import { ARGOCD_KIND, argoApp, argoApps, argoMetaOf, argoTransportOf, splitAppName, verifyArgo } from './providers/argocd';
import { CLOUDBUILD_KIND, cloudBuildMetaOf, probeCloudBuild } from './providers/cloudbuild';
import type { GitHubMeta } from './providers/github';
import { clientOf, metaOf } from './providers/github';
import { GITLAB_KIND, gitlabHost, gitlabMetaOf, gitlabProject, gitlabProjects, verifyGitLab } from './providers/gitlab';
import { providerOf } from './providers/index';
import type { RepositoryOptions } from './providers/types';

export { DeliveryError } from './errors';
export { clientOf, metaOf } from './providers/github';

const KIND = HOST_TRAITS.github.credentialKind;
const DELIVERY_KINDS = Object.keys(CREDENTIAL_HOSTS);

function unique(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export interface ConnectionView {
  id: string;
  name: string;
  provider: CodeHost;
  host: string;
  login: string | null;
  apiUrl: string | null;
  scopes: string | null;
  tokenKind: string;
  expiresAt: string | null;
  repositories: number;
  createdAt: number;
}

function connectionFacts(row: Credential): Pick<ConnectionView, 'provider' | 'host' | 'login' | 'apiUrl' | 'scopes' | 'tokenKind' | 'expiresAt'> {
  const provider = CREDENTIAL_HOSTS[row.kind] ?? 'github';
  if (provider === 'gitlab') {
    const meta = gitlabMetaOf(row);
    return { provider, host: gitlabHost(meta), login: meta.login ?? null, apiUrl: meta.baseUrl ?? null, scopes: meta.scopes ?? null, tokenKind: 'gitlab', expiresAt: meta.expiresAt ?? null };
  }
  if (provider === 'cloudbuild') {
    const meta = cloudBuildMetaOf(row);
    return { provider, host: meta.project ?? 'Cloud Build', login: meta.gcpName ?? null, apiUrl: null, scopes: null, tokenKind: 'gcp', expiresAt: null };
  }
  if (provider === 'argocd') {
    const meta = argoMetaOf(row);
    return { provider, host: hostLabel(meta.serverUrl ?? null), login: meta.username ?? null, apiUrl: meta.serverUrl ?? null, scopes: null, tokenKind: 'argocd', expiresAt: meta.expiresAt ?? null };
  }
  const meta = metaOf(row);
  return { provider, host: hostLabel(meta.apiUrl ?? null), login: meta.login ?? null, apiUrl: meta.apiUrl ?? null, scopes: meta.scopes ?? null, tokenKind: meta.tokenKind ?? 'unknown', expiresAt: meta.expiresAt ?? null };
}

export async function listConnections(projectId: string): Promise<ConnectionView[]> {
  const rows = await prisma.credential.findMany({ where: { projectId, kind: { in: DELIVERY_KINDS } }, include: { _count: { select: { repositories: true } } }, orderBy: { name: 'asc' } });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    ...connectionFacts(row),
    repositories: row._count.repositories,
    createdAt: row.createdAt.getTime(),
  }));
}

export interface GcpCredentialChoice {
  id: string;
  name: string;
  project: string | null;
}

export async function gcpCredentialChoices(projectId: string): Promise<GcpCredentialChoice[]> {
  const rows = await prisma.credential.findMany({ where: { projectId, kind: { in: [...GCP_CREDENTIAL_KINDS] } }, select: { id: true, name: true, meta: true }, orderBy: { name: 'asc' } });
  return rows.map((row) => ({ id: row.id, name: row.name, project: ((row.meta ?? {}) as { project?: string | null }).project ?? null }));
}

async function nameFree(projectId: string, name: string): Promise<void> {
  if (await prisma.credential.findFirst({ where: { projectId, name }, select: { id: true } })) throw new DeliveryError('delivery.error.nameTaken');
}

async function createConnection(projectId: string, data: { name: string; kind: string; secret: string | null; meta: Prisma.InputJsonObject }): Promise<string> {
  try {
    const row = await prisma.credential.create({ data: { projectId, ...data } });
    return row.id;
  } catch (error) {
    if (unique(error)) throw new DeliveryError('delivery.error.nameTaken');
    throw error;
  }
}

export async function connectGitLab(projectId: string, input: GitLabConnectionInput): Promise<{ id: string; login: string | null }> {
  await nameFree(projectId, input.name);
  const meta = await verifyGitLab(input.token, input.baseUrl);
  const id = await createConnection(projectId, { name: input.name, kind: GITLAB_KIND, secret: encryptSecret(input.token), meta: { ...meta } });
  return { id, login: meta.login ?? null };
}

export async function connectCloudBuild(projectId: string, input: CloudBuildConnectionInput): Promise<{ id: string; login: string | null }> {
  await nameFree(projectId, input.name);
  const gcp = await prisma.credential.findFirst({ where: { id: input.credentialId, projectId, kind: { in: [...GCP_CREDENTIAL_KINDS] } } });
  if (!gcp) throw new DeliveryError('delivery.provider.cloudbuild.error.credential');
  const project = input.project || ((gcp.meta ?? {}) as { project?: string | null }).project || '';
  if (!project) throw new DeliveryError('delivery.provider.cloudbuild.error.project');
  await probeCloudBuild(gcp.id, project, 'global');
  const id = await createConnection(projectId, { name: input.name, kind: CLOUDBUILD_KIND, secret: null, meta: { label: `${gcp.name} · ${project}`, gcpCredentialId: gcp.id, gcpName: gcp.name, project } });
  return { id, login: gcp.name };
}

export async function connectArgo(projectId: string, input: ArgoConnectionInput): Promise<{ id: string; login: string | null }> {
  await nameFree(projectId, input.name);
  const meta = await verifyArgo(input.serverUrl, input.token, input.ca || null, input.insecure);
  const id = await createConnection(projectId, { name: input.name, kind: ARGOCD_KIND, secret: encryptSecret(input.token), meta: { ...meta } });
  return { id, login: meta.username ?? null };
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
  if (credential?.kind === GITLAB_KIND) {
    const meta = await verifyGitLab(token, gitlabMetaOf(credential).baseUrl ?? '');
    await prisma.credential.update({ where: { id: credentialId }, data: { secret: encryptSecret(token), meta: { ...meta }, secretChangedAt: new Date() } });
    return { login: meta.login ?? null };
  }
  if (credential?.kind === ARGOCD_KIND) {
    const current = argoMetaOf(credential);
    if (!current.serverUrl) throw new DeliveryError('delivery.error.connection');
    const meta = await verifyArgo(current.serverUrl, token, current.ca ?? null, Boolean(current.insecure));
    await prisma.credential.update({ where: { id: credentialId }, data: { secret: encryptSecret(token), meta: { ...meta }, secretChangedAt: new Date() } });
    return { login: meta.username ?? null };
  }
  if (!credential || credential.kind !== KIND) throw new DeliveryError('delivery.error.connection');
  const meta = await verify(token, metaOf(credential).apiUrl ?? null);
  await prisma.credential.update({ where: { id: credentialId }, data: { secret: encryptSecret(token), meta: { ...meta }, secretChangedAt: new Date() } });
  return { login: meta.login ?? null };
}

async function testOther(credential: Credential): Promise<{ login: string; scopes: string | null; expiresAt: string | null }> {
  if (credential.kind === GITLAB_KIND) {
    const meta = await verifyGitLab(decryptToken(credential), gitlabMetaOf(credential).baseUrl ?? '');
    await prisma.credential.update({ where: { id: credential.id }, data: { meta: { ...gitlabMetaOf(credential), ...meta } } });
    return { login: meta.login ?? '', scopes: meta.scopes ?? null, expiresAt: meta.expiresAt ?? null };
  }
  if (credential.kind === ARGOCD_KIND) {
    const current = argoMetaOf(credential);
    if (!current.serverUrl) throw new DeliveryError('delivery.error.connection');
    const meta = await verifyArgo(current.serverUrl, decryptToken(credential), current.ca ?? null, Boolean(current.insecure));
    await prisma.credential.update({ where: { id: credential.id }, data: { meta: { ...current, ...meta } } });
    return { login: meta.username ?? '', scopes: null, expiresAt: meta.expiresAt ?? null };
  }
  const meta = cloudBuildMetaOf(credential);
  if (!meta.gcpCredentialId || !meta.project) throw new DeliveryError('delivery.provider.cloudbuild.error.credential');
  await probeCloudBuild(meta.gcpCredentialId, meta.project, 'global');
  return { login: meta.gcpName ?? '', scopes: null, expiresAt: null };
}

function decryptToken(credential: Credential): string {
  const token = decryptSecret(credential.secret);
  if (!token) throw new DeliveryError('delivery.error.secret');
  return token;
}

export async function testConnection(credentialId: string): Promise<{ login: string; scopes: string | null; expiresAt: string | null }> {
  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (credential && credential.kind !== KIND && DELIVERY_KINDS.includes(credential.kind)) return testOther(credential);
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
  if (!credential || !DELIVERY_KINDS.includes(credential.kind)) return null;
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

async function otherChoices(credential: Credential, query: string): Promise<RepositoryChoice[]> {
  const needle = query.trim().toLowerCase();
  if (credential.kind === GITLAB_KIND) {
    const projects = await gitlabProjects(credential, query);
    return projects.slice(0, 200).map((item) => ({ fullName: item.path_with_namespace, private: item.visibility !== 'public', description: item.description ?? null, defaultBranch: item.default_branch ?? null, pushedAt: item.last_activity_at ?? null, archived: Boolean(item.archived) }));
  }
  if (credential.kind === ARGOCD_KIND) {
    const apps = await argoApps(credential);
    return apps
      .map((app) => {
        const source = appSource(app);
        const fullName = `${app.metadata.namespace ?? '-'}/${app.metadata.name}`;
        return { fullName, private: true, description: [app.spec?.project, source?.repoURL].filter(Boolean).join(' · ') || null, defaultBranch: source?.targetRevision ?? null, pushedAt: null, archived: false };
      })
      .filter((item) => !needle || item.fullName.toLowerCase().includes(needle))
      .slice(0, 200);
  }
  const project = cloudBuildMetaOf(credential).project;
  return project ? [{ fullName: `${project}/global`, private: true, description: null, defaultBranch: null, pushedAt: null, archived: false }].filter((item) => !needle || item.fullName.includes(needle)) : [];
}

export async function availableRepositories(credentialId: string, query: string): Promise<RepositoryChoice[]> {
  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!credential) throw new DeliveryError('delivery.error.connection');
  if (credential.kind !== KIND && DELIVERY_KINDS.includes(credential.kind)) return otherChoices(credential, query);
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

interface RepositoryDraft {
  owner: string;
  name: string;
  externalId: string | null;
  defaultBranch: string | null;
  url: string | null;
  private: boolean;
  description: string | null;
  meta: Prisma.InputJsonObject | null;
}

async function draftOf(credential: Credential, provider: CodeHost, fullName: string): Promise<RepositoryDraft> {
  if (provider === 'gitlab') {
    const parts = splitProjectPath(fullName);
    if (!parts) throw new DeliveryError('delivery.error.fullName');
    const found = await gitlabProject(credential, `${parts.owner}/${parts.name}`);
    const owner = found.namespace?.full_path ?? found.path_with_namespace.slice(0, found.path_with_namespace.lastIndexOf('/'));
    return {
      owner,
      name: found.path,
      externalId: String(found.id),
      defaultBranch: found.default_branch ?? null,
      url: found.web_url ?? null,
      private: found.visibility !== 'public',
      description: found.description ? found.description.slice(0, 500) : null,
      meta: { projectId: found.id, ciConfigPath: found.ci_config_path || null },
    };
  }
  if (provider === 'cloudbuild') {
    const parts = splitBuildScope(fullName);
    if (!parts) throw new DeliveryError('delivery.provider.cloudbuild.error.scope');
    const meta = cloudBuildMetaOf(credential);
    if (!meta.gcpCredentialId) throw new DeliveryError('delivery.provider.cloudbuild.error.credential');
    await probeCloudBuild(meta.gcpCredentialId, parts.owner, parts.name);
    return { owner: parts.owner, name: parts.name, externalId: null, defaultBranch: null, url: buildsConsoleUrl(parts.owner, parts.name), private: true, description: null, meta: null };
  }
  const parts = splitAppName(fullName);
  if (!parts) throw new DeliveryError('delivery.provider.argocd.error.app');
  const app = await argoApp(credential, parts.namespace === '-' ? null : parts.namespace, parts.name);
  const source = appSource(app);
  const { server } = argoTransportOf(credential);
  return {
    owner: app.metadata.namespace ?? '-',
    name: app.metadata.name,
    externalId: app.metadata.uid ?? null,
    defaultBranch: source?.targetRevision ?? null,
    url: argoAppUrl(server, app),
    private: true,
    description: [app.spec?.project, source?.repoURL].filter(Boolean).join(' · ').slice(0, 500) || null,
    meta: null,
  };
}

async function addOther(projectId: string, credential: Credential, fullName: string): Promise<{ id: string; fullName: string }> {
  const provider = CREDENTIAL_HOSTS[credential.kind];
  const draft = await draftOf(credential, provider, fullName);
  if (await prisma.codeRepository.findFirst({ where: { projectId, provider, owner: draft.owner, name: draft.name }, select: { id: true } })) throw new DeliveryError('delivery.error.repoTaken');
  try {
    const row = await prisma.codeRepository.create({ data: { projectId, credentialId: credential.id, provider, ...draft, meta: draft.meta ?? Prisma.DbNull } });
    return { id: row.id, fullName: `${row.owner}/${row.name}` };
  } catch (error) {
    if (unique(error)) throw new DeliveryError('delivery.error.repoTaken');
    throw error;
  }
}

export async function addRepository(projectId: string, credentialId: string, fullName: string): Promise<{ id: string; fullName: string }> {
  const other = await prisma.credential.findFirst({ where: { id: credentialId, projectId, kind: { in: DELIVERY_KINDS.filter((kind) => kind !== KIND) } } });
  if (other) return addOther(projectId, other, fullName);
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
  provider: CodeHost;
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

export function inputsOf(value: unknown): Record<string, string> {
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
    provider: codeHostOf(row.provider),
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
    prisma.codeRepository.findFirst({ where: { id: input.repositoryId, projectId }, select: { id: true, provider: true, meta: true } }),
    prisma.resource.findFirst({ where: { id: input.resourceId, projectId }, select: { id: true } }),
  ]);
  if (!repository) throw new DeliveryError('delivery.error.repository');
  if (!resource) throw new DeliveryError('delivery.error.resource');
  const provider = codeHostOf(repository.provider);
  const workflow = input.workflow ?? (provider === 'gitlab' ? ciConfigPath((repository.meta ?? {}) as { ciConfigPath?: string | null }) : provider === 'argocd' ? 'sync' : null);
  const data =
    provider === 'github'
      ? { workflow: input.workflow, ref: input.ref, tagPattern: input.tagPattern, environment: input.environment, paths: [...new Set(input.paths)], inputs: input.inputs }
      : { workflow, ref: provider === 'argocd' ? null : input.ref, tagPattern: provider === 'argocd' ? null : input.tagPattern, environment: provider === 'gitlab' ? input.environment : null, paths: [], inputs: input.inputs };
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

export async function repositoryOptions(repositoryId: string): Promise<RepositoryOptions> {
  const repository = await prisma.codeRepository.findUnique({ where: { id: repositoryId }, include: { credential: true } });
  if (!repository) throw new DeliveryError('delivery.error.repository');
  const provider = providerOf(repository);
  try {
    return await provider.options(repository);
  } catch (error) {
    throw provider.failure(error);
  }
}
