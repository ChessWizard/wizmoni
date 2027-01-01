import type { Bot, BotChannel } from '@prisma/client';
import type { z } from 'zod';
import type { BotProvider } from '@/core/bots/model';
import { BOT_PROVIDERS } from '@/core/bots/model';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';

export type ChannelWithBot = BotChannel & { bot: Bot };

export interface ChannelState {
  status: string;
  lastError?: string | null;
  connectedAt?: Date | null;
}

export function providerOf(row: Pick<BotChannel, 'provider'>): BotProvider | null {
  return (BOT_PROVIDERS as readonly string[]).includes(row.provider) ? (row.provider as BotProvider) : null;
}

export function channelSettings<S extends z.ZodType>(row: Pick<BotChannel, 'config'>, schema: S): z.infer<S> | null {
  const parsed = schema.safeParse(row.config);
  return parsed.success ? parsed.data : null;
}

export function channelSecret<S extends z.ZodType>(row: Pick<BotChannel, 'secret'>, schema: S): z.infer<S> | null {
  const parsed = schema.safeParse(decryptJson(row.secret));
  return parsed.success ? parsed.data : null;
}

export async function channelById(id: string): Promise<ChannelWithBot | null> {
  return prisma.botChannel.findUnique({ where: { id }, include: { bot: true } });
}

export async function enabledChannels(provider: BotProvider): Promise<ChannelWithBot[]> {
  return prisma.botChannel.findMany({ where: { provider, enabled: true, bot: { enabled: true } }, include: { bot: true } });
}

export async function botChannels(botId: string): Promise<BotChannel[]> {
  return prisma.botChannel.findMany({ where: { botId }, orderBy: { createdAt: 'asc' } });
}

export async function channelTaken(provider: BotProvider, externalId: string, exceptId: string | null): Promise<string | null> {
  const row = await prisma.botChannel.findFirst({ where: { provider, externalId, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { bot: { select: { name: true } } } });
  return row?.bot.name ?? null;
}

export async function saveChannel(input: { id: string | null; botId: string; provider: BotProvider; enabled: boolean; config: object; secret: object; externalId: string | null }): Promise<BotChannel> {
  const data = { enabled: input.enabled, config: input.config, secret: encryptJson(input.secret), externalId: input.externalId, status: 'idle', lastError: null };
  if (input.id) {
    const existing = await prisma.botChannel.findFirst({ where: { id: input.id, botId: input.botId, provider: input.provider }, select: { id: true } });
    if (!existing) throw new Error('bots.error.channelMissing');
    return prisma.botChannel.update({ where: { id: input.id }, data });
  }
  return prisma.botChannel.create({ data: { ...data, botId: input.botId, provider: input.provider } });
}

export async function patchChannelConfig(id: string, patch: Record<string, string>): Promise<void> {
  const row = await prisma.botChannel.findUnique({ where: { id }, select: { config: true, updatedAt: true } });
  const config = row?.config && typeof row.config === 'object' && !Array.isArray(row.config) ? row.config : null;
  if (!row || !config || Object.entries(patch).every(([name, value]) => config[name] === value)) return;
  await prisma.botChannel.updateMany({ where: { id, updatedAt: row.updatedAt }, data: { config: { ...config, ...patch } } });
}

export async function setChannelEnabled(id: string, enabled: boolean): Promise<void> {
  await prisma.botChannel.update({ where: { id }, data: { enabled, ...(enabled ? {} : { status: 'idle' }) } });
}

export async function deleteChannel(botId: string, id: string): Promise<boolean> {
  const { count } = await prisma.botChannel.deleteMany({ where: { id, botId } });
  return count > 0;
}

export async function setChannelState(id: string, state: ChannelState): Promise<void> {
  await prisma.botChannel.updateMany({
    where: { id },
    data: { status: state.status, ...(state.lastError !== undefined ? { lastError: state.lastError } : {}), ...(state.connectedAt !== undefined ? { connectedAt: state.connectedAt } : {}) },
  });
}

export async function touchChannel(id: string, at = new Date()): Promise<void> {
  await prisma.botChannel.updateMany({ where: { id }, data: { lastEventAt: at } });
}

export async function markChannelLive(id: string, at = new Date()): Promise<void> {
  await prisma.botChannel.updateMany({ where: { id, status: { not: 'connected' } }, data: { status: 'connected', lastError: null, connectedAt: at } });
}
