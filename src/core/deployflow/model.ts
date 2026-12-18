import { z } from 'zod';

export const STEP_KINDS = ['deploy', 'test', 'gate', 'approval', 'wait'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export const GATE_CHECKS = ['regression', 'findings'] as const;
export type GateCheck = (typeof GATE_CHECKS)[number];

export const GATE_SEVERITIES = ['WARN', 'CRIT'] as const;
export const ON_FAILURE = ['stop', 'continue'] as const;

export const MAX_STEPS = 40;
export const MAX_NEEDS = 20;
export const MAX_PARALLEL = 10;
export const STEP_ID = /^[a-z][a-z0-9-]{0,39}$/;

const stepId = z.string().trim().regex(STEP_ID, 'deployflow.error.stepId');
const id = z.string().trim().min(1).max(64);

const baseStep = {
  id: stepId,
  name: z.string().trim().min(1, 'deployflow.error.stepName').max(80, 'deployflow.error.stepName'),
  needs: z.array(stepId).max(MAX_NEEDS).default([]),
  onFailure: z.enum(ON_FAILURE).default('stop'),
  timeoutMin: z.number().int().min(1).max(720).default(60),
};

export const deployStepSchema = z.object({
  ...baseStep,
  kind: z.literal('deploy'),
  linkId: id,
  ref: z.string().trim().max(255).nullable().default(null),
  inputs: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/), z.string().max(2000)).default({}),
});

export const testStepSchema = z.object({
  ...baseStep,
  kind: z.literal('test'),
  scenarioId: id,
});

export const gateStepSchema = z.object({
  ...baseStep,
  kind: z.literal('gate'),
  resourceId: id,
  check: z.enum(GATE_CHECKS).default('regression'),
  minutes: z.number().int().min(1).max(240).default(10),
  severity: z.enum(GATE_SEVERITIES).default('CRIT'),
});

export const approvalStepSchema = z.object({
  ...baseStep,
  kind: z.literal('approval'),
  note: z.string().trim().max(500).default(''),
});

export const waitStepSchema = z.object({
  ...baseStep,
  kind: z.literal('wait'),
  minutes: z.number().int().min(1).max(720).default(5),
});

export const stepSchema = z.discriminatedUnion('kind', [deployStepSchema, testStepSchema, gateStepSchema, approvalStepSchema, waitStepSchema]);
export type FlowStep = z.infer<typeof stepSchema>;
export type DeployStep = z.infer<typeof deployStepSchema>;
export type TestStep = z.infer<typeof testStepSchema>;
export type GateStep = z.infer<typeof gateStepSchema>;

export const flowDefinitionSchema = z.object({
  steps: z.array(stepSchema).min(1, 'deployflow.error.noSteps').max(MAX_STEPS),
  parallel: z.number().int().min(1).max(MAX_PARALLEL).default(4),
  rollbackOnFailure: z.boolean().default(false),
});
export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;

export const flowInputSchema = z.object({
  name: z.string().trim().min(1, 'deployflow.error.name').max(80, 'deployflow.error.name'),
  description: z.string().trim().max(2000).default(''),
  definition: flowDefinitionSchema,
});
export type FlowInput = z.input<typeof flowInputSchema>;

export interface GraphIssue {
  key: 'deployflow.error.duplicateStep' | 'deployflow.error.unknownNeed' | 'deployflow.error.selfNeed' | 'deployflow.error.cycle';
  step: string;
  other?: string;
}

export function graphIssues(steps: readonly Pick<FlowStep, 'id' | 'needs'>[]): GraphIssue[] {
  const issues: GraphIssue[] = [];
  const ids = new Set<string>();
  for (const step of steps) {
    if (ids.has(step.id)) issues.push({ key: 'deployflow.error.duplicateStep', step: step.id });
    ids.add(step.id);
  }
  for (const step of steps) {
    for (const need of step.needs) {
      if (need === step.id) issues.push({ key: 'deployflow.error.selfNeed', step: step.id });
      else if (!ids.has(need)) issues.push({ key: 'deployflow.error.unknownNeed', step: step.id, other: need });
    }
  }
  if (issues.length) return issues;
  const cycle = findCycle(steps);
  if (cycle) issues.push({ key: 'deployflow.error.cycle', step: cycle[0], other: cycle.join(' → ') });
  return issues;
}

function findCycle(steps: readonly Pick<FlowStep, 'id' | 'needs'>[]): string[] | null {
  const needs = new Map(steps.map((step) => [step.id, step.needs]));
  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const visit = (node: string): string[] | null => {
    const seen = state.get(node);
    if (seen === 'done') return null;
    if (seen === 'visiting') return [...path.slice(path.indexOf(node)), node];
    state.set(node, 'visiting');
    path.push(node);
    for (const need of needs.get(node) ?? []) {
      const found = visit(need);
      if (found) return found;
    }
    path.pop();
    state.set(node, 'done');
    return null;
  };
  for (const step of steps) {
    const found = visit(step.id);
    if (found) return found;
  }
  return null;
}

export function layersOf(steps: readonly Pick<FlowStep, 'id' | 'needs'>[]): string[][] {
  const depth = new Map<string, number>();
  const needs = new Map(steps.map((step) => [step.id, step.needs]));
  const depthOf = (node: string, trail: Set<string>): number => {
    const known = depth.get(node);
    if (known !== undefined) return known;
    if (trail.has(node)) return 0;
    trail.add(node);
    const value = Math.max(-1, ...(needs.get(node) ?? []).filter((need) => needs.has(need)).map((need) => depthOf(need, trail))) + 1;
    trail.delete(node);
    depth.set(node, value);
    return value;
  };
  const layers: string[][] = [];
  for (const step of steps) {
    const value = depthOf(step.id, new Set());
    (layers[value] ??= []).push(step.id);
  }
  return layers.filter(Boolean);
}

export function ancestorsOf(steps: readonly Pick<FlowStep, 'id' | 'needs'>[], id: string): Set<string> {
  const needs = new Map(steps.map((step) => [step.id, step.needs]));
  const out = new Set<string>();
  const stack = [...(needs.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop() as string;
    if (out.has(next)) continue;
    out.add(next);
    stack.push(...(needs.get(next) ?? []));
  }
  return out;
}

export function nextStepId(steps: readonly Pick<FlowStep, 'id'>[], base: string): string {
  const clean =
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/^[^a-z]+/, '')
      .slice(0, 32) || 'step';
  const taken = new Set(steps.map((step) => step.id));
  if (!taken.has(clean)) return clean;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${clean}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${clean}-${Date.now() % 100000}`;
}
