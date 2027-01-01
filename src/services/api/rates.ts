import { prisma } from '@/services/db/client';

export interface RateStore {
  add(key: string, window: Date, count: number): Promise<number>;
}

export interface RateVerdict {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

interface Bucket {
  window: number;
  total: number;
  waiting: number;
  sentAt: number;
}

const databaseStore: RateStore = {
  async add(key, window, count) {
    const row = await prisma.apiRate.upsert({ where: { key_window: { key, window } }, create: { key, window, count }, update: { count: { increment: count } } });
    return row.count;
  },
};

const MAX_BUCKETS = 10_000;

/**
 * Counts requests per window. Every server keeps its own tally and adds it to the shared one in the
 * database about once a second, so many servers hold one limit without a write on every request.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly store: RateStore = databaseStore,
    private readonly every = 1_000,
  ) {}

  async hit(key: string, limit: number, windowMs = 60_000, now = Date.now()): Promise<RateVerdict> {
    const window = Math.floor(now / windowMs) * windowMs;
    const resetAt = window + windowMs;
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.window !== window) {
      if (this.buckets.size >= MAX_BUCKETS) this.buckets.clear();
      bucket = { window, total: 0, waiting: 0, sentAt: 0 };
      this.buckets.set(key, bucket);
    }
    if (bucket.total >= limit) return { allowed: false, limit, remaining: 0, resetAt };
    bucket.waiting += 1;
    if (now - bucket.sentAt >= this.every || bucket.total + bucket.waiting >= limit) await this.send(key, bucket, now);
    const used = bucket.total + bucket.waiting;
    return { allowed: used <= limit, limit, remaining: Math.max(0, limit - used), resetAt };
  }

  private async send(key: string, bucket: Bucket, now: number): Promise<void> {
    const count = bucket.waiting;
    bucket.waiting = 0;
    bucket.total += count;
    bucket.sentAt = now;
    try {
      bucket.total = Math.max(bucket.total, await this.store.add(key, new Date(bucket.window), count));
    } catch {
      bucket.sentAt = now;
    }
  }
}

export async function pruneRates(now = Date.now()): Promise<number> {
  const { count } = await prisma.apiRate.deleteMany({ where: { window: { lt: new Date(now - 2 * 86_400_000) } } });
  return count;
}
