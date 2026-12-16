import type { FlowOutcome } from '@prisma/client';
import { prisma } from '@/services/db/client';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';

export interface FlowRunView {
  id: string;
  flowId: string;
  flowName: string;
  outcome: FlowOutcome;
  reasonKey: string;
  params: Record<string, string | number>;
  error: string | null;
  cause: string;
  at: number;
}

export async function flowRunsPage(projectId: string, options: { flowId?: string | null; cursor?: string | null; size?: number } = {}): Promise<Page<FlowRunView>> {
  const take = pageSize(options.size);
  const after = decodeCursor(options.cursor, ['number', 'string']);
  const at = after ? new Date(after[0] as number) : null;
  const rows = await prisma.flowRun.findMany({
    where: {
      projectId,
      ...(options.flowId ? { flowId: options.flowId } : {}),
      ...(after && at ? { OR: [{ at: { lt: at } }, { at, id: { lt: after[1] as string } }] } : {}),
    },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: take + 1,
    include: { flow: { select: { name: true } } },
  });
  return pageOf(
    rows,
    take,
    (row) => [row.at.getTime(), row.id],
    (row) => {
      const detail = (row.detail ?? {}) as { params?: Record<string, string | number>; error?: string; cause?: string };
      return {
        id: row.id,
        flowId: row.flowId,
        flowName: row.flow.name,
        outcome: row.outcome,
        reasonKey: row.reasonKey,
        params: { flow: row.flow.name, ...(detail.params ?? {}) },
        error: detail.error ?? null,
        cause: detail.cause ?? '',
        at: row.at.getTime(),
      };
    },
  );
}
