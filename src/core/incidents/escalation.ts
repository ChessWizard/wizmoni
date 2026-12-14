import { z } from 'zod';
import { SEVERITIES } from '../rules/types';

export const ESCALATION_TARGET_TYPES = ['user', 'schedule', 'channel'] as const;
export type EscalationTargetType = (typeof ESCALATION_TARGET_TYPES)[number];

export const escalationTargetSchema = z.object({
  type: z.enum(ESCALATION_TARGET_TYPES),
  id: z.string().min(1),
});
export type EscalationTarget = z.infer<typeof escalationTargetSchema>;

export const escalationStepSchema = z.object({
  delayMin: z.number().int().min(0).max(1440),
  targets: z.array(escalationTargetSchema).min(1, { message: 'escalation.error.noTargets' }).max(10),
});
export type EscalationStep = z.infer<typeof escalationStepSchema>;

export const escalationPolicySchema = z.object({
  name: z.string().trim().min(1).max(80),
  minSeverity: z.enum(SEVERITIES).default('CRIT'),
  steps: z.array(escalationStepSchema).min(1, { message: 'escalation.error.noSteps' }).max(10),
  repeat: z.number().int().min(0).max(5).default(0),
  isDefault: z.boolean().default(false),
});
export type EscalationPolicyInput = z.input<typeof escalationPolicySchema>;

export const REPEAT_GAP_MIN = 5;

export interface EscalationState {
  step: number;
  round: number;
  nextAt: number | null;
}

export function readSteps(value: unknown): EscalationStep[] {
  const parsed = z.array(escalationStepSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function startEscalation(steps: EscalationStep[], now: number): EscalationState {
  if (!steps.length) return { step: 0, round: 0, nextAt: null };
  return { step: 0, round: 0, nextAt: now + steps[0].delayMin * 60_000 };
}

export function advanceEscalation(steps: EscalationStep[], repeat: number, state: EscalationState, now: number): { paged: number | null; next: EscalationState } {
  if (!steps.length || state.step >= steps.length) return { paged: null, next: { ...state, nextAt: null } };
  const paged = state.step;
  const nextStep = paged + 1;
  if (nextStep < steps.length) return { paged, next: { step: nextStep, round: state.round, nextAt: now + steps[nextStep].delayMin * 60_000 } };
  if (state.round < repeat) return { paged, next: { step: 0, round: state.round + 1, nextAt: now + Math.max(steps[0].delayMin, REPEAT_GAP_MIN) * 60_000 } };
  return { paged, next: { step: steps.length, round: state.round, nextAt: null } };
}

export function escalationPlan(steps: EscalationStep[], repeat: number, from: number): { step: number; round: number; at: number }[] {
  const plan: { step: number; round: number; at: number }[] = [];
  let state = startEscalation(steps, from);
  while (state.nextAt !== null && plan.length < 60) {
    plan.push({ step: state.step, round: state.round, at: state.nextAt });
    state = advanceEscalation(steps, repeat, state, state.nextAt).next;
  }
  return plan;
}
