'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { NotificationKind } from '@/core/notifications/types';
import { SELECTABLE_KINDS } from '@/core/notifications/types';
import { SEVERITIES } from '@/core/rules/types';
import { LOCALES } from '@/shared/i18n/config';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import type { ChannelConfig } from '@/core/notifications/channels';
import { channelConfigSchema, channelDraftSchema, channelSecretOf, mergeChannelDraft, readChannelConfig } from '@/core/notifications/channels';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import type { Page } from '@/services/db/cursor';
import type { NotificationItem } from '@/services/notifications/list';
import { notificationsPage } from '@/services/notifications/list';
import { markRead, notify } from '@/services/notifications/notify';
import { getLocale } from '@/services/panel/locale';

export async function markReadAction(projectId: string, ids?: string[]): Promise<void> {
  await requireAccess('notifications', 'view', projectId);
  await markRead(projectId, ids);
  revalidatePath('/p', 'layout');
}

/** The next page of the inbox, after the cursor the last page ended on. */
export async function loadNotificationsAction(projectId: string, cursor: string): Promise<Page<NotificationItem>> {
  await requireAccess('notifications', 'view', projectId);
  return notificationsPage(projectId, cursor, undefined, await getLocale());
}

const channelSchema = z.object({
  name: z.string().trim().min(1).max(80),
  config: channelDraftSchema,
  minSeverity: z.enum(SEVERITIES),
  kinds: z.array(z.enum(SELECTABLE_KINDS as unknown as [NotificationKind, ...NotificationKind[]])).default([]),
  locale: z.enum(LOCALES).default('en'),
  enabled: z.boolean().default(true),
});
export type ChannelInput = z.input<typeof channelSchema>;

/** Every kind ticked is the same as none ticked: the channel takes everything, including kinds added later. */
function storedKinds(kinds: NotificationKind[]): NotificationKind[] {
  const unique = [...new Set(kinds)];
  return unique.length >= SELECTABLE_KINDS.length ? [] : unique;
}

function configFor(input: z.infer<typeof channelSchema>, previous: ChannelConfig | null): ChannelConfig | { error: string } {
  const config = channelConfigSchema.safeParse(mergeChannelDraft(input.config, previous));
  if (!config.success) return { error: `channel.error.${input.config.kind}` };
  return config.data;
}

export async function saveChannelAction(projectId: string, input: ChannelInput): Promise<{ error: string } | { id: string }> {
  const user = await requireFeature('notifications.channels', projectId);
  const parsed = channelSchema.safeParse(input);
  if (!parsed.success) return { error: 'channel.error.invalid' };
  const config = configFor(parsed.data, null);
  if ('error' in config) return config;
  const channel = await prisma.notificationChannel.create({
    data: {
      projectId,
      kind: config.kind,
      name: parsed.data.name,
      secret: encryptSecret(channelSecretOf(config)),
      minSeverity: parsed.data.minSeverity,
      kinds: storedKinds(parsed.data.kinds),
      locale: parsed.data.locale,
      enabled: parsed.data.enabled,
    },
  });
  await audit('channel.created', { name: parsed.data.name, kind: config.kind }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { id: channel.id };
}

/** Change everything about a channel in one go: its name, address, language, floor and kinds. */
export async function updateChannelAction(id: string, input: ChannelInput): Promise<{ error: string } | undefined> {
  const user = await requireFeature('notifications.channels', { channel: id });
  const parsed = channelSchema.safeParse(input);
  if (!parsed.success) return { error: 'channel.error.invalid' };
  const current = await prisma.notificationChannel.findUnique({ where: { id } });
  if (!current) return { error: 'channel.error.invalid' };
  const config = configFor(parsed.data, readChannelConfig(current.kind, decryptSecret(current.secret)));
  if ('error' in config) return config;
  const channel = await prisma.notificationChannel.update({
    where: { id },
    data: {
      kind: config.kind,
      name: parsed.data.name,
      secret: encryptSecret(channelSecretOf(config)),
      minSeverity: parsed.data.minSeverity,
      kinds: storedKinds(parsed.data.kinds),
      locale: parsed.data.locale,
      enabled: parsed.data.enabled,
    },
  });
  await audit('channel.updated', { name: channel.name }, { projectId: channel.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return undefined;
}

export async function setChannelEnabledAction(id: string, enabled: boolean): Promise<void> {
  await requireFeature('notifications.channels', { channel: id });
  await prisma.notificationChannel.update({ where: { id }, data: { enabled } });
  revalidatePath('/p', 'layout');
}

/** Send a test message to one channel, whether or not it is switched on. */
export async function testChannelAction(id: string): Promise<{ ok: boolean; error: string | null }> {
  const user = await requireFeature('notifications.channels.test', { channel: id });
  const channel = await prisma.notificationChannel.findUniqueOrThrow({ where: { id } });
  await notify({
    projectId: channel.projectId,
    kind: 'channel.test',
    severity: 'INFO',
    titleKey: 'notif.test.title',
    bodyKey: 'notif.test.body',
    params: { user: user.name },
    channelIds: [channel.id],
  });
  const delivery = await prisma.notificationDelivery.findFirst({ where: { channelId: channel.id }, orderBy: { at: 'desc' } });
  revalidatePath('/p', 'layout');
  return { ok: delivery?.ok ?? false, error: delivery?.error ?? null };
}

export async function deleteChannelAction(id: string): Promise<void> {
  const user = await requireFeature('notifications.channels', { channel: id });
  const channel = await prisma.notificationChannel.delete({ where: { id } });
  await audit('channel.deleted', { name: channel.name }, { projectId: channel.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

/** Send a test message to every enabled channel of the project. */
export async function testChannelsAction(projectId: string): Promise<void> {
  const user = await requireFeature('notifications.channels.test', projectId);
  await notify({
    projectId,
    kind: 'channel.test',
    severity: 'INFO',
    titleKey: 'notif.test.title',
    bodyKey: 'notif.test.body',
    params: { user: user.name },
  });
  revalidatePath('/p', 'layout');
}
