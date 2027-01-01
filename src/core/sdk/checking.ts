import { said } from './manifest';
import type { LabChapter, LabCheck } from './protocol';

const USUAL_MS = 3_200;
const USUAL_COUNTS = 12;

interface Part {
  from: number;
  count: number;
  chapters: LabChapter[];
}

export interface Checking {
  parts: Part[];
  results: Readonly<Record<number, LabCheck>>;
  current: number | null;
  only: readonly number[] | null;
  isRunning: boolean;
  isPaused: boolean;
  speed: number | null;
  took: number;
  shown: number;
  last: number;
}

export type CheckAct = { at: number } & (
  | { type: 'begin'; only?: readonly number[] }
  | { type: 'told'; product: number; count: number; chapters: LabChapter[] }
  | { type: 'trying'; product: number; index: number }
  | { type: 'checked'; product: number; index?: number; check: LabCheck }
  | { type: 'pace'; speed: number | null }
  | { type: 'pause'; isPaused: boolean }
  | { type: 'end' }
);

export const newChecking = (speed: number | null): Checking => ({ parts: [], results: {}, current: null, only: null, isRunning: false, isPaused: false, speed, took: 0, shown: 0, last: 0 });

const without = (results: Checking['results'], indexes: readonly number[]): Checking['results'] => Object.fromEntries(Object.entries(results).filter(([index]) => !indexes.includes(Number(index))));

function sinceThen(state: Checking, at: number): Checking {
  const passed = state.isRunning && !state.isPaused ? Math.max(0, at - state.last) : 0;
  return { ...state, last: at, took: state.took + passed, shown: state.shown + passed * (state.speed ?? 0) };
}

export function checkingAfter(before: Checking, act: CheckAct): Checking {
  const state = sinceThen(before, act.at);
  const placeOf = (product: number, index: number) => (state.parts[product]?.from ?? 0) + index;
  switch (act.type) {
    case 'begin':
      return { ...state, only: act.only ?? null, results: act.only ? without(state.results, act.only) : {}, current: null, isRunning: true, isPaused: false, took: 0, shown: 0 };
    case 'told': {
      if (state.parts[act.product]) return state;
      const last = state.parts.at(-1);
      return { ...state, parts: [...state.parts, { from: last ? last.from + last.count : 0, count: act.count, chapters: act.chapters }] };
    }
    case 'trying': {
      const index = placeOf(act.product, act.index);
      return { ...state, current: index, results: without(state.results, [index]) };
    }
    case 'checked': {
      const index = placeOf(act.product, act.index ?? Object.keys(state.results).length - (state.parts[act.product]?.from ?? 0));
      return { ...state, results: { ...state.results, [index]: act.check } };
    }
    case 'pace':
      return { ...state, speed: act.speed, isPaused: act.speed === null ? false : state.isPaused };
    case 'pause':
      return { ...state, isPaused: act.isPaused };
    case 'end':
      return { ...state, current: null, isRunning: false, isPaused: false };
  }
}

export const countOf = ({ parts }: Checking): number => parts.reduce((all, part) => all + part.count, 0);
export const resultsOf = ({ results }: Checking): LabCheck[] => Object.values(results);

export const missedOf = (state: Checking): number[] => Array.from({ length: countOf(state) }, (_, index) => index).filter((index) => !state.results[index]);

export const isOver = ({ isRunning, last }: Checking): boolean => !isRunning && last > 0;

export const tellsAhead = ({ parts }: Checking): boolean => parts.some(({ chapters }) => chapters.length > 0);

export function ownerOf({ parts }: Checking, index: number): { product: number; index: number } {
  const product = Math.max(0, parts.filter((part) => part.from <= index).length - 1);
  return { product, index: index - (parts[product]?.from ?? 0) };
}

export function secondsLeft({ parts, results, only, speed, shown }: Checking): number | null {
  if (speed === null) return null;
  const all = only ?? Array.from({ length: countOf({ parts } as Checking) }, (_, index) => index);
  const done = all.filter((index) => results[index]).length;
  const each = (USUAL_MS * USUAL_COUNTS + shown) / (USUAL_COUNTS + done);
  return Math.round(((all.length - done) * each) / speed / 1000);
}

export type StepState = 'waiting' | 'running' | 'ok' | 'failed';

export interface CheckStep {
  index: number;
  name: string;
  about: string;
  detail: string;
  state: StepState;
}

export interface CheckChapter {
  name: string;
  about: string;
  steps: CheckStep[];
  done: number;
  failed: number;
}

function chaptersFrom(results: LabCheck[]): LabChapter[] {
  const chapters: LabChapter[] = [];
  for (const { group, name } of results) {
    if (chapters.at(-1)?.name.en !== group.en) chapters.push({ name: group, checks: [] });
    chapters.at(-1)?.checks.push({ name });
  }
  return chapters;
}

export function chaptersOf(state: Checking, locale: string): CheckChapter[] {
  return state.parts.flatMap(({ from, count, chapters }) => {
    let index = from;
    const own = Array.from({ length: count }, (_, at) => state.results[from + at]).filter((result) => result !== undefined);
    return (chapters.length ? chapters : chaptersFrom(own)).map(({ name, about, checks }) => {
      const steps = checks.map((check): CheckStep => {
        const at = index;
        index += 1;
        const result = state.results[at];
        return { index: at, name: said(check.name, locale), about: said(check.about, locale), detail: result?.detail ?? '', state: result ? (result.ok ? 'ok' : 'failed') : at === state.current ? 'running' : 'waiting' };
      });
      return { name: said(name, locale), about: said(about, locale), steps, done: steps.filter(({ state: at }) => at === 'ok' || at === 'failed').length, failed: steps.filter(({ state: at }) => at === 'failed').length };
    });
  });
}
