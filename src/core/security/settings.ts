import { z } from 'zod';
import { readLeniently } from '../format/stored';
import { parseRange } from '../net/cidr';
import { SEVERITIES } from '../rules/types';
import { ATTACK_TYPES, DEFAULT_LIMITS } from './attacks';
import { blockingSchema } from './blocks';

export const scanErrorSchema = z.object({ account: z.string(), error: z.string() });

export const securityScanSchema = z.object({
  at: z.number(),
  found: z.number().int(),
  accounts: z.number().int(),
  errors: z.array(scanErrorSchema).default([]),
});
export type SecurityScan = z.infer<typeof securityScanSchema>;

const bounded = (min: number, max: number, fallback: number) => z.number().int().min(min, 'security.watch.error.limit').max(max, 'security.watch.error.limit').default(fallback);

export const watchSchema = z.object({
  enabled: z.boolean().default(true),
  everyMin: bounded(1, 60, 5),
  minSeverity: z.enum(SEVERITIES).default('WARN'),
  channelIds: z.array(z.string().min(1).max(60)).max(50).default([]),
  allow: z
    .array(
      z
        .string()
        .trim()
        .max(60)
        .refine((value) => parseRange(value) !== null, 'security.watch.error.address'),
    )
    .max(500)
    .default([]),
  off: z.array(z.enum(ATTACK_TYPES)).default([]),
  leftOut: z.array(z.string().min(1).max(60)).max(500).default([]),
  limits: z
    .object({
      loginFailures: bounded(5, 10_000, DEFAULT_LIMITS.loginFailures),
      spreadFailures: bounded(10, 100_000, DEFAULT_LIMITS.spreadFailures),
      floodPerMinute: bounded(30, 1_000_000, DEFAULT_LIMITS.floodPerMinute),
      missingRoutes: bounded(5, 10_000, DEFAULT_LIMITS.missingRoutes),
      botShare: bounded(1, 100, DEFAULT_LIMITS.botShare),
    })
    .default(DEFAULT_LIMITS),
});
export type WatchSettings = z.output<typeof watchSchema>;

export const acceptedRiskSchema = z.object({
  resourceId: z.string().max(60).nullable(),
  check: z.string().max(200),
  severity: z.enum(SEVERITIES).default('CRIT'),
  by: z.string().max(200).default(''),
  at: z.number(),
  until: z.number().nullable().default(null),
  note: z.string().max(500).default(''),
});
export type AcceptedRisk = z.output<typeof acceptedRiskSchema>;

export const KEEP_DAYS = [30, 90, 180, 365, 730] as const;

const WATCH_DEFAULT = watchSchema.parse({});
const BLOCKING_DEFAULT = blockingSchema.parse({});

export const securitySettingsSchema = z
  .object({
    keyRotationDays: z.number().int().min(7).max(730).default(90),
    secretRotationDays: z.number().int().min(7).max(1095).default(180),
    warnDays: z.number().int().min(1).max(120).default(21),
    critDays: z.number().int().min(0).max(60).default(7),
    exposureScan: z.boolean().default(true),
    lastScan: securityScanSchema.nullable().default(null),
    watch: watchSchema.default(WATCH_DEFAULT),
    blocking: blockingSchema.default(BLOCKING_DEFAULT),
    keepDays: z.number().int().min(7).max(1825).default(180),
    seeded: z.boolean().default(false),
    accepted: z.array(acceptedRiskSchema).default([]),
    watchedAt: z.number().nullable().default(null),
  })
  .refine((value) => value.critDays < value.warnDays, { message: 'security.settings.error.days', path: ['critDays'] });
export type SecuritySettings = z.infer<typeof securitySettingsSchema>;

export const securitySettingsInputSchema = z
  .object({
    keyRotationDays: z.coerce.number().int('security.settings.error.keyDays').min(7, 'security.settings.error.keyDays').max(730, 'security.settings.error.keyDays'),
    secretRotationDays: z.coerce.number().int('security.settings.error.secretDays').min(7, 'security.settings.error.secretDays').max(1095, 'security.settings.error.secretDays'),
    warnDays: z.coerce.number().int('security.settings.error.warnDays').min(1, 'security.settings.error.warnDays').max(120, 'security.settings.error.warnDays'),
    critDays: z.coerce.number().int('security.settings.error.critDays').min(0, 'security.settings.error.critDays').max(60, 'security.settings.error.critDays'),
    exposureScan: z.boolean(),
  })
  .refine((value) => value.critDays < value.warnDays, { message: 'security.settings.error.days', path: ['critDays'] });
export type SecuritySettingsInput = z.infer<typeof securitySettingsInputSchema>;

export function readSecuritySettings(value: unknown): SecuritySettings {
  const parsed = securitySettingsSchema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  const stored: Record<string, unknown> = { ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) };
  if (Number(stored.critDays) >= Number(stored.warnDays)) {
    delete stored.critDays;
    delete stored.warnDays;
  }
  return readLeniently(securitySettingsSchema, { ...stored, watch: readLeniently(watchSchema, stored.watch), blocking: readLeniently(blockingSchema, stored.blocking) });
}
