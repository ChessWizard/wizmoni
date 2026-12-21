import { permits } from '@/core/auth/claims';
import { decryptSecret } from '@/services/auth/crypto';
import { channelEditView, channelTarget, readChannelConfig } from '@/core/notifications/channels';
import type { ChannelEditView } from '@/core/notifications/channels';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { notificationsPage } from '@/services/notifications/list';
import { unreadCount } from '@/services/notifications/notify';
import { mailConfigured } from '@/services/mail/settings';
import { getLocale } from '@/services/panel/locale';
import { NotificationsScreen } from '@/features/notifications/components/notifications-screen';
import { loadProjectArea } from '@/features/projects/load';

/** The inbox's first page and every channel; the webhook address is sent only to people who may change it. */
export default async function NotificationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'notifications')]);
  const canConfigure = permits(project.access, 'notifications', 'configure');
  const [first, unread, channels, mailReady] = await Promise.all([
    getLocale().then((locale) => notificationsPage(project.id, null, undefined, locale)),
    unreadCount(project.id),
    prisma.notificationChannel.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'asc' },
      include: { deliveries: { orderBy: { at: 'desc' }, take: 5 } },
    }),
    mailConfigured(),
  ]);
  return (
    <NotificationsScreen
      project={{ id: project.id, slug: project.slug }}
      canConfigure={canConfigure}
      mailReady={mailReady}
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
        config: canConfigure ? editViewOf(channel.kind, decryptSecret(channel.secret)) : null,
        target: targetOf(channel.kind, decryptSecret(channel.secret)),
        createdAt: channel.createdAt.getTime(),
        deliveries: channel.deliveries.map((delivery) => ({ ok: delivery.ok, error: delivery.error, at: delivery.at.getTime() })),
      }))}
    />
  );
}

function editViewOf(kind: string, plain: string | null): ChannelEditView | null {
  const config = readChannelConfig(kind, plain);
  return config ? channelEditView(config) : null;
}

function targetOf(kind: string, plain: string | null): string | null {
  const config = readChannelConfig(kind, plain);
  return config ? channelTarget(config) : null;
}
