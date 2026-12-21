import { apiAccess } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { incidentNames, withIncidentName } from '@/services/notifications/incident-names';
import { getLocale } from '@/services/panel/locale';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('notifications', 'view', id))) return new Response('unauthorized', { status: 401 });
  const [unread, latest] = await Promise.all([
    prisma.notification.count({ where: { projectId: id, readAt: null } }),
    prisma.notification.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);
  const names = await incidentNames(
    latest.map((item) => item.incidentId),
    await getLocale(),
  );
  return Response.json({
    unread,
    latest: latest.map((item) => ({
      id: item.id,
      kind: item.kind,
      severity: item.severity,
      titleKey: item.titleKey,
      bodyKey: item.bodyKey,
      params: withIncidentName(item.params as Record<string, string | number>, item.incidentId, names),
      link: item.link,
      read: item.readAt !== null,
      at: item.createdAt.getTime(),
    })),
  });
}
