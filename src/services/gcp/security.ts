import { inPool } from '@/core/async/pool';
import type { BucketFacts, PolicyBinding } from '@/core/security/cloud';
import { bindingsOf } from '@/core/security/cloud';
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

const STORAGE = 'https://storage.googleapis.com/storage/v1';
const SQL_ADMIN = 'https://sqladmin.googleapis.com/v1';
const RESOURCE_MANAGER = 'https://cloudresourcemanager.googleapis.com/v1';

export interface GcsBucket {
  name: string;
  iamConfiguration?: { publicAccessPrevention?: string; uniformBucketLevelAccess?: { enabled?: boolean } };
  acl?: { entity?: string; role?: string }[];
  defaultObjectAcl?: { entity?: string; role?: string }[];
}

export async function listBuckets(credentialId: string | null, project: string): Promise<GcsBucket[]> {
  const out: GcsBucket[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ project, projection: 'full', maxResults: '500' });
    if (pageToken) query.set('pageToken', pageToken);
    const body = await gcpFetch<Page<GcsBucket[]>>(credentialId, `${STORAGE}/b?${query.toString()}`, { quotaProject: project, timeoutMs: 30_000 });
    out.push(...(body.items ?? []));
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

export async function bucketPolicy(credentialId: string | null, project: string, bucket: string): Promise<unknown> {
  return gcpFetch<unknown>(credentialId, `${STORAGE}/b/${encodeURIComponent(bucket)}/iam?optionsRequestedPolicyVersion=3`, { quotaProject: project, timeoutMs: 20_000 });
}

export async function listSqlInstances(credentialId: string | null, project: string): Promise<unknown[]> {
  const out: unknown[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ maxResults: '500' });
    if (pageToken) query.set('pageToken', pageToken);
    const body = await gcpFetch<Page<unknown[]>>(credentialId, `${SQL_ADMIN}/projects/${encodeURIComponent(project)}/instances?${query.toString()}`, { quotaProject: project, timeoutMs: 30_000 });
    out.push(...(body.items ?? []));
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

export async function projectPolicy(credentialId: string | null, project: string): Promise<unknown> {
  return gcpFetch<unknown>(credentialId, `${RESOURCE_MANAGER}/projects/${encodeURIComponent(project)}:getIamPolicy`, { method: 'POST', body: { options: { requestedPolicyVersion: 3 } }, quotaProject: project, timeoutMs: 20_000 });
}

const ACL_ROLES: Record<string, string> = { READER: 'roles/storage.legacyBucketReader', WRITER: 'roles/storage.legacyBucketWriter', OWNER: 'roles/storage.legacyBucketOwner' };

function aclBindings(bucket: GcsBucket): PolicyBinding[] {
  if (bucket.iamConfiguration?.uniformBucketLevelAccess?.enabled) return [];
  return [
    ...(bucket.acl ?? []).map((item) => ({ role: ACL_ROLES[item.role ?? ''] ?? '', members: [item.entity ?? ''] })),
    ...(bucket.defaultObjectAcl ?? []).map((item) => ({ role: item.role === 'OWNER' ? 'roles/storage.legacyObjectOwner' : 'roles/storage.legacyObjectReader', members: [item.entity ?? ''] })),
  ];
}

export const BUCKETS_MOST = 500;

/** Who reaches every bucket, through its policy and through its older access lists. */
export async function bucketAccess(credentialId: string | null, account: string): Promise<BucketFacts[]> {
  const buckets = (await listBuckets(credentialId, account)).slice(0, BUCKETS_MOST);
  return inPool(buckets, 6, async (bucket) => {
    const prevention = bucket.iamConfiguration?.publicAccessPrevention === 'enforced';
    const policy = prevention ? [] : await bucketPolicy(credentialId, account, bucket.name).then(bindingsOf).catch(() => null);
    const acl = aclBindings(bucket);
    return { name: bucket.name, prevention, bindings: policy === null && !acl.length ? null : [...(policy ?? []), ...acl] };
  });
}
