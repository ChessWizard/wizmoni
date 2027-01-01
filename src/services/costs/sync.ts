import type { BillingSourceConfig } from '@/core/costs/billing';
import type { BillingLine } from '@/core/costs/billing';
import { billingLine, billingSql, FULL_EVERY_MS, partitionMissing, RECENT_DAYS } from '@/core/costs/billing';
import type { CostSourceKind, ExplorerConfig, ManagementConfig } from '@/core/costs/clouds';
import { COST_SOURCE_KINDS, SOURCE_WAIT } from '@/core/costs/clouds';
import { addDays, dayAt, dayKey, monthStart } from '@/core/costs/query';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';
import type { BqParam } from '@/services/gcp/bigquery';
import { bigQuery } from '@/services/gcp/bigquery';
import { explorerCosts, managementCosts } from './clouds';

export interface SyncOutcome {
  sourceId: string;
  lines: number;
  from: string;
  to: string;
  bytes: number;
  error: string | null;
}

const running = new Set<string>();

function params(config: BillingSourceConfig, from: string, toExclusive: string): BqParam[] {
  return [
    { name: 'tz', type: 'STRING', value: config.timeZone },
    { name: 'from_day', type: 'STRING', value: from },
    { name: 'to_day', type: 'STRING', value: toExclusive },
    { name: 'projects', type: 'ARRAY', values: config.projects },
  ];
}

async function runQuery(credentialId: string | null, config: BillingSourceConfig, from: string, toExclusive: string, dryRun: boolean) {
  const options = { location: config.location || undefined, maxBytes: config.maxGb * 1024 ** 3, dryRun, timeoutMs: 180_000 };
  try {
    return await bigQuery(credentialId, config.jobProject, billingSql(config.table, true), params(config, from, toExclusive), options);
  } catch (error) {
    if (!partitionMissing(describeError(error))) throw error;
    return bigQuery(credentialId, config.jobProject, billingSql(config.table, false), params(config, from, toExclusive), options);
  }
}

export async function testBillingSource(credentialId: string, config: BillingSourceConfig): Promise<{ bytes: number }> {
  const today = dayKey(Date.now());
  const result = await runQuery(credentialId, config, addDays(today, -config.backfillDays), addDays(today, 1), true);
  return { bytes: result.bytesProcessed };
}

interface SyncWindow {
  from: string;
  to: string;
  full: boolean;
}

interface SourceReading {
  lines: BillingLine[];
  bytes: number | null;
  warning: string | null;
}

type StoredSource = { id: string; credentialId: string | null; config: unknown };

const READERS: Record<CostSourceKind, (source: StoredSource, window: SyncWindow, now: number) => Promise<SourceReading>> = {
  'gcp-billing-export': async (source, window) => {
    const result = await runQuery(source.credentialId, source.config as BillingSourceConfig, window.from, addDays(window.to, 1), false);
    return { lines: result.rows.flatMap((row) => billingLine(row) ?? []), bytes: result.bytesBilled || result.bytesProcessed, warning: null };
  },
  'aws-cost-explorer': async (source, window, now) => ({ ...(await explorerCosts(source, source.config as ExplorerConfig, window, dayKey(now))), bytes: null }),
  'azure-cost-management': async (source, window) => ({ ...(await managementCosts(source.credentialId, source.config as ManagementConfig, window)), bytes: null }),
};

/** One day of a source, to see whether it can be read and what it says. */
export async function testCloudCosts(kind: Exclude<CostSourceKind, 'gcp-billing-export'>, credentialId: string, config: ExplorerConfig | ManagementConfig, now = Date.now()): Promise<{ day: string; total: number; currency: string; warning: string | null }> {
  const day = addDays(dayKey(now), -2);
  const { lines, warning } = await READERS[kind]({ id: 'test', credentialId, config }, { from: day, to: day, full: false }, now);
  return { day, total: lines.reduce((sum, line) => sum + line.cost + line.credits, 0), currency: lines[0]?.currency ?? '', warning };
}

/** Cost Explorer asks the same price for a week as for two months, and moves fees of a whole month to its first day. */
function windowOf(kind: CostSourceKind, source: Parameters<typeof syncWindow>[0], now: number, force: Parameters<typeof syncWindow>[2]): SyncWindow {
  const early = kind === 'aws-cost-explorer' && source.lastFullAt && force !== 'full';
  return early ? syncWindow({ ...source, lastFullAt: new Date(0) }, now, 'auto') : syncWindow(source, now, force);
}

export function syncWindow(source: { lastSyncAt: Date | null; lastFullAt: Date | null; config: { backfillDays: number } }, now: number, force: 'auto' | 'recent' | 'full'): SyncWindow {
  const today = dayKey(now);
  const backfillFrom = addDays(today, -source.config.backfillDays);
  if (!source.lastFullAt || force === 'full') return { from: backfillFrom, to: today, full: true };
  if (force === 'auto' && now - source.lastFullAt.getTime() >= FULL_EVERY_MS) {
    const previousMonth = monthStart(addDays(monthStart(today), -1));
    return { from: previousMonth > backfillFrom ? previousMonth : backfillFrom, to: today, full: true };
  }
  return { from: addDays(today, -RECENT_DAYS), to: today, full: false };
}

export async function syncCostSource(sourceId: string, force: 'auto' | 'recent' | 'full' = 'auto', now = Date.now()): Promise<SyncOutcome | null> {
  if (running.has(sourceId)) return null;
  const source = await prisma.costSource.findUnique({ where: { id: sourceId } });
  const kind = COST_SOURCE_KINDS.find((item) => item === source?.kind);
  if (!source || !kind) return null;
  running.add(sourceId);
  const window = windowOf(kind, { lastSyncAt: source.lastSyncAt, lastFullAt: source.lastFullAt, config: source.config as unknown as { backfillDays: number } }, now, force);
  try {
    const { lines, bytes, warning } = await READERS[kind](source, window, now);
    await prisma.$transaction([
      prisma.costLine.deleteMany({ where: { sourceId, day: { gte: new Date(dayAt(window.from)), lte: new Date(dayAt(window.to)) } } }),
      prisma.costLine.createMany({
        data: lines.map((line) => ({
          projectId: source.projectId,
          sourceId,
          day: new Date(dayAt(line.day)),
          account: line.account,
          service: line.service,
          sku: line.sku,
          resourceName: line.resourceName,
          globalName: line.globalName,
          region: line.region,
          currency: line.currency,
          cost: line.cost,
          credits: line.credits,
          usage: line.usage,
          unit: line.unit,
        })),
      }),
      prisma.costSource.update({
        where: { id: sourceId },
        data: { lastSyncAt: new Date(now), lastError: warning?.slice(0, 2000) ?? null, lastBytes: bytes === null ? null : BigInt(Math.round(bytes)), ...(window.full ? { lastFullAt: new Date(now) } : {}) },
      }),
    ]);
    return { sourceId, lines: lines.length, from: window.from, to: window.to, bytes: bytes ?? 0, error: warning };
  } catch (error) {
    const message = describeError(error);
    await prisma.costSource.update({ where: { id: sourceId }, data: { lastSyncAt: new Date(now), lastError: message.slice(0, 2000) } });
    return { sourceId, lines: 0, from: window.from, to: window.to, bytes: 0, error: message };
  } finally {
    running.delete(sourceId);
  }
}

export async function costTick(now = Date.now()): Promise<void> {
  const sources = await prisma.costSource.findMany({ where: { enabled: true, kind: { in: [...COST_SOURCE_KINDS] } }, select: { id: true, kind: true, lastSyncAt: true, lastFullAt: true, lastError: true } });
  for (const source of sources) {
    const age = source.lastSyncAt ? now - source.lastSyncAt.getTime() : Number.POSITIVE_INFINITY;
    const wait = SOURCE_WAIT[source.kind as CostSourceKind];
    const unread = source.lastError !== null && source.lastFullAt?.getTime() !== source.lastSyncAt?.getTime();
    const due = age >= (unread ? wait.failed : wait.ok);
    if (due) await syncCostSource(source.id, 'auto', now);
  }
}
