import { z } from 'zod';
import { isTimeZone } from '../flows/cron';
import { DAY_MS, addCalendarDays, parseClock, parseDay, zonedInstant } from '../time/zone';

export const rotationSchema = z.object({
  participants: z.array(z.string().min(1)).min(1, { message: 'oncall.error.noParticipants' }).max(50),
  lengthDays: z.number().int().min(1).max(56).default(7),
  handoff: z.string().refine((value) => parseClock(value) !== null, { message: 'oncall.error.handoff' }).default('09:00'),
  start: z.string().refine((value) => parseDay(value) !== null, { message: 'oncall.error.start' }),
});
export type Rotation = z.infer<typeof rotationSchema>;

export const overrideSchema = z
  .object({
    userId: z.string().min(1),
    from: z.number().int(),
    to: z.number().int(),
    note: z.string().max(200).optional(),
  })
  .refine((value) => value.to > value.from, { message: 'oncall.error.overrideOrder' });
export type ScheduleOverride = z.infer<typeof overrideSchema>;

export const scheduleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  timeZone: z.string().trim().default('UTC').refine(isTimeZone, { message: 'form.error.timeZone' }),
  rotation: rotationSchema,
  overrides: z.array(overrideSchema).max(200).default([]),
});
export type ScheduleInput = z.input<typeof scheduleSchema>;

export interface ScheduleView {
  timeZone: string;
  rotation: Rotation;
  overrides: ScheduleOverride[];
}

export interface Shift {
  userId: string;
  from: number;
  to: number;
  override: boolean;
}

function boundary(schedule: ScheduleView, index: number): number {
  const start = parseDay(schedule.rotation.start) ?? { year: 1970, month: 1, day: 1 };
  const clock = parseClock(schedule.rotation.handoff) ?? { hour: 9, minute: 0 };
  const day = addCalendarDays(start, index * schedule.rotation.lengthDays);
  return zonedInstant(day.year, day.month, day.day, clock.hour, clock.minute, schedule.timeZone);
}

export function rotationShiftAt(schedule: ScheduleView, at: number): Shift {
  const origin = boundary(schedule, 0);
  let index = Math.floor((at - origin) / (schedule.rotation.lengthDays * DAY_MS));
  while (boundary(schedule, index) > at) index -= 1;
  while (boundary(schedule, index + 1) <= at) index += 1;
  const people = schedule.rotation.participants;
  const userId = people[((index % people.length) + people.length) % people.length];
  return { userId, from: boundary(schedule, index), to: boundary(schedule, index + 1), override: false };
}

export function onCallAt(schedule: ScheduleView, at: number): Shift {
  const override = [...schedule.overrides].reverse().find((item) => item.from <= at && at < item.to);
  if (override) return { userId: override.userId, from: override.from, to: override.to, override: true };
  return rotationShiftAt(schedule, at);
}

export function shiftsBetween(schedule: ScheduleView, from: number, until: number, limit = 200): Shift[] {
  const cuts = new Set<number>([from, until]);
  let cursor = rotationShiftAt(schedule, from);
  while (cursor.to < until && cuts.size < limit * 2) {
    cuts.add(cursor.to);
    cursor = rotationShiftAt(schedule, cursor.to);
  }
  for (const item of schedule.overrides) {
    if (item.to <= from || item.from >= until) continue;
    cuts.add(Math.max(item.from, from));
    cuts.add(Math.min(item.to, until));
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const shifts: Shift[] = [];
  for (let index = 0; index < sorted.length - 1 && shifts.length < limit; index += 1) {
    const start = sorted[index];
    const end = sorted[index + 1];
    if (end <= start) continue;
    const who = onCallAt(schedule, start);
    const last = shifts[shifts.length - 1];
    if (last && last.userId === who.userId && last.override === who.override && last.to === start) last.to = end;
    else shifts.push({ userId: who.userId, from: start, to: end, override: who.override });
  }
  return shifts;
}

export function scheduleViewOf(row: { timeZone: string; rotation: unknown; overrides: unknown }): ScheduleView | null {
  const rotation = rotationSchema.safeParse(row.rotation);
  if (!rotation.success) return null;
  const overrides = z.array(overrideSchema).safeParse(row.overrides ?? []);
  return { timeZone: row.timeZone, rotation: rotation.data, overrides: overrides.success ? overrides.data : [] };
}

export function activeOverrides(overrides: ScheduleOverride[], now: number): ScheduleOverride[] {
  return overrides.filter((item) => item.to > now - 30 * DAY_MS);
}
