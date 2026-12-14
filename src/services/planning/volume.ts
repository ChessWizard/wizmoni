import { DAY_MS, HISTORY_DAYS } from '@/core/planning/forecast';
import type { EntryProfile } from '@/core/planning/volume';
import { RATE_KEYS, entryProfile } from '@/core/planning/volume';
import type { SystemModel } from '@/core/system/model';
import { entryCandidates } from '@/core/system/model';
import { readWindow } from '@/services/metrics/store';

export async function entryProfiles(model: SystemModel, now = Date.now()): Promise<Record<string, EntryProfile>> {
  const out: Record<string, EntryProfile> = {};
  for (const node of entryCandidates(model)) {
    const key = RATE_KEYS[node.kind];
    if (!key) continue;
    const read = await readWindow(node.id, [key], { from: now - HISTORY_DAYS * DAY_MS, to: now, tier: '1h', bucketSec: 3600 });
    out[node.id] = entryProfile(
      node.id,
      (read.series[key] ?? []).map((point) => ({ at: point.at, value: point.avg })),
      now,
    );
  }
  return out;
}
