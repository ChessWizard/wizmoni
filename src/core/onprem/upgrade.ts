import { z } from 'zod';

export const UPGRADE_KINDS = ['upgrade', 'rollback'] as const;
export type UpgradeKind = (typeof UPGRADE_KINDS)[number];
export const UPGRADE_ORIGINS = ['customer', 'managed', 'bundle', 'typed', 'reported'] as const;
export type UpgradeOrigin = (typeof UPGRADE_ORIGINS)[number];

export const UPGRADE_STATES = ['planned', 'approved', 'running', 'done', 'failed', 'rolledback', 'declined', 'cancelled', 'missed'] as const;
export type UpgradeState = (typeof UPGRADE_STATES)[number];
export const OPEN_UPGRADES = ['planned', 'approved', 'running'] as const satisfies readonly UpgradeState[];

const MOVES: Record<UpgradeState, readonly UpgradeState[]> = {
  planned: ['approved', 'declined', 'cancelled', 'missed'],
  approved: ['running', 'cancelled', 'missed', 'declined'],
  running: ['done', 'failed', 'rolledback', 'cancelled'],
  done: [],
  failed: [],
  rolledback: [],
  declined: [],
  cancelled: [],
  missed: [],
};

export function isOpenUpgrade(state: string): boolean {
  return (OPEN_UPGRADES as readonly string[]).includes(state);
}

export function canMove(from: string, to: UpgradeState): boolean {
  return (MOVES[from as UpgradeState] ?? []).includes(to);
}

export type WindowState = 'early' | 'open' | 'over';

export function windowState(window: { startsAt: number | null; endsAt: number | null }, now: number): WindowState {
  if (window.startsAt !== null && now < window.startsAt) return 'early';
  return window.endsAt !== null && now > window.endsAt ? 'over' : 'open';
}

export const TURN_STATES = ['waiting', 'running', 'done', 'failed', 'rolledback'] as const;
export type TurnState = (typeof TURN_STATES)[number];

export interface ServerTurn {
  serverId: string | null;
  name: string;
  position: number;
  state: string;
}

export function turnOf(servers: readonly ServerTurn[]): ServerTurn | null {
  const ordered = [...servers].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const next = ordered.find((server) => server.state !== 'done');
  return next && (next.state === 'waiting' || next.state === 'running') ? next : null;
}

export function outcomeOf(servers: readonly ServerTurn[]): 'done' | 'failed' | 'rolledback' | null {
  if (servers.some((server) => server.state === 'failed')) return 'failed';
  if (servers.some((server) => server.state === 'rolledback')) return 'rolledback';
  return servers.length > 0 && servers.every((server) => server.state === 'done') ? 'done' : null;
}

export const STEP_STATES = ['running', 'done', 'failed', 'skipped'] as const;
export type StepState = (typeof STEP_STATES)[number];

const PRINTABLE = /^[^\u0000-\u001f\u007f]*$/;

export const progressSchema = z.object({
  state: z.enum(['running', 'done', 'failed', 'rolledback']),
  step: z.string().max(80).regex(PRINTABLE).optional(),
  stepState: z.enum(STEP_STATES).optional(),
  seconds: z.number().int().min(0).max(86_400).optional(),
  code: z.number().int().min(0).max(255).optional(),
  reason: z.enum(['signature', 'licence', 'path', 'disk', 'docker', 'files', 'start', 'images', 'step', 'health', 'interrupted', 'app']).optional(),
  version: z.string().max(60).optional(),
});
export type Progress = z.infer<typeof progressSchema>;

export interface StepRecord {
  name: string;
  state: StepState;
  at: number;
  seconds: number | null;
  code: number | null;
}

export const STEPS_KEPT = 60;

export function withStep(steps: readonly StepRecord[], progress: Progress, now: number): StepRecord[] {
  if (!progress.step) return [...steps];
  const record: StepRecord = { name: progress.step, state: progress.stepState ?? 'running', at: now, seconds: progress.seconds ?? null, code: progress.code ?? null };
  const last = steps[steps.length - 1];
  const kept = last && last.name === record.name && last.state === 'running' ? steps.slice(0, -1) : [...steps];
  return [...kept, { ...record, at: last && last.name === record.name && last.state === 'running' ? last.at : now }].slice(-STEPS_KEPT);
}

export function shownSteps(steps: readonly StepRecord[], over: boolean): StepRecord[] {
  return steps.map((step, index) => (step.state === 'running' && (over || index < steps.length - 1) ? { ...step, state: 'failed' } : step));
}

export const STUCK_AFTER_MS = 2 * 3_600_000;

export const planInputSchema = z
  .object({
    version: z.string().max(60),
    startsAt: z.number('onprem.error.window').int(),
    hours: z.number('onprem.error.windowHours').min(0.5, 'onprem.error.windowHours').max(72, 'onprem.error.windowHours'),
    note: z.string().trim().max(500, 'onprem.error.note').default(''),
    ask: z.boolean().default(true),
    approvedBy: z.string().trim().max(120, 'onprem.error.approvedBy').default(''),
  })
  .refine((input) => input.ask || input.approvedBy.length > 0, { error: 'onprem.error.approvedBy', path: ['approvedBy'] });
export type PlanInput = z.infer<typeof planInputSchema>;
