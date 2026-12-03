'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { NotificationKind } from '@/core/notifications/types';
import { SELECTABLE_KINDS } from '@/core/notifications/types';
import { SEVERITIES } from '@/core/rules/types';
import { LOCALES } from '@/shared/i18n/config';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { encryptSecret } from '@/services/auth/crypto';
import { requirePermission } from '@/services/auth/guard';
import type { Page } from '@/services/db/cursor';
import type { NotificationItem } from '@/services/notifications/list';
import { notificationsPage } from '@/services/notifications/list';
import { markRead, notify } from '@/services/notifications/notify';

export async function markReadAction(projectId: string, ids?: string[]): Promise<void> {
  await requirePermission('view');
  await markRead(projectId, ids);
  revalidatePath('/p', 'layout');
}

/** The next page of the inbox, after the cursor the last page ended on. */
export async function loadNotificationsAction(projectId: string, cursor: string): Promise<Page<NotificationItem>> {
  await requirePermission('view');
  return notificationsPage(projectId, cursor);
}

const channelSchema = z.object({
  name: z.string().trim().min(1).max(80),
  webhookUrl: z
    .string()
    .trim()
    .url()
    .refine((url) => url.startsWith('https://'), 'https only'),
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

export async function saveChannelAction(projectId: string, input: ChannelInput): Promise<{ error: string } | { id: string }> {
  const user = await requirePermission('configure');
  const parsed = channelSchema.safeParse(input);
  if (!parsed.success) return { error: 'channel.error.invalid' };
  const channel = await prisma.notificationChannel.create({
    data: {
      projectId,
      kind: 'slack',
      name: parsed.data.name,
      secret: encryptSecret(parsed.data.webhookUrl),
      minSeverity: parsed.data.minSeverity,
      kinds: storedKinds(parsed.data.kinds),
      locale: parsed.data.locale,
      enabled: parsed.data.enabled,
    },
  });
  await audit('channel.created', { name: parsed.data.name, kind: 'slack' }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { id: channel.id };
}

/** Change everything about a channel in one go: its name, address, language, floor and kinds. */
export async function updateChannelAction(id: string, input: ChannelInput): Promise<{ error: string } | undefined> {
  const user = await requirePermission('configure');
  const parsed = channelSchema.safeParse(input);
  if (!parsed.success) return { error: 'channel.error.invalid' };
  const channel = await prisma.notificationChannel.update({
    where: { id },
    data: {
      name: parsed.data.name,
      secret: encryptSecret(parsed.data.webhookUrl),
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
  await requirePermission('configure');
  await prisma.notificationChannel.update({ where: { id }, data: { enabled } });
  revalidatePath('/p', 'layout');
}

/** Send a test message to one channel, whether or not it is switched on. */
export async function testChannelAction(id: string): Promise<{ ok: boolean; error: string | null }> {
  const user = await requirePermission('configure');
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
  const user = await requirePermission('configure');
  const channel = await prisma.notificationChannel.delete({ where: { id } });
  await audit('channel.deleted', { name: channel.name }, { projectId: channel.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

/** Send a test message to every enabled channel of the project. */
export async function testChannelsAction(projectId: string): Promise<void> {
  const user = await requirePermission('configure');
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
