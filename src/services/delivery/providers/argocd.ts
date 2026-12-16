import type { Credential } from '@prisma/client';
import { failureExcerpt } from '@/core/delivery/logs';
import { pipelineState } from '@/core/delivery/model';
import type { ArgoApp } from '@/core/delivery/providers/argocd';
import { appSource, argoAppUrl, argoFields, argoJobs, argoLog, argoRuns, argoState, argoSyncBody, argoTokenExpiry, currentOperationId, historyEntry, historyJobs, historyLog } from '@/core/delivery/providers/argocd';
import { remoteErrorKey } from '@/core/delivery/providers/common';
import { decryptSecret } from '@/services/auth/crypto';
import { DeliveryError } from '../errors';
import { RemoteError, remoteFailure, remoteJson } from './http';
import type { RemoteTransport } from './http';
import type { DeliveryProvider, FailureLogs, ProviderRepository, StartSpec } from './types';

export const ARGOCD_KIND = 'argocd';
const FIND_ATTEMPTS = 4;
const FIND_EVERY_MS = 1_000;
const START_SLACK_MS = 5_000;

export interface ArgoConnectionMeta {
  label?: string;
  serverUrl?: string | null;
  username?: string | null;
  insecure?: boolean | null;
  ca?: string | null;
  expiresAt?: string | null;
}

export function argoMetaOf(credential: Pick<Credential, 'meta'>): ArgoConnectionMeta {
  return (credential.meta ?? {}) as ArgoConnectionMeta;
}

export function argoTransport(serverUrl: string, token: string, ca: string | null, insecure: boolean): RemoteTransport {
  return { base: `${serverUrl}/api/v1`, headers: { authorization: `Bearer ${token}`, 'User-Agent': 'wizmoni' }, ca: ca || null, insecure };
}

export function argoTransportOf(credential: Pick<Credential, 'kind' | 'secret' | 'meta'>): { transport: RemoteTransport; server: string } {
  if (credential.kind !== ARGOCD_KIND) throw new DeliveryError('delivery.error.connection');
  const token = decryptSecret(credential.secret);
  if (!token) throw new DeliveryError('delivery.error.secret');
  const meta = argoMetaOf(credential);
  if (!meta.serverUrl) throw new DeliveryError('delivery.error.connection');
  return { transport: argoTransport(meta.serverUrl, token, meta.ca ?? null, Boolean(meta.insecure)), server: meta.serverUrl };
}

function hostOf(serverUrl: string): string {
  try {
    return new URL(serverUrl).host;
  } catch {
    return serverUrl;
  }
}

export async function verifyArgo(serverUrl: string, token: string, ca: string | null, insecure: boolean): Promise<ArgoConnectionMeta> {
  const transport = argoTransport(serverUrl, token, ca, insecure);
  let info: { loggedIn?: boolean; username?: string | null } | null;
  try {
    info = await remoteJson<{ loggedIn?: boolean; username?: string | null }>(transport, '/session/userinfo');
  } catch (error) {
    throw remoteFailure('argocd', error);
  }
  if (!info?.loggedIn) throw new DeliveryError(remoteErrorKey('argocd', 401));
  const username = info.username ?? null;
  return { label: `${username ?? 'token'} · ${hostOf(serverUrl)}`, serverUrl, username, insecure, ca: ca || null, expiresAt: argoTokenExpiry(token) };
}

export async function argoApps(credential: Credential): Promise<ArgoApp[]> {
  const { transport } = argoTransportOf(credential);
  try {
    return (await remoteJson<{ items?: ArgoApp[] | null }>(transport, '/applications'))?.items ?? [];
  } catch (error) {
    throw remoteFailure('argocd', error);
  }
}

function appQuery(namespace: string | null | undefined): Record<string, string | null> {
  return { appNamespace: namespace && namespace !== '-' ? namespace : null };
}

export async function argoApp(credential: Credential, namespace: string | null, name: string): Promise<ArgoApp> {
  const { transport } = argoTransportOf(credential);
  try {
    return await remoteJson<ArgoApp>(transport, `/applications/${encodeURIComponent(name)}`, { query: appQuery(namespace) });
  } catch (error) {
    if (error instanceof RemoteError && (error.status === 404 || error.status === 403)) throw new DeliveryError('delivery.error.repoNotFound');
    throw remoteFailure('argocd', error);
  }
}

export function splitAppName(value: string): { namespace: string | null; name: string } | null {
  const parts = value.trim().split('/').filter(Boolean);
  if (parts.length < 1 || parts.length > 2) return null;
  const name = parts[parts.length - 1];
  const namespace = parts.length === 2 ? parts[0] : null;
  if (!/^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/.test(name)) return null;
  if (namespace && !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(namespace)) return null;
  return { namespace, name };
}

async function appOf(repository: ProviderRepository): Promise<{ app: ArgoApp; server: string; transport: RemoteTransport }> {
  const { transport, server } = argoTransportOf(repository.credential);
  const app = await remoteJson<ArgoApp>(transport, `/applications/${encodeURIComponent(repository.name)}`, { query: appQuery(repository.owner) });
  return { app, server, transport };
}

function appPath(repository: ProviderRepository, suffix: string): string {
  return `/applications/${encodeURIComponent(repository.name)}${suffix}`;
}

function shell(repository: ProviderRepository): ArgoApp {
  return { metadata: { name: repository.name, namespace: repository.owner && repository.owner !== '-' ? repository.owner : null } };
}

async function sync(repository: ProviderRepository, revision: string | null, values: Record<string, string>): Promise<void> {
  const { transport } = argoTransportOf(repository.credential);
  await remoteJson(transport, appPath(repository, '/sync'), { method: 'POST', body: argoSyncBody(shell(repository), revision, values) });
}

export const argoProvider: DeliveryProvider = {
  kind: 'argocd',

  async listRuns(repository) {
    const { app, server } = await appOf(repository);
    const version = app.metadata.resourceVersion ?? null;
    if (version && repository.etag === version) return { changed: false, etag: version, runs: [] };
    return { changed: true, etag: version, runs: argoRuns(app, server) };
  },

  async waitingOn() {
    return [];
  },

  async detail(repository, row) {
    const { app, server } = await appOf(repository);
    const url = argoAppUrl(server, app);
    if (currentOperationId(app) === row.externalId) {
      const op = app.status?.operationState;
      const jobs = argoJobs(app, server);
      return { state: op ? argoState(op.phase) : null, jobs: jobs.length ? jobs : historyJobs(historyEntry(app, row.externalId), op ? argoState(op.phase) : pipelineState(row.status, row.conclusion), url), pending: [] };
    }
    return { state: null, jobs: historyJobs(historyEntry(app, row.externalId), pipelineState(row.status, row.conclusion), url), pending: [] };
  },

  async jobLog(repository, row, jobId) {
    const { app, server } = await appOf(repository);
    const url = argoAppUrl(server, app);
    if (currentOperationId(app) === row.externalId) {
      const found = argoLog(app, jobId);
      if (found) return { name: found.name, state: found.state, url, available: 'ready', log: found.log, truncated: false };
    }
    if (jobId !== 1) throw new DeliveryError('delivery.error.run');
    const state = pipelineState(row.status, row.conclusion);
    return { name: 'Sync', state, url, available: 'ready', log: historyLog(historyEntry(app, row.externalId), state), truncated: false };
  },

  async failureLogs(repository, row, maxJobs) {
    const { app } = await appOf(repository);
    const out: FailureLogs = { jobs: [], unavailable: [] };
    if (currentOperationId(app) !== row.externalId) {
      out.unavailable.push('Sync');
      return out;
    }
    const jobs = argoJobs(app, '');
    const failed = jobs.filter((job) => ['failure', 'cancelled'].includes(job.state));
    for (const job of (failed.length ? failed : jobs).slice(0, maxJobs)) {
      const found = argoLog(app, job.id);
      if (!found) {
        out.unavailable.push(job.name);
        continue;
      }
      out.jobs.push({ id: job.id, name: found.name, state: found.state, excerpt: failureExcerpt(found.log), steps: [{ number: 1, name: found.name, state: found.state, startedAt: job.startedAt, finishedAt: job.finishedAt }] });
    }
    return out;
  },

  async options(repository) {
    const { app, transport } = await appOf(repository);
    const source = appSource(app);
    const refs = source?.repoURL && !source.chart ? await remoteJson<{ branches?: string[] | null; tags?: string[] | null }>(transport, `/repositories/${encodeURIComponent(source.repoURL)}/refs`).catch(() => null) : null;
    return {
      workflows: [{ name: 'sync', path: 'sync', active: true }],
      branches: refs?.branches ?? [],
      tags: refs?.tags ?? [],
      defaultBranch: source?.targetRevision ?? null,
      freeRef: true,
    };
  },

  async startSpec(_repository, _workflow, wanted): Promise<StartSpec> {
    return { path: 'sync', file: 'sync', ref: wanted ?? '', spec: { state: 'ok', fields: argoFields() }, environments: null };
  },

  async start(repository, _spec, ref, inputs, options) {
    const sentAt = options.now();
    await sync(repository, ref.trim() || null, inputs);
    const { server } = argoTransportOf(repository.credential);
    for (let attempt = 0; attempt < FIND_ATTEMPTS; attempt += 1) {
      await options.wait(FIND_EVERY_MS);
      const { app } = await appOf(repository).catch(() => ({ app: null }));
      const started = app ? currentOperationId(app) : null;
      if (app && started && Date.parse(started) >= sentAt - START_SLACK_MS) return { externalId: started, url: argoAppUrl(server, app) };
    }
    return { externalId: null, url: argoAppUrl(server, shell(repository)) };
  },

  async fetchRun(repository, externalId) {
    const { app, server } = await appOf(repository);
    return argoRuns(app, server).find((record) => record.externalId === externalId) ?? null;
  },

  async review() {
    throw new DeliveryError('delivery.error.cannotApprove');
  },

  async rerun(repository, row) {
    await sync(repository, row.sha, {});
    return { reopened: false, externalId: null };
  },

  async cancel(repository) {
    const { transport } = argoTransportOf(repository.credential);
    await remoteJson(transport, appPath(repository, '/operation'), { method: 'DELETE', query: appQuery(repository.owner) });
  },

  async rollback(repository, target) {
    const { transport } = argoTransportOf(repository.credential);
    const namespace = repository.owner && repository.owner !== '-' ? repository.owner : null;
    await remoteJson(transport, appPath(repository, '/rollback'), {
      method: 'POST',
      body: { name: repository.name, id: target.row.number, prune: false, dryRun: false, ...(namespace ? { appNamespace: namespace } : {}) },
    });
    return { reopened: false, externalId: null };
  },

  failure(error) {
    return remoteFailure('argocd', error);
  },
};
