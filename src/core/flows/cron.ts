/**
 * Five-field cron (`minute hour day month weekday`) with `*`, lists, ranges, steps and the
 * names of months and days, read on the wall clock of a time zone. A flow on a schedule
 * needs nothing outside wizmoni, so it runs the same in a cloud and on premises.
 */
export interface CronSpec {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  daysRestricted: boolean;
  weekdaysRestricted: boolean;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function value(text: string, min: number, names?: string[]): number | null {
  const lower = text.toLowerCase();
  if (names) {
    const index = names.indexOf(lower);
    if (index >= 0) return index + min;
  }
  return /^\d+$/.test(text) ? Number(text) : null;
}

function field(text: string, min: number, max: number, names?: string[]): Set<number> | null {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const [rangeText, stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return null;
    let from: number | null;
    let to: number | null;
    if (rangeText === '*') {
      from = min;
      to = max;
    } else if (rangeText.includes('-')) {
      const [a, b] = rangeText.split('-');
      from = value(a, min, names);
      to = value(b, min, names);
    } else {
      from = value(rangeText, min, names);
      to = stepText === undefined ? from : max;
    }
    if (from === null || to === null || from < min || to > max || from > to) return null;
    for (let index = from; index <= to; index += step) out.add(index);
  }
  return out.size ? out : null;
}

export function parseCron(expression: string): CronSpec | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minutes = field(parts[0], 0, 59);
  const hours = field(parts[1], 0, 23);
  const days = field(parts[2], 1, 31);
  const months = field(parts[3], 1, 12, MONTHS);
  const weekdays = field(parts[4].replace(/\b7\b/g, '0'), 0, 6, WEEKDAYS);
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return { minutes, hours, days, months, weekdays, daysRestricted: parts[2] !== '*', weekdaysRestricted: parts[4] !== '*' };
}

export interface WallClock {
  minute: number;
  hour: number;
  day: number;
  month: number;
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function wallClock(at: number, timeZone: string): WallClock {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  return {
    minute: Number(parts.minute),
    hour: Number(parts.hour) % 24,
    day: Number(parts.day),
    month: Number(parts.month),
    weekday: WEEKDAYS.indexOf(String(parts.weekday).toLowerCase().slice(0, 3)),
  };
}

function dayMatches(spec: CronSpec, clock: WallClock): boolean {
  if (!spec.months.has(clock.month)) return false;
  const day = spec.days.has(clock.day);
  const weekday = spec.weekdays.has(clock.weekday);
  if (spec.daysRestricted && spec.weekdaysRestricted) return day || weekday;
  if (spec.daysRestricted) return day;
  if (spec.weekdaysRestricted) return weekday;
  return true;
}

export function cronMatches(spec: CronSpec, clock: WallClock): boolean {
  return dayMatches(spec, clock) && spec.hours.has(clock.hour) && spec.minutes.has(clock.minute);
}

const MINUTE = 60_000;

function minuteOfDay(clock: WallClock): number {
  return clock.hour * 60 + clock.minute;
}

function sameWallClock(a: WallClock, b: WallClock): boolean {
  return a.minute === b.minute && a.hour === b.hour && a.day === b.day && a.month === b.month;
}

function repeatedWallClock(at: number, clock: WallClock, timeZone: string): boolean {
  return [30, 60].some((back) => sameWallClock(wallClock(at - back * MINUTE, timeZone), clock));
}

function skippedMatch(spec: CronSpec, at: number, clock: WallClock, timeZone: string): boolean {
  if (!dayMatches(spec, clock)) return false;
  const before = wallClock(at - MINUTE, timeZone);
  const first = before.day === clock.day && before.month === clock.month ? minuteOfDay(before) + 1 : 0;
  for (let minute = first; minute < minuteOfDay(clock); minute += 1) {
    if (spec.hours.has(Math.floor(minute / 60)) && spec.minutes.has(minute % 60)) return true;
  }
  return false;
}

/** Whether a scheduled minute came after `since` and up to `now`. Looks back at most three hours, so a console that was down does not fire a backlog. */
export function cronDue(spec: CronSpec, timeZone: string, since: number, now: number): boolean {
  let at = Math.max(Math.floor(since / MINUTE) * MINUTE + MINUTE, Math.floor(now / MINUTE) * MINUTE - 180 * MINUTE);
  for (; at <= now; at += MINUTE) {
    const clock = wallClock(at, timeZone);
    if (skippedMatch(spec, at, clock, timeZone)) return true;
    if (cronMatches(spec, clock) && (spec.hours.size === 24 || !repeatedWallClock(at, clock, timeZone))) return true;
  }
  return false;
}

/** The next `count` scheduled minutes after `from`, searching up to a year ahead. */
export function nextRuns(spec: CronSpec, timeZone: string, from: number, count: number): number[] {
  const out: number[] = [];
  let at = Math.floor(from / MINUTE) * MINUTE + MINUTE;
  const limit = from + 366 * 86_400_000;
  while (out.length < count && at <= limit) {
    const clock = wallClock(at, timeZone);
    if (skippedMatch(spec, at, clock, timeZone)) {
      out.push(at);
      at += MINUTE;
      continue;
    }
    if (!dayMatches(spec, clock)) {
      const left = 24 * 60 - minuteOfDay(clock);
      at += (left > 90 ? left - 60 : left) * MINUTE;
    } else if (!spec.hours.has(clock.hour)) at += (60 - clock.minute) * MINUTE;
    else {
      if (spec.minutes.has(clock.minute) && (spec.hours.size === 24 || !repeatedWallClock(at, clock, timeZone))) out.push(at);
      at += MINUTE;
    }
  }
  return out;
}
