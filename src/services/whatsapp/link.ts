import type { BotChannel } from '@prisma/client';
import type { GatewaySecret, WhatsAppSecret, WhatsAppStored } from '@/core/whatsapp/model';
import { gatewaySecretSchema, whatsappSecretSchema, whatsappStoredSchema } from '@/core/whatsapp/model';
import { channelSecret, channelSettings } from '@/services/bots/channels';
import type { WhatsAppClient } from './api';
import { whatsappClient } from './api';
import { gatewayClient } from './gateway';

export type WhatsAppLink = { settings: WhatsAppStored; client: WhatsAppClient } & ({ via: 'meta'; secret: WhatsAppSecret } | { via: 'gateway'; secret: GatewaySecret });

export function whatsappLink(row: BotChannel): WhatsAppLink | null {
  if (row.provider !== 'whatsapp') return null;
  const settings = channelSettings(row, whatsappStoredSchema);
  if (!settings) return null;
  if (settings.via === 'gateway') {
    const secret = channelSecret(row, gatewaySecretSchema);
    return secret && settings.phone ? { via: 'gateway', settings, secret, client: gatewayClient({ apiKey: secret.apiKey }) } : null;
  }
  const secret = channelSecret(row, whatsappSecretSchema);
  return secret && settings.phoneNumberId ? { via: 'meta', settings, secret, client: whatsappClient({ token: secret.accessToken, version: settings.graphVersion, phoneNumberId: settings.phoneNumberId }) } : null;
}
