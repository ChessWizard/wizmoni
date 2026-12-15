import type { Effort } from './prompts';
import { EFFORTS } from './prompts';

export const FAILURE_REASONS = ['budget', 'context', 'transient', 'shape'] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export class StructuredFailure extends Error {
  constructor(
    message: string,
    readonly reason: FailureReason,
  ) {
    super(message);
    this.name = 'StructuredFailure';
  }
}

export interface Attempt {
  effort: Effort;
  share: number;
}

export interface TriedAttempt extends Attempt {
  reason: FailureReason | null;
  error: string;
}

export const MAX_ATTEMPTS = 3;
const MIN_SHARE = 0.25;

function lowerEffort(effort: Effort): Effort | null {
  const index = EFFORTS.indexOf(effort);
  const medium = EFFORTS.indexOf('medium');
  if (index > medium) return 'medium';
  return index > 0 ? EFFORTS[index - 1] : null;
}

function smallerInput(current: Attempt): Attempt | null {
  return current.share / 2 >= MIN_SHARE ? { ...current, share: current.share / 2 } : null;
}

export function nextAttempt(current: Attempt, reason: FailureReason | null, tried: number): Attempt | null {
  if (!reason || tried >= MAX_ATTEMPTS) return null;
  if (reason === 'context') return smallerInput(current);
  if (reason === 'budget') {
    const effort = lowerEffort(current.effort);
    return effort ? { ...current, effort } : smallerInput(current);
  }
  return { ...current };
}

export function failureReason(error: unknown): FailureReason | null {
  return error instanceof StructuredFailure ? error.reason : null;
}
