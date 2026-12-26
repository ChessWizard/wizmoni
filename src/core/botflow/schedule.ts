import { z } from 'zod';
import { isTimeZone } from '../flows/cron';
import { wallTime, zonedEpoch } from '../reports/model';
import type { Lookup, TextFormat } from './text';
import { fill } from './text';

export const MAX_FLOW_WINDOWS = 7;
export const CLOSED_TEXT_MAX = 1000;
export const RUNNING_RULES = ['finish', 'stop'] as const;
export type RunningRule = (typeof RUNNING_RULES)[number];

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const clock = z.string().regex(CLOCK, 'botflow.timing.error.hours');
const moment = z.iso.datetime({ offset: true, error: 'botflow.timing.error.date' }).nullable().default(null);

export const flowWindowSchema = z.object({
  days: z
    .array(z.number().int().min(0).max(6))
    .min(1, 'botflow.timing.error.days')
    .max(7)
    .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
  from: clock,
  to: clock,
});
export type FlowWindow = z.infer<typeof flowWindowSchema>;

export const flowPauseSchema = z.object({ at: z.iso.datetime({ offset: true }), until: moment, running: z.enum(RUNNING_RULES).default('finish') });
export type FlowPause = z.infer<typeof flowPauseSchema>;

const timingShape = z.object({
  zone: z
    .string()
    .trim()
    .max(64)
    .default('')
    .refine((zone) => !zone || isTimeZone(zone), 'botflow.error.timeZone'),
  from: moment,
  until: moment,
  windows: z.array(flowWindowSchema).max(MAX_FLOW_WINDOWS, 'botflow.timing.error.count').default([]),
  running: z.enum(RUNNING_RULES).default('finish'),
  closedText: z.string().trim().max(CLOSED_TEXT_MAX, 'botflow.error.long').default(''),
  pause: flowPauseSchema.nullable().default(null),
});

export const flowTimingSchema = timingShape.refine((timing) => !timing.from || !timing.until || Date.parse(timing.from) < Date.parse(timing.until), { message: 'botflow.timing.error.order', path: ['until'] });
export type FlowTiming = z.infer<typeof timingShape>;

export const TIMING_STATES = ['open', 'paused', 'scheduled', 'resting', 'ended'] as const;
export type TimingState = (typeof TIMING_STATES)[number];

export interface TimingNow {
  state: TimingState;
  until: number | null;
}

export const FLOW_PHASES = ['draft', 'off', 'live', 'paused', 'scheduled', 'resting', 'ended'] as const;
export type FlowPhase = (typeof FLOW_PHASES)[number];

export interface FlowClosed {
  state: Exclude<TimingState, 'open'>;
  opens: number | null;
  text: string;
  zone: string;
  stop: boolean;
}

export function emptyTiming(): FlowTiming {
  return timingShape.parse({});
}

export function timingOf(value: unknown): FlowTiming {
  const parsed = flowTimingSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : emptyTiming();
}

export function isTimed(timing: Pick<FlowTiming, 'from' | 'until' | 'windows'>): boolean {
  return Boolean(timing.from || timing.until || timing.windows.length);
}

function minutesOf(value: string): { hour: number; minute: number } {
  const match = CLOCK.exec(value);
  return { hour: Number(match?.[1] ?? 0), minute: Number(match?.[2] ?? 0) };
}

export function overnight(window: Pick<FlowWindow, 'from' | 'to'>): boolean {
  return window.to <= window.from;
}

interface Span {
  start: number;
  end: number;
}

const HORIZON_DAYS = 8;

function spansAround(timing: Pick<FlowTiming, 'windows' | 'zone'>, now: number): Span[] {
  const zone = timing.zone || 'UTC';
  const today = wallTime(now, zone);
  const spans: Span[] = [];
  for (let offset = -1; offset <= HORIZON_DAYS; offset += 1) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const next = new Date(Date.UTC(today.year, today.month - 1, today.day + offset + 1));
    for (const window of timing.windows) {
      if (!window.days.includes(day.getUTCDay())) continue;
      const last = overnight(window) ? next : day;
      const at = (date: Date, value: string) => zonedEpoch({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), ...minutesOf(value) }, zone);
      const span = { start: at(day, window.from), end: at(last, window.to) };
      if (span.end > span.start) spans.push(span);
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

export function timingNow(timing: FlowTiming, now: number): TimingNow {
  const from = timing.from ? Date.parse(timing.from) : null;
  const until = timing.until ? Date.parse(timing.until) : null;
  if (until !== null && now >= until) return { state: 'ended', until: null };
  const resumes = timing.pause?.until ? Date.parse(timing.pause.until) : null;
  if (timing.pause && (resumes === null || now < resumes)) return { state: 'paused', until: resumes };
  if (from !== null && now < from) return { state: 'scheduled', until: from };
  if (!timing.windows.length) return { state: 'open', until };
  const spans = spansAround(timing, now);
  const current = spans.find((span) => span.start <= now && now < span.end);
  if (!current) return { state: 'resting', until: spans.find((span) => span.start > now)?.start ?? null };
  const always = current.end - now >= (HORIZON_DAYS - 1) * 86_400_000;
  if (always) return { state: 'open', until };
  return { state: 'open', until: until === null ? current.end : Math.min(until, current.end) };
}

export function opensAt(timing: FlowTiming, now: number): number | null {
  let at = now;
  for (let hop = 0; hop < 6; hop += 1) {
    const { state, until } = timingNow(timing, at);
    if (state === 'open') return at;
    if (until === null) return null;
    at = until;
  }
  return null;
}

export function closedOf(timing: FlowTiming, now: number): FlowClosed | null {
  const { state } = timingNow(timing, now);
  if (state === 'open') return null;
  return { state, opens: opensAt(timing, now), text: timing.closedText, zone: timing.zone, stop: (state === 'paused' ? timing.pause?.running : timing.running) === 'stop' };
}

export function phaseOf(flow: { enabled: boolean; version: number; timing: FlowTiming }, now: number): { phase: FlowPhase; until: number | null } {
  if (!flow.version) return { phase: 'draft', until: null };
  if (!flow.enabled) return { phase: 'off', until: null };
  const { state, until } = timingNow(flow.timing, now);
  return { phase: state === 'open' ? 'live' : state, until };
}

export function closedSaying(closed: FlowClosed, lookup: Lookup, format: TextFormat): string {
  const known: Lookup = (name) => (name === 'opens' ? (closed.opens === null ? '' : String(closed.opens)) : lookup(name));
  return fill(closed.text, known, { ...format, timeZone: closed.zone || format.timeZone }).trim();
}
