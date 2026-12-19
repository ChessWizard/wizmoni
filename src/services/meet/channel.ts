import type { BotChannel } from '@prisma/client';
import type { MeetSecret, MeetSettings } from '@/core/meet/model';
import { meetSecretSchema, meetSettingsSchema } from '@/core/meet/model';
import { channelSecret, channelSettings } from '@/services/bots/channels';
import type { MeetClient } from './api';
import { meetClient } from './api';

export interface MeetChannel {
  settings: MeetSettings;
  secret: MeetSecret;
  client: MeetClient;
}

export function meetChannelOf(row: BotChannel): MeetChannel | null {
  if (row.provider !== 'meet') return null;
  const settings = channelSettings(row, meetSettingsSchema);
  const secret = channelSecret(row, meetSecretSchema);
  return settings && secret ? { settings, secret, client: meetClient(settings, secret.apiKey) } : null;
}

export function verifyingSecrets(secret: MeetSecret): string[] {
  return [secret.webhookSecret, secret.statusSecret].filter(Boolean);
}
