import type { Mark } from './model';

export const NEWEST_FIRST: readonly number[] = [2_000, 50_000];

export interface NewestSearch {
  after: Mark | null;
  take: number;
  steps?: readonly number[];
  edge: (after: Mark | null, count: number) => Promise<Mark | null>;
  find: (after: Mark | null, down: Mark | null, take: number) => Promise<Mark[]>;
}

export async function newestFirst({ after, take, steps = NEWEST_FIRST, edge, find }: NewestSearch): Promise<Mark[]> {
  const found: Mark[] = [];
  let from = after;
  for (const count of steps) {
    const down = await edge(from, count);
    found.push(...(await find(from, down, take - found.length)));
    if (!down || found.length >= take) return found;
    from = down;
  }
  return [...found, ...(await find(from, null, take - found.length))];
}
