import type { BotChannel } from '@prisma/client';
import type { SlackStored } from '@/core/slack/model';
import { slackSecretSchema, slackStoredSchema } from '@/core/slack/model';
import { channelSecret, channelSettings } from '@/services/bots/channels';
import type { SlackClient } from './api';
import { slackClient } from './api';

export interface SlackLink {
  channelId: string;
  settings: SlackStored;
  client: SlackClient;
}

export function slackLink(row: BotChannel): SlackLink | null {
  if (row.provider !== 'slack') return null;
  const settings = channelSettings(row, slackStoredSchema);
  const secret = channelSecret(row, slackSecretSchema);
  return settings && secret ? { channelId: row.id, settings, client: slackClient(secret.botToken) } : null;
}
