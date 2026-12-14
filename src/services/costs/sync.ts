import type { BillingSourceConfig } from '@/core/costs/billing';
import { billingLine, billingSql, FULL_EVERY_MS, partitionMissing, RECENT_DAYS, SYNC_EVERY_MS } from '@/core/costs/billing';
import { addDays, dayAt, dayKey, monthStart } from '@/core/costs/query';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';
import type { BqParam } from '@/services/gcp/bigquery';
import { bigQuery } from '@/services/gcp/bigquery';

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

export function syncWindow(source: { lastSyncAt: Date | null; lastFullAt: Date | null; config: BillingSourceConfig }, now: number, force: 'auto' | 'recent' | 'full'): { from: string; to: string; full: boolean } {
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
  if (!source || source.kind !== 'gcp-billing-export') return null;
  running.add(sourceId);
  const config = source.config as unknown as BillingSourceConfig;
  const window = syncWindow({ lastSyncAt: source.lastSyncAt, lastFullAt: source.lastFullAt, config }, now, force);
  try {
    const result = await runQuery(source.credentialId, config, window.from, addDays(window.to, 1), false);
    const lines = result.rows.map(billingLine).filter((line): line is NonNullable<typeof line> => line !== null);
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
        data: { lastSyncAt: new Date(now), lastError: null, lastBytes: BigInt(Math.round(result.bytesBilled || result.bytesProcessed)), ...(window.full ? { lastFullAt: new Date(now) } : {}) },
      }),
    ]);
    return { sourceId, lines: lines.length, from: window.from, to: window.to, bytes: result.bytesBilled || result.bytesProcessed, error: null };
  } catch (error) {
    const message = describeError(error);
    await prisma.costSource.update({ where: { id: sourceId }, data: { lastSyncAt: new Date(now), lastError: message.slice(0, 2000) } });
    return { sourceId, lines: 0, from: window.from, to: window.to, bytes: 0, error: message };
  } finally {
    running.delete(sourceId);
  }
}

export async function costTick(now = Date.now()): Promise<void> {
  const sources = await prisma.costSource.findMany({ where: { enabled: true, kind: 'gcp-billing-export' }, select: { id: true, lastSyncAt: true, lastError: true } });
  for (const source of sources) {
    const age = source.lastSyncAt ? now - source.lastSyncAt.getTime() : Number.POSITIVE_INFINITY;
    const due = source.lastError ? age >= 3_600_000 : age >= SYNC_EVERY_MS;
    if (due) await syncCostSource(source.id, 'auto', now);
  }
}
