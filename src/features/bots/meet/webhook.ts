import { inOrder } from '@/core/bots/queue';
import { describeError } from '@/core/format/errors';
import { attendeeEvents, recallEvents } from '@/core/meet/events';
import { channelById, markChannelLive, touchChannel } from '@/services/bots/channels';
import { attendeeSignatureValid, recallSignatureValid } from '@/services/meet/api';
import { meetChannelOf, verifyingSecrets } from '@/services/meet/channel';
import type { Received } from '../whatsapp/webhook';
import type { MeetBotContext } from './handle';
import { handleMeetEvent } from './handle';

export const MAX_MEET_WEBHOOK_BYTES = 1_000_000;

export async function receiveMeet(channelId: string, raw: Buffer, headers: Headers): Promise<Received> {
  const row = await channelById(channelId).catch(() => null);
  const channel = row ? meetChannelOf(row) : null;
  if (!row || !channel) return { status: 404, work: null };
  let payload: unknown;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return { status: 400, work: null };
  }
  const secrets = verifyingSecrets(channel.secret);
  const valid =
    channel.settings.backend === 'recall'
      ? recallSignatureValid(raw, { id: headers.get('webhook-id') ?? headers.get('svix-id'), timestamp: headers.get('webhook-timestamp') ?? headers.get('svix-timestamp'), signature: headers.get('webhook-signature') ?? headers.get('svix-signature') }, secrets)
      : attendeeSignatureValid(raw, headers.get('x-webhook-signature'), channel.secret.webhookSecret);
  if (!valid) return { status: 401, work: null };
  await touchChannel(row.id);
  if (row.status === 'idle') await markChannelLive(row.id);
  if (!row.enabled || !row.bot.enabled) return { status: 200, work: null };
  const events = channel.settings.backend === 'recall' ? recallEvents(payload) : attendeeEvents(payload);
  if (!events.length) return { status: 200, work: null };
  const ctx: MeetBotContext = { channelId: row.id, botId: row.botId, settings: channel.settings, client: channel.client, secrets };
  const work = async () => {
    for (const event of events) {
      await inOrder(`meet:${event.botId}`, () => handleMeetEvent(ctx, event)).catch((error: unknown) => {
        console.error(`[wizmoni] meeting bot ${row.bot.name}: ${describeError(error)}`);
      });
    }
  };
  return { status: 200, work };
}
