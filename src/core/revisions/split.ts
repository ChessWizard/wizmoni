/**
 * A traffic split between Cloud Run revisions: whole percents that add up to 100, each
 * revision once. `LATEST` follows whichever revision is newest and ready.
 */
export interface SplitEntry {
  revision: string;
  percent: number;
  tag?: string;
}

export function checkSplit(split: SplitEntry[]): 'revisions.error.empty' | 'revisions.error.percent' | 'revisions.error.sum' | 'revisions.error.duplicate' | null {
  if (!split.length) return 'revisions.error.empty';
  if (split.some((entry) => !Number.isInteger(entry.percent) || entry.percent < 0 || entry.percent > 100)) return 'revisions.error.percent';
  if (split.reduce((total, entry) => total + entry.percent, 0) !== 100) return 'revisions.error.sum';
  if (new Set(split.map((entry) => entry.revision)).size !== split.length) return 'revisions.error.duplicate';
  return null;
}
