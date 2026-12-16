import type { RuleParams, Severity } from '../rules/types';

export type ConfirmMode = 'sustained' | 'repeated';

export interface ConfirmSpec {
  mode: ConfirmMode;
  frames: number;
  minutes: number;
}

export const CONFIRM_NOW: ConfirmSpec = { mode: 'sustained', frames: 1, minutes: 0 };
export const CONFIRM_STATE: ConfirmSpec = { mode: 'sustained', frames: 3, minutes: 1 };
export const CONFIRM_GAP: ConfirmSpec = { mode: 'sustained', frames: 3, minutes: 5 };
export const CONFIRM_REPEAT: ConfirmSpec = { mode: 'repeated', frames: 2, minutes: 30 };
export const CONFIRM_INTERMITTENT: ConfirmSpec = { mode: 'repeated', frames: 3, minutes: 10 };

export const CONFIRM_FAMILIES = { now: CONFIRM_NOW, state: CONFIRM_STATE, gap: CONFIRM_GAP, repeat: CONFIRM_REPEAT, intermittent: CONFIRM_INTERMITTENT } as const;
export type ConfirmFamily = keyof typeof CONFIRM_FAMILIES;

export const CONFIRM_KEYS = ['confirmFrames', 'confirmMin'] as const;

export const MAX_CONFIRM_FRAMES = 100;
export const MAX_CONFIRM_MIN = 1440;

export function familyOf(spec: ConfirmSpec): ConfirmFamily {
  for (const [name, family] of Object.entries(CONFIRM_FAMILIES) as [ConfirmFamily, ConfirmSpec][]) {
    if (family.mode === spec.mode && family.frames === spec.frames && family.minutes === spec.minutes) return name;
  }
  return spec.mode === 'repeated' ? 'repeat' : spec.frames <= 1 && spec.minutes <= 0 ? 'now' : 'state';
}

export function confirmDefaults(spec: ConfirmSpec): { confirmFrames: number; confirmMin: number } {
  return { confirmFrames: spec.frames, confirmMin: spec.minutes };
}

function bounded(value: unknown, fallback: number, low: number, high: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(high, Math.max(low, value));
}

export function confirmSpec(base: ConfirmSpec, params?: RuleParams): ConfirmSpec {
  const frames = Math.round(bounded(params?.confirmFrames, base.frames, 1, MAX_CONFIRM_FRAMES));
  const minutes = bounded(params?.confirmMin, base.minutes, 0, MAX_CONFIRM_MIN);
  return { mode: base.mode, frames, minutes: base.mode === 'repeated' ? Math.max(1, minutes) : minutes };
}

export function immediate(spec: ConfirmSpec): boolean {
  return spec.frames <= 1 && (spec.mode === 'repeated' || spec.minutes <= 0);
}

export interface Candidate {
  severity: Severity;
  firstAt: number;
  streakAt: number;
  lastAt: number;
  streak: number;
  seen: number[];
}

export function windowMs(spec: ConfirmSpec): number {
  return spec.mode === 'repeated' ? spec.minutes * 60_000 : 0;
}

export function sight(candidate: Candidate | undefined, at: number, severity: Severity, keepMs: number): Candidate {
  if (!candidate) return { severity, firstAt: at, streakAt: at, lastAt: at, streak: 1, seen: [at] };
  const seen = [...candidate.seen.filter((time) => time >= at - keepMs), at].slice(-MAX_CONFIRM_FRAMES);
  return { severity, firstAt: candidate.firstAt, streakAt: candidate.streak === 0 ? at : candidate.streakAt, lastAt: at, streak: candidate.streak + 1, seen };
}

export function lapse(candidate: Candidate, at: number, keepMs: number): Candidate | null {
  const seen = keepMs > 0 ? candidate.seen.filter((time) => time >= at - keepMs) : [];
  if (!seen.length) return null;
  return { ...candidate, streak: 0, seen };
}

export function isConfirmed(candidate: Candidate, spec: ConfirmSpec, at: number): boolean {
  if (spec.mode === 'repeated') return candidate.seen.filter((time) => time >= at - spec.minutes * 60_000).length >= spec.frames;
  return candidate.streak >= spec.frames && candidate.lastAt - candidate.streakAt >= spec.minutes * 60_000;
}

export function expired(candidate: Candidate, spec: ConfirmSpec, at: number): boolean {
  return at - candidate.lastAt > Math.max(spec.minutes * 60_000, 3_600_000);
}

export interface Confirmation {
  mode: ConfirmMode;
  frames: number;
  minutes: number;
  seen: number;
  since: string;
}

export function confirmationOf(candidate: Candidate | undefined, spec: ConfirmSpec, at: number): Confirmation {
  return {
    mode: spec.mode,
    frames: spec.frames,
    minutes: spec.minutes,
    seen: candidate ? (spec.mode === 'repeated' ? candidate.seen.filter((time) => time >= at - spec.minutes * 60_000).length : candidate.streak) : 1,
    since: new Date(candidate ? (spec.mode === 'repeated' ? candidate.seen[0] ?? candidate.firstAt : candidate.streakAt) : at).toISOString(),
  };
}

