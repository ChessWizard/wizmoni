import { z } from 'zod';

export const KEEP_MODES = ['all', 'needed'] as const;
export type KeepMode = (typeof KEEP_MODES)[number];

export const STORAGE_RANGE = {
  days: { min: 0, max: 3650 },
  quietHours: { min: 1, max: 720 },
  localDays: { min: 7, max: 365 },
} as const;

const whole = ({ min, max }: { min: number; max: number }) => z.number({ error: 'bots.storage.error.number' }).int('bots.storage.error.number').min(min, 'bots.storage.error.number').max(max, 'bots.storage.error.number');

export const storageSchema = z.object({
  keep: z.enum(KEEP_MODES).default('all'),
  quietHours: whole(STORAGE_RANGE.quietHours).default(24),
  days: whole(STORAGE_RANGE.days).default(0),
  localDays: whole(STORAGE_RANGE.localDays).default(30),
  mask: z.boolean().default(false),
});
export type BotStorage = z.infer<typeof storageSchema>;

export const DEFAULT_STORAGE: BotStorage = storageSchema.parse({});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface StoragePlan {
  forgetQuiet: number | null;
  forgetOlder: number | null;
  moveOut: number | null;
}

export function storagePlan(storage: BotStorage, own: boolean, now: number): StoragePlan {
  if (storage.keep === 'needed') return { forgetQuiet: now - storage.quietHours * HOUR_MS, forgetOlder: null, moveOut: null };
  const local = own && (!storage.days || storage.localDays < storage.days);
  return { forgetQuiet: null, forgetOlder: storage.days ? now - storage.days * DAY_MS : null, moveOut: local ? now - storage.localDays * DAY_MS : null };
}

export function keepsLess(before: BotStorage, after: BotStorage): boolean {
  if (after.keep === 'needed') return before.keep !== 'needed' || after.quietHours < before.quietHours;
  if (before.keep === 'needed' || !after.days) return false;
  return !before.days || after.days < before.days;
}

/** What the audit log says about a setting: only the numbers that count with it. */
export const storageTold = ({ keep, days, quietHours, localDays, mask }: BotStorage) => ({ keep, ...(keep === 'all' ? { days, localDays } : { quietHours }), mask });

export const LEAVINGS = ['bring', 'delete', 'leave'] as const;
export type Leaving = (typeof LEAVINGS)[number];

export const botStorageSchema = z.object({ storage: storageSchema, storeId: z.string().trim().min(1).max(64).nullable().default(null), leaving: z.enum(LEAVINGS).default('bring') });
export type BotStorageForm = z.input<typeof botStorageSchema>;
export type BotStorageInput = z.infer<typeof botStorageSchema>;
