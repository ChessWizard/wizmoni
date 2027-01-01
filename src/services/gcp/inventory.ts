import type { GceAddress, GceDisk, GceInstance } from '@/core/costs/savings';
import { gcpFetch } from './auth';

const BASE = 'https://compute.googleapis.com/compute/v1';
const MAX_PAGES = 40;

type Collection = 'disks' | 'addresses' | 'instances';

interface AggregatedPage {
  items?: Record<string, Record<string, unknown>>;
  nextPageToken?: string;
}

async function aggregated<T>(credentialId: string | null, project: string, collection: Collection): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ maxResults: '500', returnPartialSuccess: 'true' });
    if (pageToken) query.set('pageToken', pageToken);
    const body = await gcpFetch<AggregatedPage>(credentialId, `${BASE}/projects/${encodeURIComponent(project)}/aggregated/${collection}?${query.toString()}`, { quotaProject: project, timeoutMs: 30_000 });
    for (const scope of Object.values(body.items ?? {})) {
      const list = scope[collection];
      if (Array.isArray(list)) out.push(...(list as T[]));
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

export const computeInstances = (credentialId: string | null, project: string): Promise<GceInstance[]> => aggregated<GceInstance>(credentialId, project, 'instances');

export interface ComputeInventory {
  disks: GceDisk[];
  addresses: GceAddress[];
  instances: GceInstance[];
}

export async function computeInventory(credentialId: string | null, project: string): Promise<ComputeInventory> {
  const [disks, addresses, instances] = await Promise.all([
    aggregated<GceDisk>(credentialId, project, 'disks'),
    aggregated<GceAddress>(credentialId, project, 'addresses'),
    aggregated<GceInstance>(credentialId, project, 'instances'),
  ]);
  return { disks, addresses, instances };
}
