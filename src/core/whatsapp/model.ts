import { z } from 'zod';
import type { Audience } from '../bots/model';

export const WHATSAPP_CONTACTS = ['anyone', 'list'] as const;
export type WhatsAppContacts = (typeof WHATSAPP_CONTACTS)[number];

export const WHATSAPP_VIA = ['meta', 'gateway'] as const;
export type WhatsAppVia = (typeof WHATSAPP_VIA)[number];

export const DEFAULT_GRAPH_VERSION = 'v24.0';
export const GRAPH_VERSION_PATTERN = /^v\d{2}\.0$/;
export const WHATSAPP_TEXT_LIMIT = 4096;
export const MAX_ALLOWED_CONTACTS = 500;
export const CONTACT_PATTERN = /^(?:\d{6,20}|[A-Z]{2}(?:\.[A-Za-z0-9]{1,128}){1,2})$/;
export const WEBHOOK_BASE_PATTERN = /^(?:https:\/\/[A-Za-z0-9.-]+(?::\d{2,5})?(?:\/[A-Za-z0-9._~-]+)*)?$/;

export function webhookAddress(base: string | null | undefined, path: string): string | null {
  return base ? `${base}${path}` : null;
}

export function contactId(value: string): string {
  const trimmed = value.trim();
  return /[A-Za-z]/.test(trimmed) ? trimmed.toUpperCase() : trimmed.replace(/\D/g, '');
}

export function phoneDigits(value: string): string {
  return value.replace(/\D/g, '').replace(/^00/, '');
}

export const whatsappSettingsSchema = z.object({
  via: z.enum(WHATSAPP_VIA).default('meta'),
  phoneNumberId: z.string().trim().regex(/^(?:\d{5,25})?$/, 'whatsapp.error.phoneNumberId').default(''),
  phone: z
    .string()
    .trim()
    .transform(phoneDigits)
    .pipe(z.string().regex(/^(?:[1-9]\d{7,14})?$/, 'whatsapp.error.phone'))
    .default(''),
  graphVersion: z.string().trim().regex(GRAPH_VERSION_PATTERN, 'whatsapp.error.version').default(DEFAULT_GRAPH_VERSION),
  wabaId: z.string().trim().regex(/^(?:\d{5,25})?$/, 'whatsapp.error.wabaId').default(''),
  contacts: z.enum(WHATSAPP_CONTACTS).default('anyone'),
  allowList: z.array(z.string().trim().regex(CONTACT_PATTERN, 'whatsapp.error.allowList')).max(MAX_ALLOWED_CONTACTS, 'whatsapp.error.allowListSize').default([]),
  defaultProjectId: z.string().trim().min(1).max(64).nullable().default(null),
  webhookBase: z
    .string()
    .trim()
    .max(200, 'whatsapp.error.webhookBase')
    .transform((value) => value.replace(/\/+$/, ''))
    .pipe(z.string().regex(WEBHOOK_BASE_PATTERN, 'whatsapp.error.webhookBase'))
    .default(''),
});
export type WhatsAppSettings = z.infer<typeof whatsappSettingsSchema>;
export type WhatsAppSettingsInput = z.input<typeof whatsappSettingsSchema>;

export const whatsappStoredSchema = whatsappSettingsSchema.extend({
  displayPhone: z.string().default(''),
  verifiedName: z.string().default(''),
  waba: z.string().default(''),
});
export type WhatsAppStored = z.infer<typeof whatsappStoredSchema>;

export const whatsappSecretSchema = z.object({
  accessToken: z.string().trim().min(20, 'whatsapp.error.accessToken').max(2048, 'whatsapp.error.accessToken'),
  appSecret: z.string().trim().regex(/^\S{16,128}$/, 'whatsapp.error.appSecret'),
  verifyToken: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
});
export type WhatsAppSecret = z.infer<typeof whatsappSecretSchema>;

export const gatewaySecretSchema = z.object({
  apiKey: z.string().trim().regex(/^\S{20,512}$/, 'whatsapp.error.apiKey'),
  webhookSecret: z.string().regex(/^[A-Za-z0-9_-]{24,128}$/),
  templateToken: z
    .string()
    .trim()
    .regex(/^(?:\S{20,2048})?$/, 'whatsapp.error.accessToken')
    .default(''),
});
export type GatewaySecret = z.infer<typeof gatewaySecretSchema>;

export function numberKey(settings: Pick<WhatsAppSettings, 'via' | 'phoneNumberId' | 'phone'>): string {
  return settings.via === 'gateway' ? `gw${settings.phone}` : settings.phoneNumberId;
}

export function numberLabel(settings: Pick<WhatsAppStored, 'via' | 'phone' | 'displayPhone'>): string {
  if (settings.displayPhone) return settings.displayPhone;
  return settings.via === 'gateway' && settings.phone ? `+${settings.phone}` : '';
}

export function whatsappSettingsProblem(settings: Pick<WhatsAppSettings, 'via' | 'phoneNumberId' | 'phone' | 'contacts' | 'allowList' | 'defaultProjectId'>, audience: Audience, granted: ReadonlySet<string>): string | null {
  if (settings.via === 'meta' && !settings.phoneNumberId) return 'whatsapp.error.phoneNumberId';
  if (settings.via === 'gateway' && !settings.phone) return 'whatsapp.error.phone';
  if (settings.contacts === 'list' && !settings.allowList.length) return 'whatsapp.error.emptyList';
  if (audience === 'internal' && settings.contacts !== 'list') return 'whatsapp.error.internalOpen';
  if (settings.defaultProjectId && !granted.has(settings.defaultProjectId)) return 'bots.error.channelProjects';
  return null;
}

const FULL_PHONE = /^\d{6,20}$/;

export function recipientOf(known: { phone: string; contactKey: string }, last: { from: string | null; userId: string | null } | null): { to: string | null; userId: string | null } {
  const id = known.contactKey && !FULL_PHONE.test(known.contactKey) ? known.contactKey : (last?.userId ?? null);
  return { to: known.phone || last?.from || (FULL_PHONE.test(known.contactKey) ? known.contactKey : null), userId: id };
}

export function contactAllowed(settings: Pick<WhatsAppSettings, 'contacts' | 'allowList'>, audience: Audience, contact: { from: string | null; waId: string | null; userId: string | null }): boolean {
  if (settings.contacts === 'anyone') return audience === 'external';
  const allowed = new Set(settings.allowList.map(contactId));
  return [contact.from, contact.waId, contact.userId].some((value) => Boolean(value) && allowed.has(contactId(value ?? '')));
}

export function contactLocale(language: string, contact: { from: string | null; waId: string | null; userId: string | null }): 'en' | 'tr' {
  if (language === 'tr' || language === 'en') return language;
  const phone = contact.from ?? contact.waId ?? '';
  if (phone.replace(/\D/g, '').startsWith('90')) return 'tr';
  return contact.userId?.toUpperCase().startsWith('TR.') ? 'tr' : 'en';
}
