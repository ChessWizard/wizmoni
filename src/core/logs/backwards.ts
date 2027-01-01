export interface LogSlice<T> {
  events: T[];
  /** False when more lines are in the slice than were read. */
  complete: boolean;
}

export interface LogBudget {
  pages: number;
}

const FIRST_SPAN_MS = 5 * 60_000;
const LEAST_SPAN_MS = 1_000;

/**
 * The newest lines of a source that can only be read from old to new: the end of the window
 * first, then slice by slice further back, until there are enough lines or no time left to
 * look at. A slice that holds more than can be read is made shorter.
 */
export async function newestBackwards<T>(read: (from: number, to: number, budget: LogBudget) => Promise<LogSlice<T>>, window: { from: number; to: number }, wanted: number, pages: number): Promise<LogSlice<T>> {
  const budget: LogBudget = { pages };
  const events: T[] = [];
  let end = window.to;
  let span = Math.min(FIRST_SPAN_MS, Math.max(LEAST_SPAN_MS, window.to - window.from));
  while (end >= window.from && events.length < wanted) {
    if (budget.pages <= 0) return { events, complete: false };
    const from = Math.max(window.from, end - span + 1);
    const slice = await read(from, end, budget);
    if (!slice.complete && end - from > LEAST_SPAN_MS && budget.pages > 0) {
      span = Math.max(LEAST_SPAN_MS, Math.floor((end - from) / 4));
      continue;
    }
    events.push(...slice.events);
    if (!slice.complete) return { events, complete: false };
    end = from - 1;
    if (slice.events.length < wanted / 4) span *= 4;
  }
  return { events, complete: end < window.from };
}
