import { z } from 'zod';
import { apiUrl } from './address';

const KEEP_MS = 60_000;
const ASK_MS = 1_500;

const health = z.object({ ok: z.literal(true), version: z.string() });

let found: { address: string; until: number } | null = null;

async function answers(address: string): Promise<boolean> {
  try {
    const response = await fetch(`${address}/health`, { signal: AbortSignal.timeout(ASK_MS), redirect: 'error', cache: 'no-store' });
    return response.ok && health.safeParse(await response.json()).success;
  } catch {
    return false;
  }
}

/** Where the console itself reaches the API server: beside it in the same container, or at its public address. */
export async function reachApi(now = Date.now()): Promise<string | null> {
  if (found && found.until > now) return found.address;
  found = null;
  const places = [`http://127.0.0.1:${Number(process.env.WIZMONI_API_PORT) || 3201}`, apiUrl()].filter((place): place is string => Boolean(place));
  const states = await Promise.all(places.map(answers));
  const address = places.find((_, index) => states[index]) ?? null;
  if (address) found = { address, until: now + KEEP_MS };
  return address;
}

export function forgetReach(): void {
  found = null;
}
