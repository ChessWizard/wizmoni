import { inPool } from '@/core/async/pool';
import type { FoundThing } from '@/core/discovery/model';
import { describeError } from '@/core/format/errors';

export interface Look {
  things: FoundThing[];
  /** Parts that could not be read, such as a service the connection has no right to list. */
  problems: { part: string; message: string }[];
}

export interface LookPart {
  part: string;
  read: () => Promise<FoundThing[]>;
}

const AT_ONCE = 4;
const MOST = 1_000;

export async function lookAt(parts: readonly LookPart[]): Promise<Look> {
  const found = await inPool(parts, AT_ONCE, async ({ part, read }): Promise<Look> => {
    try {
      return { things: await read(), problems: [] };
    } catch (error) {
      return { things: [], problems: [{ part, message: describeError(error).slice(0, 500) }] };
    }
  });
  const seen = new Set<string>();
  const things = found.flatMap((item) => item.things).filter((thing) => thing.key && !seen.has(thing.key) && seen.add(thing.key));
  return { things: things.slice(0, MOST), problems: found.flatMap((item) => item.problems) };
}
