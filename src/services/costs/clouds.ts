import type { BillingLine } from '@/core/costs/billing';
import type { CostTable, ExplorerAsk, ExplorerConfig, ExplorerPage, ManagementConfig } from '@/core/costs/clouds';
import { SERVICE_PREFIX, explorerLines, explorerQuery, managementLines, managementQuery, withDetail } from '@/core/costs/clouds';
import { addDays, dayAt, dayKey } from '@/core/costs/query';
import { AZURE_API } from '@/core/azure/places';
import { describeError } from '@/core/format/errors';
import { awsIdentity, awsJson } from '@/services/aws/client';
import { azureAccess } from '@/services/azure/auth';
import { AzureError, azureCall } from '@/services/azure/client';
import { prisma } from '@/services/db/client';

export interface CloudCosts {
  lines: BillingLine[];
  /** The bill was read, but not everything that was asked for. */
  warning: string | null;
}

const PAGES = 60;
const RESOURCE_DAYS = 14;
const CHUNK_DAYS = 31;
const HOME = '';

async function explorer(credentialId: string | null, ask: ExplorerAsk): Promise<ExplorerPage[]> {
  const pages: ExplorerPage[] = [];
  const action = ask.by === 'resource' ? 'GetCostAndUsageWithResources' : 'GetCostAndUsage';
  let next: string | undefined;
  do {
    const page: ExplorerPage = await awsJson<ExplorerPage>({ credentialId, region: HOME }, 'billing', action, { ...explorerQuery(ask), NextPageToken: next }, 60_000);
    pages.push(page);
    next = page.NextPageToken;
  } while (next && pages.length < PAGES);
  return pages;
}

/** Costs per resource reach back only two weeks; what was read of earlier days is taken from wizmoni's own store. */
async function storedDetail(sourceId: string, from: string, before: string): Promise<BillingLine[]> {
  if (from >= before) return [];
  const rows = await prisma.costLine.findMany({ where: { sourceId, day: { gte: new Date(dayAt(from)), lt: new Date(dayAt(before)) }, NOT: { globalName: { startsWith: SERVICE_PREFIX } } } });
  return rows.filter((row) => row.globalName !== '').map(({ day, account, service, sku, resourceName, globalName, region, currency, cost, credits, usage, unit }) => ({ day: dayKey(day.getTime()), account, service, sku, resourceName, globalName, region, currency, cost, credits, usage, unit }));
}

export async function explorerCosts(source: { id: string; credentialId: string | null }, config: ExplorerConfig, window: { from: string; to: string }, today: string): Promise<CloudCosts> {
  const own = config.accounts.length ? '' : (await awsIdentity({ credentialId: source.credentialId, region: HOME })).account;
  const recent = addDays(today, 1 - RESOURCE_DAYS);
  const lines: BillingLine[] = [];
  let warning: string | null = null;
  for (const account of config.accounts.length ? config.accounts : ['']) {
    const ask = { from: window.from, toExclusive: addDays(window.to, 1), account, tag: config.tag, amortized: config.amortized };
    const read = async (over: Pick<ExplorerAsk, 'by'> & Partial<ExplorerAsk>) => {
      const whole: ExplorerAsk = { ...ask, ...over };
      return explorerLines(await explorer(source.credentialId, whole), whole, account || own);
    };
    const used = await read({ by: 'usage' });
    const credits = await read({ by: 'usage', credits: true });
    let detail: BillingLine[] = [];
    try {
      if (config.detail === 'tag') detail = await read({ by: 'tag' });
      if (config.detail === 'resource') detail = await read({ by: 'resource', from: window.from > recent ? window.from : recent });
    } catch (error) {
      warning = describeError(error);
    }
    if (config.detail === 'resource') detail.push(...(await storedDetail(source.id, window.from, recent)).filter((line) => line.account === (account || own)));
    lines.push(...withDetail(used, detail), ...credits);
  }
  return { lines, warning };
}

async function management(credentialId: string | null, subscription: string, from: string, to: string, amortized: boolean, full: boolean): Promise<CostTable[]> {
  const pages: CostTable[] = [];
  let at: string | null | undefined = `/subscriptions/${subscription}/providers/Microsoft.CostManagement/query`;
  while (at && pages.length < PAGES) {
    const page: CostTable = await azureCall<CostTable>(credentialId, at, { method: 'POST', version: AZURE_API.cost, body: managementQuery(from, to, amortized, full), timeoutMs: 60_000, patienceMs: 60_000 });
    pages.push(page);
    at = page.properties?.nextLink;
  }
  return pages;
}

const tooManyGroups = (error: unknown): boolean => error instanceof AzureError && error.status === 400 && /group/i.test(error.message);

export async function managementCosts(credentialId: string | null, config: ManagementConfig, window: { from: string; to: string }): Promise<CloudCosts> {
  const own = config.subscriptions.length ? '' : (await azureAccess(credentialId)).subscription;
  const subscriptions = config.subscriptions.length ? config.subscriptions : own ? [own] : [];
  if (!subscriptions.length) throw new Error('Enter a subscription: the connection does not name one.');
  const lines: BillingLine[] = [];
  let full = true;
  for (const subscription of subscriptions) {
    for (let from = window.from; from <= window.to; from = addDays(from, CHUNK_DAYS)) {
      const last = addDays(from, CHUNK_DAYS - 1);
      const to = last < window.to ? last : window.to;
      const pages = await management(credentialId, subscription, from, to, config.amortized, full).catch((error: unknown) => {
        if (!full || !tooManyGroups(error)) throw error;
        full = false;
        return management(credentialId, subscription, from, to, config.amortized, full);
      });
      lines.push(...managementLines(pages, subscription));
    }
  }
  return { lines, warning: null };
}
