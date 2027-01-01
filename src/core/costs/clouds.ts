import { z } from 'zod';
import { AWS_ACCOUNT, readArn } from '@/core/aws/places';
import { AZURE_ID } from '@/core/azure/places';
import type { CloudId } from '@/core/providers/registry';
import type { BillingLine } from './billing';
import { billingSourceSchema } from './billing';

export const COST_SOURCE_KINDS = ['gcp-billing-export', 'aws-cost-explorer', 'azure-cost-management'] as const;
export type CostSourceKind = (typeof COST_SOURCE_KINDS)[number];

export const SOURCE_CLOUD: Record<CostSourceKind, CloudId> = { 'gcp-billing-export': 'gcp', 'aws-cost-explorer': 'aws', 'azure-cost-management': 'azure' };

const HOUR = 3_600_000;

/** How long to wait after a reading that went well and after one that did not. AWS bills every request and has new figures about once a day. */
export const SOURCE_WAIT: Record<CostSourceKind, { ok: number; failed: number }> = {
  'gcp-billing-export': { ok: 6 * HOUR, failed: HOUR },
  'aws-cost-explorer': { ok: 24 * HOUR, failed: 6 * HOUR },
  'azure-cost-management': { ok: 6 * HOUR, failed: HOUR },
};

export const COST_DETAILS = ['service', 'resource', 'tag'] as const;
export type CostDetail = (typeof COST_DETAILS)[number];

const MOST_PLACES = 20;
const shared = {
  name: z.string().trim().min(1).max(80),
  credentialId: z.string().min(1).max(64),
  amortized: z.boolean().default(false),
  backfillDays: z.number().int().min(7).max(395).default(90),
  enabled: z.boolean().default(true),
};

export const explorerSourceSchema = z
  .object({
    ...shared,
    accounts: z.array(z.string().trim().regex(AWS_ACCOUNT, 'costs.error.account')).max(MOST_PLACES).default([]),
    detail: z.enum(COST_DETAILS).default('service'),
    tag: z.string().trim().max(128).default(''),
  })
  .refine((value) => value.detail !== 'tag' || value.tag !== '', { message: 'costs.error.tag', path: ['tag'] });
export type ExplorerConfig = Omit<z.output<typeof explorerSourceSchema>, 'name' | 'credentialId' | 'enabled'>;

export const managementSourceSchema = z.object({ ...shared, subscriptions: z.array(z.string().trim().regex(AZURE_ID, 'costs.error.subscription')).max(MOST_PLACES).default([]) });
export type ManagementConfig = Omit<z.output<typeof managementSourceSchema>, 'name' | 'credentialId' | 'enabled'>;

export const COST_SOURCE_SCHEMAS = { 'gcp-billing-export': billingSourceSchema, 'aws-cost-explorer': explorerSourceSchema, 'azure-cost-management': managementSourceSchema } as const;
export type CostSourceInput = z.input<typeof billingSourceSchema> | z.input<typeof explorerSourceSchema> | z.input<typeof managementSourceSchema>;

const REGIONS: Record<string, string> = {
  USE1: 'us-east-1', USE2: 'us-east-2', USW1: 'us-west-1', USW2: 'us-west-2', CAN1: 'ca-central-1', CAN2: 'ca-west-1', MXC1: 'mx-central-1', SAE1: 'sa-east-1', AFS1: 'af-south-1',
  EU: 'eu-west-1', EUW1: 'eu-west-1', EUW2: 'eu-west-2', EUW3: 'eu-west-3', EUC1: 'eu-central-1', EUC2: 'eu-central-2', EUN1: 'eu-north-1', EUS1: 'eu-south-1', EUS2: 'eu-south-2',
  ILC1: 'il-central-1', MEC1: 'me-central-1', MES1: 'me-south-1',
  APE1: 'ap-east-1', APE2: 'ap-east-2', APN1: 'ap-northeast-1', APN2: 'ap-northeast-2', APN3: 'ap-northeast-3',
  APS1: 'ap-southeast-1', APS2: 'ap-southeast-2', APS3: 'ap-south-1', APS4: 'ap-southeast-3', APS5: 'ap-south-2', APS6: 'ap-southeast-4', APS7: 'ap-southeast-5', APS8: 'ap-southeast-6', APS9: 'ap-southeast-7',
};

/** The region an AWS usage type begins with (`EUC1-BoxUsage:t3.micro`); types without one stay without a region. */
export function usageRegion(usageType: string): string {
  return REGIONS[/^([A-Z]{2,3}\d?)-/.exec(usageType)?.[1] ?? ''] ?? '';
}

interface ExplorerGroup {
  Keys?: string[];
  Metrics?: Record<string, { Amount?: string; Unit?: string }>;
}

export interface ExplorerPage {
  ResultsByTime?: { TimePeriod?: { Start?: string }; Groups?: ExplorerGroup[] }[];
  NextPageToken?: string;
}

export type ExplorerGrouping = 'usage' | 'resource' | 'tag';

const REFUNDS = { Dimensions: { Key: 'RECORD_TYPE', Values: ['Credit', 'Refund'] } };

export interface ExplorerAsk {
  from: string;
  toExclusive: string;
  account: string;
  by: ExplorerGrouping;
  tag: string;
  amortized: boolean;
  credits?: boolean;
}

export function explorerQuery(ask: ExplorerAsk): Record<string, unknown> {
  const second = ask.by === 'tag' ? { Type: 'TAG', Key: ask.tag } : { Type: 'DIMENSION', Key: ask.by === 'usage' ? 'USAGE_TYPE' : 'RESOURCE_ID' };
  const records = ask.credits ? REFUNDS : { Not: REFUNDS };
  return {
    TimePeriod: { Start: ask.from, End: ask.toExclusive },
    Granularity: 'DAILY',
    Metrics: [ask.amortized ? 'AmortizedCost' : 'UnblendedCost', 'UsageQuantity'],
    GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }, second],
    Filter: ask.account ? { And: [{ Dimensions: { Key: 'LINKED_ACCOUNT', Values: [ask.account] } }, records] } : records,
  };
}

export const SERVICE_PREFIX = 'service/';

const lastPart = (id: string): string => id.split(/[:/]/).at(-1) ?? '';

function placeOfLine(ask: Pick<ExplorerAsk, 'by' | 'tag'>, service: string, key: string): Pick<BillingLine, 'resourceName' | 'globalName' | 'region' | 'sku'> | null {
  if (ask.by === 'usage') return { sku: key, resourceName: '', globalName: `${SERVICE_PREFIX}${service}`, region: usageRegion(key) };
  if (ask.by === 'tag') {
    const value = key.slice(key.indexOf('$') + 1);
    return value ? { sku: '', resourceName: value, globalName: `tag/${ask.tag}/${value}`, region: '' } : null;
  }
  if (!key || key === 'NoResourceId') return null;
  return { sku: '', resourceName: lastPart(key), globalName: key, region: readArn(key)?.region ?? '' };
}

const amount = (value: string | undefined): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

export function explorerLines(pages: readonly ExplorerPage[], ask: ExplorerAsk, account: string): BillingLine[] {
  const metric = ask.amortized ? 'AmortizedCost' : 'UnblendedCost';
  return pages.flatMap((page) =>
    (page.ResultsByTime ?? []).flatMap((result) =>
      (result.Groups ?? []).flatMap((group): BillingLine[] => {
        const [service = '', key = ''] = group.Keys ?? [];
        const place = placeOfLine(ask, service, key);
        const cost = amount(group.Metrics?.[metric]?.Amount);
        const day = result.TimePeriod?.Start?.slice(0, 10) ?? '';
        if (!place || !day || cost === 0) return [];
        const usage = group.Metrics?.UsageQuantity;
        const counted = ask.by === 'usage' && !ask.credits && usage?.Unit && usage.Unit !== 'N/A';
        return [{ day, account, service, ...place, currency: group.Metrics?.[metric]?.Unit ?? 'USD', cost: ask.credits ? 0 : cost, credits: ask.credits ? cost : 0, usage: counted ? amount(usage.Amount) : null, unit: counted ? (usage.Unit ?? null) : null }];
      }),
    ),
  );
}

const SMALLEST = 1e-6;
const dayService = (line: BillingLine): string => [line.day, line.account, line.service, line.currency].join('|');

/** Costs known per resource take the place of the same service's lines of that day; what no resource accounts for stays as one line, so the sum is still the bill's. */
export function withDetail(lines: readonly BillingLine[], detail: readonly BillingLine[]): BillingLine[] {
  const named = new Map<string, number>();
  for (const line of detail) named.set(dayService(line), (named.get(dayService(line)) ?? 0) + line.cost);
  const totals = new Map<string, { line: BillingLine; cost: number }>();
  const kept = lines.filter((line) => {
    const key = dayService(line);
    if (line.credits !== 0 || !named.has(key)) return true;
    const total = totals.get(key) ?? { line, cost: 0 };
    total.cost += line.cost;
    totals.set(key, total);
    return false;
  });
  const rest = [...totals].flatMap(([key, { line, cost }]) => (Math.abs(cost - named.get(key)!) < SMALLEST ? [] : [{ ...line, sku: '', region: '', usage: null, unit: null, cost: cost - named.get(key)! }]));
  return [...kept, ...detail, ...rest];
}

export interface CostTable {
  properties?: { columns?: { name?: string; type?: string }[]; rows?: unknown[][]; nextLink?: string | null };
}

const FULL_GROUPS = ['ResourceId', 'ServiceName', 'Meter', 'ResourceLocation'];

/** The documented limit is two groups; Azure's own portal asks for more, so that is tried first. */
export function managementQuery(from: string, to: string, amortized: boolean, full: boolean): Record<string, unknown> {
  return {
    type: amortized ? 'AmortizedCost' : 'ActualCost',
    timeframe: 'Custom',
    timePeriod: { from: `${from}T00:00:00Z`, to: `${to}T23:59:59Z` },
    dataset: { granularity: 'Daily', aggregation: { totalCost: { name: 'Cost', function: 'Sum' } }, grouping: (full ? FULL_GROUPS : FULL_GROUPS.slice(0, 2)).map((name) => ({ type: 'Dimension', name })) },
  };
}

export function managementLines(pages: readonly CostTable[], subscription: string): BillingLine[] {
  return pages.flatMap(({ properties }) => {
    const at = new Map((properties?.columns ?? []).map((column, index) => [(column.name ?? '').toLowerCase(), index]));
    const cost = at.get('cost') ?? at.get('totalcost') ?? at.get('pretaxcost');
    const date = at.get('usagedate');
    if (cost === undefined || date === undefined) return [];
    return (properties?.rows ?? []).flatMap((row): BillingLine[] => {
      const text = (name: string) => {
        const index = at.get(name);
        const value = index === undefined ? '' : String(row[index] ?? '');
        return /^(?:unassigned|n\/a)$/i.test(value) ? '' : value;
      };
      const day = String(row[date] ?? '').replace(/^(\d{4})-?(\d{2})-?(\d{2}).*$/, '$1-$2-$3');
      const value = Number(row[cost]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(value) || value === 0) return [];
      const id = text('resourceid');
      const service = text('servicename');
      return [{ day, account: subscription, service, sku: text('meter'), resourceName: lastPart(id), globalName: id || `${SERVICE_PREFIX}${service}`, region: text('resourcelocation'), currency: text('currency') || 'USD', cost: value, credits: 0, usage: null, unit: null }];
    });
  });
}
