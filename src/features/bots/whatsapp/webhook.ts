import { inOrder } from '@/core/bots/queue';
import { describeError } from '@/core/format/errors';
import { contactKeyOf, deliveryUpdates, incomingMessages } from '@/core/whatsapp/events';
import { channelById, markChannelLive, touchChannel } from '@/services/bots/channels';
import { hasActiveTest } from '@/services/bots/tests';
import { sameToken, validSignature } from '@/services/whatsapp/api';
import { validBearer } from '@/services/whatsapp/gateway';
import { whatsappLink } from '@/services/whatsapp/link';
import type { WhatsAppBotContext } from './handle';
import { deliveryTurn } from './flows';
import { handleWhatsAppMessage } from './handle';

export const MAX_WEBHOOK_BYTES = 1_000_000;

async function whatsappChannel(channelId: string) {
  const row = await channelById(channelId).catch(() => null);
  if (!row) return null;
  const link = whatsappLink(row);
  return link ? { row, link } : null;
}

export async function verifyWhatsApp(channelId: string, query: URLSearchParams): Promise<string | null> {
  const channel = await whatsappChannel(channelId);
  if (!channel) return null;
  if (channel.link.via === 'gateway') return 'ok';
  const challenge = query.get('hub.challenge') ?? '';
  if (query.get('hub.mode') !== 'subscribe' || !challenge || challenge.length > 200) return null;
  if (!sameToken(channel.link.secret.verifyToken, query.get('hub.verify_token') ?? '')) return null;
  await markChannelLive(channel.row.id);
  return challenge;
}

export interface Received {
  status: number;
  work: (() => Promise<void>) | null;
}

export interface WebhookProof {
  signature: string | null;
  authorization: string | null;
}

export async function receiveWhatsApp(channelId: string, raw: Buffer, proof: WebhookProof | string | null): Promise<Received> {
  const receivedAt = Date.now();
  const channel = await whatsappChannel(channelId);
  if (!channel) return { status: 404, work: null };
  const { link } = channel;
  const given: WebhookProof = typeof proof === 'string' || proof === null ? { signature: proof, authorization: null } : proof;
  const trusted = link.via === 'gateway' ? validBearer(given.authorization, link.secret.webhookSecret) : validSignature(raw, given.signature, link.secret.appSecret);
  if (!trusted) return { status: 401, work: null };
  let payload: unknown;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return { status: 400, work: null };
  }
  await touchChannel(channel.row.id);
  if (channel.row.status === 'idle') await markChannelLive(channel.row.id);
  const testsOnly = !channel.row.enabled || !channel.row.bot.enabled;
  if (testsOnly && !(await hasActiveTest(channel.row.id))) return { status: 200, work: null };
  const number = { via: link.via, phoneNumberId: link.settings.phoneNumberId, phone: link.settings.phone };
  const messages = incomingMessages(payload, number);
  const updates = deliveryUpdates(payload, number);
  if (!messages.length && !updates.length) return { status: 200, work: null };
  const ctx: WhatsAppBotContext = { channelId: channel.row.id, botId: channel.row.botId, settings: link.settings, client: link.client, receivedAt, testsOnly };
  const work = async () => {
    await Promise.all([
      ...messages.map((message) =>
        inOrder(`${ctx.channelId}:${contactKeyOf(message)}`, () => handleWhatsAppMessage(ctx, message)).catch((error: unknown) => {
          console.error(`[wizmoni] whatsapp bot ${channel.row.bot.name}: ${describeError(error)}`);
        }),
      ),
      ...updates.map((update) =>
        deliveryTurn(ctx.channelId, update).catch((error: unknown) => {
          console.error(`[wizmoni] whatsapp delivery ${channel.row.bot.name}: ${describeError(error)}`);
        }),
      ),
    ]);
  };
  return { status: 200, work };
}
