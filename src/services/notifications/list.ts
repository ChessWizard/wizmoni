import type { Notification, NotificationDelivery } from '@prisma/client';
import { prisma } from '@/services/db/client';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';
import type { NotificationActions } from './notify';

export interface NotificationItem {
  id: string;
  kind: string;
  severity: 'INFO' | 'WARN' | 'CRIT';
  titleKey: string;
  bodyKey: string | null;
  params: Record<string, string | number>;
  link: string | null;
  findingId: string | null;
  analysisId: string | null;
  actions: NotificationActions | null;
  read: boolean;
  at: number;
  deliveries: { channel: string; ok: boolean; error: string | null }[];
}

type Row = Notification & { deliveries: (NotificationDelivery & { channel: { name: string } })[] };

function itemOf(row: Row): NotificationItem {
  return {
    id: row.id,
    kind: row.kind,
    severity: row.severity,
    titleKey: row.titleKey,
    bodyKey: row.bodyKey,
    params: row.params as Record<string, string | number>,
    link: row.link,
    findingId: row.findingId,
    analysisId: row.analysisId,
    actions: (row.actions ?? null) as NotificationActions | null,
    read: row.readAt !== null,
    at: row.createdAt.getTime(),
    deliveries: row.deliveries.map((delivery) => ({ channel: delivery.channel.name, ok: delivery.ok, error: delivery.error })),
  };
}

/** The inbox, newest first, one page at a time. */
export async function notificationsPage(projectId: string, cursor: string | null, size?: number): Promise<Page<NotificationItem>> {
  const take = pageSize(size);
  const after = decodeCursor(cursor, ['number', 'string']);
  const at = after ? new Date(after[0] as number) : null;
  const rows = await prisma.notification.findMany({
    where: {
      projectId,
      ...(at && after ? { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after[1] as string } }] } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    include: { deliveries: { include: { channel: { select: { name: true } } } } },
  });
  return pageOf(rows, take, (row) => [row.createdAt.getTime(), row.id], itemOf);
}
