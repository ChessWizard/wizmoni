import { z } from 'zod';
import { prisma } from '@/services/db/client';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import type { BrevoConfig } from './brevo';
import { BREVO_KEY, sendBrevo } from './brevo';
import type { MailMessage, SmtpConfig } from './smtp';
import { sendMail } from './smtp';

export const MAIL_PROVIDERS = ['smtp', 'brevo'] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

const KEY = 'mail';

const storedSchema = z.object({
  provider: z.enum(MAIL_PROVIDERS).default('smtp'),
  apiKey: z.string().default(''),
  host: z.string().default(''),
  port: z.number().int().min(1).max(65_535).default(587),
  security: z.enum(['tls', 'starttls', 'none']).default('starttls'),
  user: z.string().default(''),
  password: z.string().default(''),
  from: z.string().default(''),
  fromName: z.string().default('wizmoni'),
  rejectUnauthorized: z.boolean().default(true),
});
type Stored = z.infer<typeof storedSchema>;

export const mailInputSchema = z.object({
  provider: z.enum(MAIL_PROVIDERS).default('smtp'),
  apiKey: z.string().trim().max(300).nullable().default(null),
  host: z.string().trim().max(255),
  port: z.number().int().min(1).max(65_535),
  security: z.enum(['tls', 'starttls', 'none']),
  user: z.string().trim().max(255),
  password: z.string().max(500).nullable(),
  from: z.union([z.literal(''), z.email()]),
  fromName: z.string().trim().max(120),
  rejectUnauthorized: z.boolean(),
});
export type MailInput = z.infer<typeof mailInputSchema>;

export interface MailView {
  provider: MailProvider;
  hasApiKey: boolean;
  apiKeyHint: string | null;
  host: string;
  port: number;
  security: 'tls' | 'starttls' | 'none';
  user: string;
  hasPassword: boolean;
  from: string;
  fromName: string;
  rejectUnauthorized: boolean;
  configured: boolean;
}

async function stored(): Promise<Stored> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } }).catch(() => null);
  const parsed = storedSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : storedSchema.parse({});
}

function configured(value: Stored): boolean {
  if (value.provider === 'brevo') return Boolean(value.apiKey && value.from);
  return Boolean(value.host && value.from);
}

export function brevoKeyValid(key: string): boolean {
  return BREVO_KEY.test(key);
}

export async function mailView(): Promise<MailView> {
  const value = await stored();
  const apiKey = value.apiKey ? decryptSecret(value.apiKey) : null;
  return {
    provider: value.provider,
    hasApiKey: Boolean(apiKey),
    apiKeyHint: apiKey ? `…${apiKey.slice(-4)}` : null,
    host: value.host,
    port: value.port,
    security: value.security,
    user: value.user,
    hasPassword: Boolean(value.password),
    from: value.from,
    fromName: value.fromName,
    rejectUnauthorized: value.rejectUnauthorized,
    configured: configured(value),
  };
}

export async function saveMailSettings(input: MailInput): Promise<void> {
  const current = await stored();
  const password = input.password === null ? current.password : input.password ? encryptSecret(input.password) : '';
  const apiKey = input.apiKey === null ? current.apiKey : input.apiKey ? encryptSecret(input.apiKey) : '';
  const value: Stored = { ...input, password, apiKey };
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

export async function storedBrevoKey(): Promise<string | null> {
  const value = await stored();
  return value.apiKey ? decryptSecret(value.apiKey) : null;
}

type Transport = { provider: 'smtp'; config: SmtpConfig } | { provider: 'brevo'; config: BrevoConfig };

async function transport(): Promise<Transport | null> {
  const value = await stored();
  if (!configured(value)) return null;
  if (value.provider === 'brevo') {
    const apiKey = decryptSecret(value.apiKey);
    return apiKey ? { provider: 'brevo', config: { apiKey, from: value.from, fromName: value.fromName || null } } : null;
  }
  const config = await smtpConfig();
  return config ? { provider: 'smtp', config } : null;
}

export async function smtpConfig(): Promise<SmtpConfig | null> {
  const value = await stored();
  if (value.provider !== 'smtp' || !configured(value)) return null;
  return {
    host: value.host,
    port: value.port,
    security: value.security,
    user: value.user || null,
    password: value.password ? decryptSecret(value.password) : null,
    from: value.from,
    fromName: value.fromName || null,
    rejectUnauthorized: value.rejectUnauthorized,
  };
}

export async function mailConfigured(): Promise<boolean> {
  return configured(await stored());
}

export async function sendConsoleMail(message: MailMessage): Promise<void> {
  const ready = await transport();
  if (!ready) throw new Error('No mail server is set up. Add one under Settings → Mail.');
  if (ready.provider === 'brevo') await sendBrevo(ready.config, message);
  else await sendMail(ready.config, message);
}
