import { prisma } from '@/services/db/client';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';

export interface BackupRunView {
  id: string;
  policyId: string;
  policyName: string;
  trigger: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  startedAt: number;
  finishedAt: number | null;
  bytes: number | null;
  location: string | null;
  error: string | null;
  items: { name: string; bytes: number; location: string; command?: string; restoreCommand?: string }[];
  destinations: { name: string; kind: string; location: string; verified: boolean; encrypted: boolean }[];
}

type StoredDestination = { name: string; kind: string; location: string; verified: boolean; manifest?: { encrypted?: boolean } };

export async function backupRunsPage(projectId: string, options: { policyId?: string | null; policyIds?: readonly string[] | null; cursor?: string | null; size?: number } = {}): Promise<Page<BackupRunView>> {
  const take = pageSize(options.size);
  const after = decodeCursor(options.cursor, ['number', 'string']);
  const startedAt = after ? new Date(after[0] as number) : null;
  const rows = await prisma.backupRun.findMany({
    where: {
      projectId,
      ...(options.policyId ? { policyId: options.policyId } : options.policyIds ? { policyId: { in: [...options.policyIds] } } : {}),
      ...(after && startedAt ? { OR: [{ startedAt: { lt: startedAt } }, { startedAt, id: { lt: after[1] as string } }] } : {}),
    },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    include: { policy: { select: { name: true } } },
  });
  return pageOf(
    rows,
    take,
    (row) => [row.startedAt.getTime(), row.id],
    (run) => ({
      id: run.id,
      policyId: run.policyId,
      policyName: run.policy.name,
      trigger: run.trigger,
      status: run.status as BackupRunView['status'],
      startedAt: run.startedAt.getTime(),
      finishedAt: run.finishedAt?.getTime() ?? null,
      bytes: run.bytes === null ? null : Number(run.bytes),
      location: run.location,
      error: run.error,
      items: (run.items ?? []) as BackupRunView['items'],
      destinations: (Array.isArray(run.destinations) ? (run.destinations as StoredDestination[]) : []).map((destination) => ({
        name: destination.name,
        kind: destination.kind,
        location: destination.location,
        verified: destination.verified,
        encrypted: Boolean(destination.manifest?.encrypted),
      })),
    }),
  );
}
