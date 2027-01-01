import type { PullAnswer } from '@/core/environments/pull';
import { readPullAnswer } from '@/core/environments/pull';

const PATIENCE_MS = 8_000;

/** Asks the address servers fetch their values from the way they do: no key yet, and none of the browser's own sign-ins. */
export async function askPull(address: string, ask: typeof fetch = fetch): Promise<PullAnswer> {
  try {
    const response = await ask(address, { cache: 'no-store', credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(PATIENCE_MS) });
    return readPullAnswer(response.status, await response.json().catch(() => null));
  } catch {
    return { state: 'lost' };
  }
}
