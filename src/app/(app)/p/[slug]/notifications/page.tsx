import { can } from '@/core/auth/roles';
import { decryptSecret } from '@/services/auth/crypto';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { notificationsPage } from '@/services/notifications/list';
import { unreadCount } from '@/services/notifications/notify';
import { NotificationsScreen } from '@/features/notifications/components/notifications-screen';
import { loadProject } from '@/features/projects/load';

/** The inbox's first page and every channel; the webhook address is sent only to people who may change it. */
export default async function NotificationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, project] = await Promise.all([requireUser(), loadProject(slug)]);
  const canConfigure = can(user.role, 'configure');
  const [first, unread, channels] = await Promise.all([
    notificationsPage(project.id, null),
    unreadCount(project.id),
    prisma.notificationChannel.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'asc' },
      include: { deliveries: { orderBy: { at: 'desc' }, take: 5 } },
    }),
  ]);
  return (
    <NotificationsScreen
      project={{ id: project.id, slug: project.slug }}
      canConfigure={canConfigure}
      first={first}
      unread={unread}
      channels={channels.map((channel) => ({
        id: channel.id,
        name: channel.name,
        kind: channel.kind,
        minSeverity: channel.minSeverity,
        locale: channel.locale === 'tr' ? ('tr' as const) : ('en' as const),
        kinds: Array.isArray(channel.kinds) ? (channel.kinds as string[]) : [],
        enabled: channel.enabled,
        webhookUrl: canConfigure ? decryptSecret(channel.secret) : null,
        createdAt: channel.createdAt.getTime(),
        deliveries: channel.deliveries.map((delivery) => ({ ok: delivery.ok, error: delivery.error, at: delivery.at.getTime() })),
      }))}
    />
  );
}
