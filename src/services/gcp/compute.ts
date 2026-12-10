import { gcpFetch } from './auth';

/** Compute Engine: persistent disk snapshots, for resources that keep their data on a VM disk. */
const BASE = 'https://compute.googleapis.com/compute/v1';

interface Operation {
  name: string;
  status: string;
  error?: { errors?: { message?: string }[] };
}

export interface SnapshotInfo {
  name: string;
  status: string;
  creationTimestamp: string;
  storageBytes: number | null;
  diskSizeGb: number | null;
  sourceDisk: string;
}

async function waitZoneOperation(credentialId: string | null, project: string, zone: string, operation: Operation): Promise<void> {
  const deadline = Date.now() + 15 * 60_000;
  let current = operation;
  while (current.status !== 'DONE') {
    if (Date.now() > deadline) throw new Error(`operation ${operation.name} did not finish in 15 minutes`);
    current = await gcpFetch<Operation>(
      credentialId,
      `${BASE}/projects/${project}/zones/${zone}/operations/${operation.name}/wait`,
      { method: 'POST', quotaProject: project, timeoutMs: 130_000 },
    );
  }
  const message = current.error?.errors?.map((error) => error.message).filter(Boolean).join('; ');
  if (message) throw new Error(message);
}

export async function createDiskSnapshot(
  credentialId: string | null,
  input: { project: string; zone: string; disk: string; name: string; labels: Record<string, string>; storageLocation?: string },
): Promise<SnapshotInfo> {
  const body: Record<string, unknown> = { name: input.name, labels: input.labels };
  if (input.storageLocation) body.storageLocations = [input.storageLocation];
  const operation = await gcpFetch<Operation>(
    credentialId,
    `${BASE}/projects/${input.project}/zones/${input.zone}/disks/${input.disk}/createSnapshot`,
    { method: 'POST', body, quotaProject: input.project },
  );
  await waitZoneOperation(credentialId, input.project, input.zone, operation);
  return getSnapshot(credentialId, input.project, input.name);
}

export async function getSnapshot(credentialId: string | null, project: string, name: string): Promise<SnapshotInfo> {
  const snapshot = await gcpFetch<Record<string, unknown>>(credentialId, `${BASE}/projects/${project}/global/snapshots/${name}`, {
    quotaProject: project,
  });
  return {
    name: String(snapshot.name ?? name),
    status: String(snapshot.status ?? ''),
    creationTimestamp: String(snapshot.creationTimestamp ?? ''),
    storageBytes: snapshot.storageBytes !== undefined ? Number(snapshot.storageBytes) : null,
    diskSizeGb: snapshot.diskSizeGb !== undefined ? Number(snapshot.diskSizeGb) : null,
    sourceDisk: String(snapshot.sourceDisk ?? ''),
  };
}

export async function deleteSnapshot(credentialId: string | null, project: string, name: string): Promise<void> {
  await gcpFetch(credentialId, `${BASE}/projects/${project}/global/snapshots/${name}`, {
    method: 'DELETE',
    quotaProject: project,
  });
}

/** A disk's provisioned size in GB, as the API reports it. */
export async function diskSizeGb(credentialId: string | null, project: string, zone: string, disk: string): Promise<number | null> {
  const info = await gcpFetch<{ sizeGb?: string }>(credentialId, `${BASE}/projects/${project}/zones/${zone}/disks/${disk}`, { quotaProject: project });
  return info.sizeGb ? Number(info.sizeGb) : null;
}
