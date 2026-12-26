import { z } from 'zod';
import type { FlowDefinition, FlowStep, FlowView } from './model';
import { SYSTEM_VARS, exitsOf, isJump, retarget, savedVariables, stepById } from './model';
import { sampleOf } from './sim';
import { sampleValues } from './templates';
import { namesIn } from './text';

export const MAX_TEST_FLOWS = 10;

const step = z.string().trim().max(64).default('');

export const flowPartSchema = z.object({ flow: z.string().trim().min(1).max(64), from: step, to: step });
export type FlowPart = z.infer<typeof flowPartSchema>;

export function wholeFlow(flow: string): FlowPart {
  return { flow, from: '', to: '' };
}

export function isWhole(part: Pick<FlowPart, 'from' | 'to'>): boolean {
  return !part.from && !part.to;
}

export function partOf(definition: FlowDefinition, part: Pick<FlowPart, 'from' | 'to'>): FlowDefinition {
  if (isWhole(part)) return definition;
  return {
    ...definition,
    start: part.from || definition.start,
    steps: part.to ? definition.steps.map((item) => (item.id === part.to ? retarget(item, () => '') : item)) : definition.steps,
  };
}

export function partSteps(definition: FlowDefinition, part: Pick<FlowPart, 'from' | 'to'>): Set<string> {
  const cut = partOf(definition, part);
  const seen = new Set<string>();
  const queue = [cut.start];
  while (queue.length) {
    const id = queue.pop() as string;
    if (!id || seen.has(id)) continue;
    const found = stepById(cut, id);
    if (!found) continue;
    seen.add(id);
    for (const exit of exitsOf(found)) if (exit.to && !isJump(exit.to)) queue.push(exit.to);
  }
  return seen;
}

function sends(step: FlowStep): boolean {
  if (step.kind === 'claude') return step.use === 'answer';
  if (step.kind === 'end' || step.kind === 'handoff') return Boolean(step.text.trim());
  return step.kind === 'message' || step.kind === 'ask' || step.kind === 'form' || step.kind === 'verify' || step.kind === 'flow';
}

export function opensWith(definition: FlowDefinition, part: Pick<FlowPart, 'from' | 'to'>): 'template' | 'mixed' | 'free' {
  const cut = partOf(definition, part);
  const seen = new Set<string>();
  const queue = [cut.start];
  let template = false;
  let free = false;
  while (queue.length) {
    const id = queue.pop() as string;
    const found = id && !seen.has(id) ? stepById(cut, id) : null;
    if (!found) continue;
    seen.add(id);
    if (found.kind === 'template') template = true;
    else if (sends(found)) free = true;
    else for (const exit of exitsOf(found)) if (exit.to && !isJump(exit.to)) queue.push(exit.to);
  }
  return template ? (free ? 'mixed' : 'template') : 'free';
}

export type PartProblem = 'empty' | 'from' | 'to' | 'apart';

export function partProblem(definition: FlowDefinition, part: Pick<FlowPart, 'from' | 'to'>): PartProblem | null {
  if (!definition.steps.length || !stepById(definition, definition.start)) return part.from && stepById(definition, part.from) ? null : 'empty';
  if (part.from && !stepById(definition, part.from)) return 'from';
  if (part.to && !stepById(definition, part.to)) return 'to';
  if (part.to && !partSteps(definition, { from: part.from, to: '' }).has(part.to)) return 'apart';
  return null;
}

const KNOWN = new Set<string>(SYSTEM_VARS);

function namesUsed(item: FlowStep): string[] {
  const tested = item.kind === 'branch' ? item.rules.flatMap((rule) => rule.when.map((condition) => condition.name)) : [];
  return [...namesIn(JSON.stringify(item)), ...tested.filter(Boolean)];
}

export function partInputs(flows: ReadonlyMap<string, FlowView>, parts: readonly FlowPart[]): { name: string; sample: string }[] {
  const out = new Map<string, string>();
  const saved = new Set<string>();
  for (const part of parts) {
    const flow = flows.get(part.flow);
    if (!flow) continue;
    const ids = partSteps(flow.definition, part);
    const steps = flow.definition.steps.filter((item) => ids.has(item.id));
    const samples = sampleValues(flow.definition);
    const own = new Set(savedVariables({ ...flow.definition, steps }));
    for (const name of steps.flatMap(namesUsed)) {
      if (name.includes('.') || KNOWN.has(name) || own.has(name) || saved.has(name) || out.has(name)) continue;
      out.set(name, samples[name] ?? sampleOf(name));
    }
    for (const name of own) saved.add(name);
  }
  return [...out].map(([name, sample]) => ({ name, sample }));
}
