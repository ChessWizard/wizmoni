import type { BotChannel } from '@prisma/client';
import type { GatewaySecret, WhatsAppSecret, WhatsAppStored } from '@/core/whatsapp/model';
import { gatewaySecretSchema, whatsappSecretSchema, whatsappStoredSchema } from '@/core/whatsapp/model';
import { channelSecret, channelSettings } from '@/services/bots/channels';
import type { TemplateAccess, WhatsAppClient } from './api';
import { whatsappClient } from './api';
import { gatewayClient } from './gateway';

export type WhatsAppLink = { settings: WhatsAppStored; client: WhatsAppClient } & ({ via: 'meta'; secret: WhatsAppSecret } | { via: 'gateway'; secret: GatewaySecret });

export function whatsappLink(row: BotChannel): WhatsAppLink | null {
  if (row.provider !== 'whatsapp') return null;
  const settings = channelSettings(row, whatsappStoredSchema);
  if (!settings) return null;
  if (settings.via === 'gateway') {
    const secret = channelSecret(row, gatewaySecretSchema);
    return secret && settings.phone ? { via: 'gateway', settings, secret, client: { ...gatewayClient({ apiKey: secret.apiKey }), templates: templateAccess(row.id, settings, secret.templateToken) } } : null;
  }
  const secret = channelSecret(row, whatsappSecretSchema);
  return secret && settings.phoneNumberId
    ? { via: 'meta', settings, secret, client: { ...whatsappClient({ token: secret.accessToken, version: settings.graphVersion, phoneNumberId: settings.phoneNumberId }), templates: templateAccess(row.id, settings, secret.accessToken) } }
    : null;
}

export function templateAccess(channelId: string, settings: Pick<WhatsAppStored, 'graphVersion' | 'phoneNumberId' | 'phone' | 'wabaId' | 'waba'>, token: string): TemplateAccess | null {
  return token ? { channelId, token, version: settings.graphVersion, wabaId: settings.wabaId || settings.waba, phoneNumberId: settings.phoneNumberId, phone: settings.phone } : null;
}
