import type { FlowDefinition, FlowStep } from './model';

export const STEP_STATES = ['pending', 'running', 'waiting', 'success', 'failure', 'skipped', 'cancelled'] as const;
export type StepStatus = (typeof STEP_STATES)[number];

export const RUN_STATES = ['running', 'success', 'failure', 'cancelled'] as const;
export type RunStatus = (typeof RUN_STATES)[number];

export interface StepState {
  status: StepStatus;
  startedAt: number | null;
  endedAt: number | null;
  pipelineRunId: string | null;
  testRunId: string | null;
  url: string | null;
  error: string | null;
  detail: string | null;
  decidedBy: string | null;
  rolledBack: boolean;
}

export type StepStates = Record<string, StepState>;

export function blankState(status: StepStatus = 'pending'): StepState {
  return { status, startedAt: null, endedAt: null, pipelineRunId: null, testRunId: null, url: null, error: null, detail: null, decidedBy: null, rolledBack: false };
}

export function statesOf(value: unknown, definition: FlowDefinition): StepStates {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Partial<StepState>>) : {};
  const out: StepStates = {};
  for (const step of definition.steps) {
    const item = raw[step.id];
    const status = item && (STEP_STATES as readonly string[]).includes(item.status ?? '') ? (item.status as StepStatus) : 'pending';
    out[step.id] = { ...blankState(status), ...(item ?? {}), status };
  }
  return out;
}

export function initialStates(definition: FlowDefinition, selection: readonly string[]): StepStates {
  const chosen = selection.length ? new Set(selection) : null;
  return Object.fromEntries(definition.steps.map((step) => [step.id, blankState(chosen && !chosen.has(step.id) ? 'skipped' : 'pending')]));
}

export const DONE: ReadonlySet<StepStatus> = new Set(['success', 'failure', 'skipped', 'cancelled']);
const ACTIVE: ReadonlySet<StepStatus> = new Set(['running', 'waiting']);

function needSatisfied(need: FlowStep | undefined, state: StepState | undefined): 'yes' | 'no' | 'blocked' {
  if (!need || !state) return 'yes';
  if (state.status === 'success' || state.status === 'skipped') return 'yes';
  if (state.status === 'failure') return need.onFailure === 'continue' ? 'yes' : 'blocked';
  if (state.status === 'cancelled') return 'blocked';
  return 'no';
}

export interface Plan {
  start: string[];
  cancel: string[];
}

export function plan(definition: FlowDefinition, states: StepStates, halted: boolean): Plan {
  const byId = new Map(definition.steps.map((step) => [step.id, step]));
  const cancel: string[] = [];
  const ready: string[] = [];
  const blocked = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of definition.steps) {
      if (states[step.id]?.status !== 'pending' || blocked.has(step.id)) continue;
      const verdicts = step.needs.map((need) => (blocked.has(need) ? 'blocked' : needSatisfied(byId.get(need), states[need])));
      if (halted || verdicts.includes('blocked')) {
        blocked.add(step.id);
        changed = true;
      }
    }
  }
  if (halted) {
    for (const step of definition.steps) {
      const status = states[step.id]?.status;
      if ((step.kind === 'approval' && status === 'waiting') || (step.kind === 'wait' && status === 'running')) cancel.push(step.id);
    }
  }
  for (const step of definition.steps) {
    if (states[step.id]?.status !== 'pending') continue;
    if (blocked.has(step.id)) {
      cancel.push(step.id);
      continue;
    }
    if (step.needs.every((need) => needSatisfied(byId.get(need), states[need]) === 'yes')) ready.push(step.id);
  }
  const active = definition.steps.filter((step) => ACTIVE.has(states[step.id]?.status ?? 'pending')).length;
  const room = Math.max(0, definition.parallel - active);
  return { start: ready.slice(0, room), cancel };
}

export function stoppingFailure(definition: FlowDefinition, states: StepStates): boolean {
  return definition.steps.some((step) => states[step.id]?.status === 'failure' && step.onFailure === 'stop');
}

export function outcome(definition: FlowDefinition, states: StepStates): RunStatus | null {
  const all = definition.steps.map((step) => states[step.id]?.status ?? 'pending');
  if (all.some((status) => !DONE.has(status))) return null;
  if (all.includes('failure')) return 'failure';
  if (all.includes('cancelled')) return 'cancelled';
  return 'success';
}

export function progress(states: StepStates, selection: readonly string[] = []): { done: number; total: number } {
  const chosen = selection.length ? new Set(selection) : null;
  const values = Object.entries(states)
    .filter(([id]) => !chosen || chosen.has(id))
    .map(([, state]) => state);
  return { done: values.filter((state) => state.status === 'success').length, total: values.length };
}

export function timedOut(step: FlowStep, state: StepState, now: number): boolean {
  if (state.startedAt === null) return false;
  const limit = step.kind === 'wait' ? (step.minutes + 5) * 60_000 : step.kind === 'gate' ? Math.max(step.timeoutMin, step.minutes + 5) * 60_000 : step.timeoutMin * 60_000;
  return now - state.startedAt > limit;
}

export function selectionClosure(definition: FlowDefinition, selection: readonly string[]): { missing: { step: string; need: string }[] } {
  if (!selection.length) return { missing: [] };
  const chosen = new Set(selection);
  const missing: { step: string; need: string }[] = [];
  for (const step of definition.steps) {
    if (!chosen.has(step.id)) continue;
    for (const need of step.needs) if (!chosen.has(need)) missing.push({ step: step.id, need });
  }
  return { missing };
}
