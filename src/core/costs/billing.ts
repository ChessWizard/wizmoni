import { z } from 'zod';

export const BILLING_TABLE_PATTERN = /^(?:[a-z][a-z0-9.-]*:)?[a-z][a-z0-9-]{4,61}[a-z0-9]\.[A-Za-z0-9_]{1,1024}\.(gcp_billing_export_(?:resource_)?v1_[A-Za-z0-9_]+)$/;

export const billingSourceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  credentialId: z.string().min(1).max(64),
  table: z.string().trim().regex(BILLING_TABLE_PATTERN, 'costs.error.table'),
  jobProject: z
    .string()
    .trim()
    .regex(/^(?:[a-z][a-z0-9.-]*:)?[a-z][a-z0-9-]{4,61}[a-z0-9]$/, 'costs.error.jobProject'),
  location: z.string().trim().max(40).optional().default(''),
  projects: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  timeZone: z.string().trim().min(1).max(60).default('America/Los_Angeles'),
  backfillDays: z.number().int().min(7).max(400).default(90),
  maxGb: z.number().min(1).max(10_000).default(50),
  enabled: z.boolean().default(true),
});
export type BillingSourceInput = z.input<typeof billingSourceSchema>;
export type BillingSourceConfig = Omit<z.output<typeof billingSourceSchema>, 'name' | 'credentialId' | 'enabled'>;

export function isDetailedExport(table: string): boolean {
  return /\.gcp_billing_export_resource_v1_/.test(table);
}

export function quoteTable(table: string): string {
  if (!BILLING_TABLE_PATTERN.test(table)) throw new Error('costs.error.table');
  return `\`${table}\``;
}

export function billingSql(table: string, usePartition: boolean): string {
  const detailed = isDetailedExport(table);
  const resourceName = detailed ? 'IFNULL(resource.name, \'\')' : "''";
  const globalName = detailed ? 'IFNULL(resource.global_name, \'\')' : "''";
  return [
    'SELECT',
    '  FORMAT_DATE(\'%F\', DATE(usage_start_time, @tz)) AS day,',
    "  IFNULL(project.id, '') AS account,",
    "  IFNULL(service.description, '') AS service,",
    "  IFNULL(sku.description, '') AS sku,",
    `  ${resourceName} AS resource_name,`,
    `  ${globalName} AS global_name,`,
    "  IFNULL(location.region, IFNULL(location.location, '')) AS region,",
    '  currency,',
    '  SUM(cost) AS cost,',
    '  SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) AS c), 0)) AS credits,',
    '  SUM(usage.amount_in_pricing_units) AS usage_amount,',
    '  usage.pricing_unit AS unit',
    `FROM ${quoteTable(table)}`,
    'WHERE usage_start_time >= TIMESTAMP(@from_day, @tz)',
    '  AND usage_start_time < TIMESTAMP(@to_day, @tz)',
    usePartition ? '  AND _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP(@from_day), INTERVAL 1 DAY)' : null,
    '  AND (ARRAY_LENGTH(@projects) = 0 OR project.id IN UNNEST(@projects))',
    'GROUP BY day, account, service, sku, resource_name, global_name, region, currency, unit',
    'HAVING ABS(cost) > 0 OR ABS(credits) > 0',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export function partitionMissing(message: string): boolean {
  return /_PARTITIONTIME/i.test(message) && /unrecognized|not found|cannot/i.test(message);
}

export interface BillingLine {
  day: string;
  account: string;
  service: string;
  sku: string;
  resourceName: string;
  globalName: string;
  region: string;
  currency: string;
  cost: number;
  credits: number;
  usage: number | null;
  unit: string | null;
}

export function billingLine(row: Record<string, string | null>): BillingLine | null {
  if (!row.day || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) return null;
  const number = (value: string | null) => (value === null || value === '' ? null : Number(value));
  return {
    day: row.day,
    account: row.account ?? '',
    service: row.service ?? '',
    sku: row.sku ?? '',
    resourceName: row.resource_name ?? '',
    globalName: row.global_name ?? '',
    region: row.region ?? '',
    currency: row.currency ?? 'USD',
    cost: number(row.cost) ?? 0,
    credits: number(row.credits) ?? 0,
    usage: number(row.usage_amount),
    unit: row.unit ?? null,
  };
}

export const SYNC_EVERY_MS = 6 * 3_600_000;
export const FULL_EVERY_MS = 24 * 3_600_000;
export const RECENT_DAYS = 7;
