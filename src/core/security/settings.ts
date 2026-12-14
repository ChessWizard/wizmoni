import { z } from 'zod';

export const scanErrorSchema = z.object({ account: z.string(), error: z.string() });

export const securityScanSchema = z.object({
  at: z.number(),
  found: z.number().int(),
  accounts: z.number().int(),
  errors: z.array(scanErrorSchema).default([]),
});
export type SecurityScan = z.infer<typeof securityScanSchema>;

export const securitySettingsSchema = z
  .object({
    keyRotationDays: z.number().int().min(7).max(730).default(90),
    secretRotationDays: z.number().int().min(7).max(1095).default(180),
    warnDays: z.number().int().min(1).max(120).default(21),
    critDays: z.number().int().min(0).max(60).default(7),
    exposureScan: z.boolean().default(true),
    lastScan: securityScanSchema.nullable().default(null),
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
  const base = securitySettingsSchema.safeParse({});
  if (!base.success) throw new Error('security settings defaults are invalid');
  const lastScan = securityScanSchema.safeParse((value as { lastScan?: unknown } | null)?.lastScan);
  return { ...base.data, lastScan: lastScan.success ? lastScan.data : null };
}
