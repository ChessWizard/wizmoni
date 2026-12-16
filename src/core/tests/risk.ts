import type { Guardrails, ScenarioType, TestStep, TestTarget } from './model';
import { isLoadType } from './model';

export const RISK_LEVELS = ['read-only', 'writes', 'load', 'disruptive'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_REASONS = ['writes', 'load', 'disruptive'] as const;
export type RiskReason = (typeof RISK_REASONS)[number];

export const TYPE_RISK: Record<ScenarioType | 'chaos', RiskLevel> = {
  smoke: 'read-only',
  regression: 'read-only',
  contract: 'read-only',
  protocol: 'read-only',
  load: 'load',
  spike: 'load',
  soak: 'load',
  stress: 'load',
  chaos: 'disruptive',
};

export const EXISTING_CAPS = { maxRps: 200, maxDurationSec: 900, abortErrorPct: 20, abortP95Ms: 30_000 };
export const SANDBOX_CAPS = { maxRps: 2000, maxDurationSec: 3600 };

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

export function writesOf(steps: TestStep[]): boolean {
  return steps.some((step) => (step.kind === 'http' ? !READ_METHODS.includes(step.method) : step.op === 'write'));
}

export function scenarioRisk(type: ScenarioType, steps: TestStep[]): { level: RiskLevel; reasons: RiskReason[] } {
  const reasons: RiskReason[] = [];
  if (isLoadType(type)) reasons.push('load');
  if (writesOf(steps)) reasons.push('writes');
  const level: RiskLevel = reasons.includes('load') ? 'load' : reasons.includes('writes') ? 'writes' : TYPE_RISK[type];
  return { level, reasons };
}

export function isRisky(level: RiskLevel): boolean {
  return level !== 'read-only';
}

export function defaultTarget(level: RiskLevel): TestTarget {
  return isRisky(level) ? 'sandbox' : 'existing';
}

export interface GateInput {
  level: RiskLevel;
  target: TestTarget;
  confirm: string;
  expected: string;
  guardrails: Guardrails;
  hasSandbox: boolean;
  canConfigure: boolean;
  scheduled: boolean;
}

export function gateRun(input: GateInput): string | null {
  if (input.target === 'sandbox') return input.hasSandbox ? null : 'tests.error.noSandbox';
  if (!isRisky(input.level)) return null;
  if (input.scheduled) return 'tests.error.scheduleRisky';
  if (!input.canConfigure) return 'tests.error.riskyRole';
  if (input.confirm.trim() !== input.expected) return 'tests.error.confirm';
  const rails = input.guardrails;
  if (rails.maxRps > EXISTING_CAPS.maxRps) return 'tests.error.capRate';
  if (rails.maxDurationSec > EXISTING_CAPS.maxDurationSec) return 'tests.error.capDuration';
  if (rails.abortErrorPct > EXISTING_CAPS.abortErrorPct) return 'tests.error.capErrors';
  if (rails.abortP95Ms > EXISTING_CAPS.abortP95Ms) return 'tests.error.capLatency';
  return null;
}

export function scheduleAllowed(level: RiskLevel, target: TestTarget): boolean {
  return target === 'sandbox' || !isRisky(level);
}

export function effectiveCaps(target: TestTarget, guardrails: Guardrails): { maxRps: number; maxDurationSec: number } {
  const caps = target === 'existing' ? EXISTING_CAPS : SANDBOX_CAPS;
  return { maxRps: Math.min(guardrails.maxRps, caps.maxRps), maxDurationSec: Math.min(guardrails.maxDurationSec, caps.maxDurationSec) };
}
