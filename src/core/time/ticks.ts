import { DAY_MS, MINUTE_MS, addCalendarDays, zonedInstant, zonedParts } from './zone';

export type TickKind = 'second' | 'minute' | 'day' | 'month';

export interface TimeTick {
  at: number;
  kind: TickKind;
}

const SECOND_STEPS = [5, 10, 15, 30];
const MINUTE_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720];
const DAY_STEPS = [1, 2, 3, 7, 14];
const MONTH_STEPS = [1, 2, 3, 6, 12];
const MONTH_MS = 30.4 * DAY_MS;
const FIRST_MONDAY = 4;

/** Round moments inside a stretch of time, read on the clock of `zone`: at most `most` of them, none when the stretch holds no round one. */
export function timeTicks(from: number, to: number, most: number, zone: string): TimeTick[] {
  const span = to - from;
  if (!(span > 0) || most < 1) return [];
  const fits = (step: number) => span / step < most;
  const inside = (at: number) => at >= from && at <= to;

  const seconds = SECOND_STEPS.find((step) => fits(step * 1000));
  if (seconds) {
    const step = seconds * 1000;
    const first = Math.ceil(from / step);
    return Array.from({ length: Math.floor(to / step) - first + 1 }, (_, index) => ({ at: (first + index) * step, kind: 'second' }));
  }

  const start = zonedParts(from, zone);
  const minutes = MINUTE_STEPS.find((step) => fits(step * MINUTE_MS));
  if (minutes) {
    const ticks: TimeTick[] = [];
    let day = { year: start.year, month: start.month, day: start.day };
    let minute = Math.floor((start.hour * 60 + start.minute) / minutes) * minutes;
    for (let turn = 0; turn < most * 2 + 4; turn += 1, minute += minutes) {
      if (minute >= 1_440) {
        day = addCalendarDays(day, 1);
        minute = 0;
      }
      const at = zonedInstant(day.year, day.month, day.day, Math.floor(minute / 60), minute % 60, zone);
      if (at > to) break;
      if (inside(at) && at !== ticks[ticks.length - 1]?.at) ticks.push({ at, kind: minute === 0 ? 'day' : 'minute' });
    }
    return ticks;
  }

  const ticks: TimeTick[] = [];
  const days = DAY_STEPS.find((step) => fits(step * DAY_MS));
  if (days) {
    const anchor = days >= 7 ? FIRST_MONDAY : 0;
    for (let offset = 0; offset <= Math.ceil(span / DAY_MS) + 1; offset += 1) {
      const day = addCalendarDays(start, offset);
      if ((Date.UTC(day.year, day.month - 1, day.day) / DAY_MS - anchor) % days !== 0) continue;
      const at = zonedInstant(day.year, day.month, day.day, 0, 0, zone);
      if (inside(at)) ticks.push({ at, kind: 'day' });
    }
    return ticks;
  }

  const months = MONTH_STEPS.find((step) => fits(step * MONTH_MS)) ?? 12 * Math.ceil(span / (12 * MONTH_MS) / most);
  for (let index = start.year * 12 + start.month - 1; ; index += 1) {
    const at = zonedInstant(Math.floor(index / 12), (index % 12) + 1, 1, 0, 0, zone);
    if (at > to) return ticks;
    if (index % months === 0 && inside(at)) ticks.push({ at, kind: 'month' });
  }
}
