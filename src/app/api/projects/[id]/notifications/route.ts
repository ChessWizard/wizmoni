import { apiUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiUser('view', id))) return new Response('unauthorized', { status: 401 });
  const [unread, latest] = await Promise.all([
    prisma.notification.count({ where: { projectId: id, readAt: null } }),
    prisma.notification.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);
  return Response.json({
    unread,
    latest: latest.map((item) => ({
      id: item.id,
      kind: item.kind,
      severity: item.severity,
      titleKey: item.titleKey,
      bodyKey: item.bodyKey,
      params: item.params,
      link: item.link,
      read: item.readAt !== null,
      at: item.createdAt.getTime(),
    })),
  });
}
