import { describeError } from '@/core/format/errors';
import { claimRun, dueRuns } from '@/services/bots/flows';
import { endLateTests } from '@/services/bots/tests';
import { resumeRun } from './flows';

const TICK_MS = 5_000;
const LEASE_MS = 10 * 60_000;
const TIDY_MS = 5 * 60_000;

export async function wakeFlows(now = Date.now()): Promise<{ count: number; done: Promise<void> }> {
  const due = await dueRuns(now);
  const claimed: string[] = [];
  for (const row of due) if (await claimRun(row.id, row.wakeAt, now + LEASE_MS)) claimed.push(row.id);
  const done = Promise.all(
    claimed.map((id) =>
      resumeRun(id, { type: 'time' }).catch((error: unknown) => {
        console.error(`[wizmoni] bot flow ${id}: ${describeError(error)}`);
      }),
    ),
  ).then(() => undefined);
  return { count: claimed.length, done };
}

export function startFlowTimers(): void {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    void wakeFlows()
      .catch((error: unknown) => console.error(`[wizmoni] bot flows: ${describeError(error)}`))
      .finally(() => {
        busy = false;
      });
  }, TICK_MS);
  setInterval(() => void endLateTests().catch((error: unknown) => console.error(`[wizmoni] bot tests: ${describeError(error)}`)), TIDY_MS);
}
