import { describeError } from '@/core/format/errors';
import { hostAbilities, hostOf } from '@/core/hosts/target';
import type { AccessHit } from '@/core/web/access-log';
import { parseAccessLog } from '@/core/web/access-log';
import { readLogs } from '@/services/logs/read';
import type { ResourceRecord } from '@/services/resources/repo';

export interface WebLog {
  from: number;
  to: number;
  hits: AccessHit[];
  lines: number;
  unread: number;
  truncated: boolean;
  origin: string;
  error: string | null;
}

export const LINES_MAX = 5_000;

/** How long a line takes until it can be read, on the hosts whose log is counted at every reading. */
const LINE_DELAY_MS: Record<string, number> = { docker: 0, kubernetes: 0, aws_ecs: 30_000, azure_container_app: 300_000 };

export const lineDelay = (host: string): number | null => LINE_DELAY_MS[host] ?? null;

export function webLogReadable(resource: Pick<ResourceRecord, 'kind' | 'config'>): boolean {
  return hostAbilities(hostOf(resource.kind, resource.config)).logs !== null;
}

export async function readWebLog(resource: ResourceRecord, input: { from: number; to: number; limit?: number; text?: string }): Promise<WebLog> {
  const limit = Math.min(LINES_MAX, input.limit ?? LINES_MAX);
  const empty: WebLog = { from: input.from, to: input.to, hits: [], lines: 0, unread: 0, truncated: false, origin: '', error: null };
  if (!webLogReadable(resource)) return { ...empty, error: 'weblog.error.noLogs' };
  try {
    const page = await readLogs(resource, { from: input.from, to: input.to, level: 'all', text: input.text ?? '', source: '', limit });
    const { hits, unread } = parseAccessLog(page.entries);
    return { from: input.from, to: input.to, hits: hits.filter((hit) => hit.at >= input.from - 60_000 && hit.at <= input.to + 60_000), lines: page.entries.length, unread, truncated: page.truncated, origin: page.origin, error: page.entries.length ? null : (page.notes[0]?.error ?? null) };
  } catch (error) {
    return { ...empty, error: describeError(error) };
  }
}

const WINDOW_MAX_MS = 5 * 60_000;
const store = globalThis as typeof globalThis & { __wizmoniWebLogAt?: Map<string, number> };
const lastRead = store.__wizmoniWebLogAt ?? new Map<string, number>();
store.__wizmoniWebLogAt = lastRead;

export function nextLogWindow(resourceId: string, now: number, intervalSec: number): { from: number; to: number } {
  const last = lastRead.get(resourceId);
  const from = last !== undefined && now - last <= WINDOW_MAX_MS && last < now ? last : now - Math.min(WINDOW_MAX_MS, Math.max(60, intervalSec) * 1000);
  return { from, to: now };
}

export function noteLogWindow(resourceId: string, to: number): void {
  lastRead.set(resourceId, to);
}
