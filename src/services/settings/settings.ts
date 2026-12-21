import { z } from 'zod';
import type { PeriodicInput, PeriodicSettings } from '@/core/claude/periodic';
import type { AssistantSettings, ScopesInput } from '@/core/claude/scopes';
import { assistantSettingsSchema } from '@/core/claude/scopes';
import type { EmbeddingSettings } from '@/core/knowledge/embeddings';
import { embeddingSettingsSchema } from '@/core/knowledge/embeddings';
import { DEFAULT_RETENTION, RETENTION_LIMITS, normalizeRetention } from '@/core/metrics/tiers';
import { prisma } from '@/services/db/client';
import { decryptSecret, encryptSecret, maskSecret } from '@/services/auth/crypto';

/** Console-wide settings, each one JSON under its own key, validated on the way out. */
export type { AssistantSettings } from '@/core/claude/scopes';

/** Before tiers there was one `frameDays`; it becomes the raw tier's retention. */
function upgradeRetention(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const stored = value as Record<string, unknown>;
  if (stored.rawDays === undefined && typeof stored.frameDays === 'number') return { ...stored, rawDays: stored.frameDays };
  return stored;
}

const retentionFields = z.object({
  rawDays: z.number().int().min(RETENTION_LIMITS.rawDays.min).max(RETENTION_LIMITS.rawDays.max).default(DEFAULT_RETENTION.rawDays),
  minuteDays: z.number().int().min(RETENTION_LIMITS.minuteDays.min).max(RETENTION_LIMITS.minuteDays.max).default(DEFAULT_RETENTION.minuteDays),
  hourDays: z.number().int().min(RETENTION_LIMITS.hourDays.min).max(RETENTION_LIMITS.hourDays.max).default(DEFAULT_RETENTION.hourDays),
  notificationDays: z.number().int().min(1).max(365).default(30),
});

const retentionSchema = z.preprocess(
  upgradeRetention,
  retentionFields.transform((value) => normalizeRetention(value)),
);
export type RetentionSettings = z.infer<typeof retentionFields>;

const consoleSchema = z.object({
  targetUtilization: z.number().min(0.1).max(1).default(0.7),
});
export type ConsoleSettings = z.infer<typeof consoleSchema>;

async function read<T>(key: string, schema: z.ZodType<T>): Promise<T> {
  try {
    const row = await prisma.setting.findUnique({ where: { key } });
    return schema.parse(row?.value ?? {});
  } catch {
    return schema.parse({});
  }
}

async function write(key: string, value: unknown): Promise<void> {
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: value as object },
    update: { value: value as object },
  });
}

export async function assistantSettings(): Promise<AssistantSettings> {
  return read('assistant', assistantSettingsSchema);
}

/** The key the API engine uses: the one stored in Settings, else ANTHROPIC_API_KEY. */
export async function anthropicKey(): Promise<{ key: string | null; source: 'settings' | 'env' | 'none' }> {
  const settings = await assistantSettings();
  const stored = decryptSecret(settings.apiKey);
  if (stored) return { key: stored, source: 'settings' };
  const env = process.env.ANTHROPIC_API_KEY?.trim();
  if (env) return { key: env, source: 'env' };
  return { key: null, source: 'none' };
}

export async function maskedAnthropicKey(): Promise<string | null> {
  const { key } = await anthropicKey();
  return key ? maskSecret(key) : null;
}

export async function saveAssistantScopes(scopes: ScopesInput): Promise<void> {
  const current = await assistantSettings();
  await write('assistant', assistantSettingsSchema.parse({ ...current, ...scopes, apiKey: current.apiKey }));
}

export async function periodicSettings(): Promise<PeriodicSettings> {
  return (await assistantSettings()).periodic;
}

export async function savePeriodicSettings(periodic: PeriodicInput): Promise<PeriodicSettings> {
  const current = await assistantSettings();
  const next = assistantSettingsSchema.parse({ ...current, periodic });
  await write('assistant', next);
  return next.periodic;
}

/** Store a new key encrypted, or clear the stored one with null. */
export async function saveAnthropicKey(apiKey: string | null): Promise<void> {
  const current = await assistantSettings();
  await write('assistant', assistantSettingsSchema.parse({ ...current, apiKey: apiKey ? encryptSecret(apiKey) : null }));
}

export async function retentionSettings(): Promise<RetentionSettings> {
  return read('retention', retentionSchema);
}

export async function saveRetentionSettings(patch: Partial<RetentionSettings>): Promise<void> {
  const current = await retentionSettings();
  await write('retention', retentionSchema.parse({ ...current, ...patch }));
}

export async function consoleSettings(): Promise<ConsoleSettings> {
  return read('console', consoleSchema);
}

export async function saveConsoleSettings(value: Partial<ConsoleSettings>): Promise<void> {
  const current = await consoleSettings();
  await write('console', consoleSchema.parse({ ...current, ...value }));
}

export async function embeddingSettings(): Promise<EmbeddingSettings> {
  return read('embeddings', embeddingSettingsSchema);
}

export async function embeddingKey(): Promise<string | null> {
  return decryptSecret((await embeddingSettings()).apiKey);
}

export async function saveEmbeddingSettings(patch: Partial<Omit<EmbeddingSettings, 'apiKey'>> & { apiKey?: string | null }): Promise<EmbeddingSettings> {
  const current = await embeddingSettings();
  const apiKey = patch.apiKey === undefined ? current.apiKey : patch.apiKey ? encryptSecret(patch.apiKey) : null;
  const next = embeddingSettingsSchema.parse({ ...current, ...patch, apiKey });
  await write('embeddings', next);
  return next;
}

export function maskedEmbeddingKey(settings: EmbeddingSettings): string | null {
  const plain = decryptSecret(settings.apiKey);
  return plain ? maskSecret(plain) : null;
}
