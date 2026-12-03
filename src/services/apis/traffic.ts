import type { HttpTraffic } from '@/core/apis/derive';
import type { ApiConfig } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { cloudRunTraffic } from '@/services/gcp/monitoring';

/** The platform counts requests per minute, so a reading is kept this long and collections in between reuse it. */
const TRAFFIC_TTL_MS = 55_000;

const store = globalThis as typeof globalThis & { __wizmoniTraffic?: Map<string, { at: number; key: string; traffic: HttpTraffic }> };
const cache = store.__wizmoniTraffic ?? new Map();
store.__wizmoniTraffic = cache;

/** Requests, errors and latency where the platform measures them; elsewhere nothing, with no error. */
export async function apiTraffic(resourceId: string, config: ApiConfig, credentialId: string | null): Promise<{ traffic: HttpTraffic | null; error: string | null }> {
  if (config.platform !== 'cloud_run_service') return { traffic: null, error: null };
  const key = `${credentialId ?? ''}|${config.cloudRun.project}|${config.cloudRun.region}|${config.cloudRun.name}`;
  const cached = cache.get(resourceId);
  if (cached && cached.key === key && Date.now() - cached.at < TRAFFIC_TTL_MS) return { traffic: cached.traffic, error: null };
  try {
    const traffic = await cloudRunTraffic(credentialId, config.cloudRun);
    cache.set(resourceId, { at: Date.now(), key, traffic });
    return { traffic, error: null };
  } catch (error) {
    cache.delete(resourceId);
    return { traffic: null, error: describeError(error) };
  }
}
