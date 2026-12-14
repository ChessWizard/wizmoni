import type { ExposedInstance, GceFirewall } from '@/core/security/ports';
import { gcpFetch } from './auth';

const COMPUTE = 'https://compute.googleapis.com/compute/v1';
const IAM = 'https://iam.googleapis.com/v1';
const MAX_PAGES = 20;

interface Page<T> {
  items?: T;
  nextPageToken?: string;
}

export async function listFirewalls(credentialId: string | null, project: string): Promise<GceFirewall[]> {
  const out: GceFirewall[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ maxResults: '500' });
    if (pageToken) query.set('pageToken', pageToken);
    const body = await gcpFetch<Page<GceFirewall[]>>(credentialId, `${COMPUTE}/projects/${encodeURIComponent(project)}/global/firewalls?${query.toString()}`, { quotaProject: project, timeoutMs: 30_000 });
    out.push(...(body.items ?? []));
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

export async function listInstances(credentialId: string | null, project: string): Promise<ExposedInstance[]> {
  const out: ExposedInstance[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ maxResults: '500', returnPartialSuccess: 'true' });
    if (pageToken) query.set('pageToken', pageToken);
    const body = await gcpFetch<Page<Record<string, { instances?: ExposedInstance[] }>>>(credentialId, `${COMPUTE}/projects/${encodeURIComponent(project)}/aggregated/instances?${query.toString()}`, { quotaProject: project, timeoutMs: 30_000 });
    for (const scope of Object.values(body.items ?? {})) out.push(...(scope.instances ?? []));
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

export interface ServiceAccountKeyInfo {
  validAfterTime?: string;
  validBeforeTime?: string;
  keyType?: string;
  keyOrigin?: string;
  disabled?: boolean;
}

export async function serviceAccountKey(credentialId: string | null, email: string, keyId: string, project: string | null): Promise<ServiceAccountKeyInfo> {
  const url = `${IAM}/projects/-/serviceAccounts/${encodeURIComponent(email)}/keys/${encodeURIComponent(keyId)}`;
  return gcpFetch<ServiceAccountKeyInfo>(credentialId, url, { quotaProject: project ?? undefined, timeoutMs: 20_000 });
}
