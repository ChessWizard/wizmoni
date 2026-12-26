import { z } from 'zod';
import type { ResourceKind } from '@/core/resources/kinds';

export const VOLUME_KEYS = ['api.request_rate', 'px.request_rate', 'worker.ack_rate', 'worker.arrival_rate', 'total.pub_rate', 'ch.inserted_rows_rate'] as const;
export type VolumeKey = (typeof VOLUME_KEYS)[number];

const VOLUME_KINDS: Record<VolumeKey, readonly ResourceKind[]> = {
  'api.request_rate': ['api', 'webapp'],
  'px.request_rate': ['proxy'],
  'worker.ack_rate': ['worker'],
  'worker.arrival_rate': ['worker'],
  'total.pub_rate': ['nats'],
  'ch.inserted_rows_rate': ['clickhouse'],
};

export function volumeKeysFor(kind: ResourceKind): VolumeKey[] {
  return VOLUME_KEYS.filter((key) => VOLUME_KINDS[key].includes(kind));
}

const scanSchema = z.object({
  at: z.number(),
  accounts: z.array(z.string()).default([]),
  errors: z.array(z.object({ account: z.string(), message: z.string() })).default([]),
  found: z.number().default(0),
});
export type SavingsScan = z.output<typeof scanSchema>;

export const volumeSchema = z.object({ resourceId: z.string().min(1).max(64), key: z.enum(VOLUME_KEYS) });
export type VolumeSource = z.output<typeof volumeSchema>;

const settingsSchema = z.object({
  volume: volumeSchema.nullable().catch(null).default(null),
  anomalyAlerts: z.boolean().catch(true).default(true),
  idleDays: z.number().int().min(1).max(90).catch(7).default(7),
  lastScan: scanSchema.nullable().catch(null).default(null),
});
export type CostSettings = z.output<typeof settingsSchema>;

export const costSettingsInput = z.object({
  volume: volumeSchema.nullable(),
  anomalyAlerts: z.boolean(),
  idleDays: z.number().int().min(1, 'costs.settings.error.idleDays').max(90, 'costs.settings.error.idleDays'),
});
export type CostSettingsInput = z.input<typeof costSettingsInput>;

export function readCostSettings(value: unknown): CostSettings {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return settingsSchema.parse(source);
}
