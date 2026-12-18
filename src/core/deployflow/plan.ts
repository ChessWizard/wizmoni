import { z } from 'zod';
import type { OutputLanguage } from '../claude/prompts';
import { languageInstruction } from '../claude/prompts';
import { isTimeZone, parseCron } from '../flows/cron';
import type { FlowDefinition, FlowStep } from './model';
import { GATE_CHECKS, MAX_PARALLEL, MAX_STEPS, STEP_KINDS, graphIssues, nextStepId, stepSchema } from './model';
import type { LinkFact } from './preflight';

const plannedStepSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(STEP_KINDS),
  needs: z.array(z.string()).default([]),
  onFailure: z.enum(['stop', 'continue']).nullable().default(null),
  timeoutMin: z.number().nullable().default(null),
  linkId: z.string().nullable().default(null),
  ref: z.string().nullable().default(null),
  scenarioId: z.string().nullable().default(null),
  resourceId: z.string().nullable().default(null),
  check: z.enum(GATE_CHECKS).nullable().default(null),
  minutes: z.number().nullable().default(null),
  note: z.string().nullable().default(null),
});

export const flowPlanSchema = z.object({
  name: z.string(),
  summary: z.string(),
  parallel: z.number().nullable().default(null),
  rollbackOnFailure: z.boolean().nullable().default(null),
  steps: z.array(plannedStepSchema),
  gaps: z.array(z.string()).default([]),
  schedule: z.object({ cron: z.string(), timeZone: z.string().nullable().default(null) }).nullable().default(null),
});
export type FlowPlan = z.infer<typeof flowPlanSchema>;

export const FLOW_PLAN_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(flowPlanSchema));

export const FLOW_PLAN_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"name": string, "summary": string, "parallel": number|null, "rollbackOnFailure": boolean|null, "gaps": string[], "schedule": {"cron": string, "timeZone": string|null}|null, "steps": [{"id": string, "name": string, "kind": "deploy"|"test"|"gate"|"approval"|"wait", "needs": string[], "onFailure": "stop"|"continue"|null, "timeoutMin": number|null, "linkId": string|null, "ref": string|null, "scenarioId": string|null, "resourceId": string|null, "check": "regression"|"findings"|null, "minutes": number|null, "note": string|null}]}`;

export interface PlanCatalog {
  links: LinkFact[];
  scenarios: { id: string; name: string; type: string; resourceId: string | null; resourceName: string | null }[];
  resources: { id: string; name: string; kind: string }[];
  uses: { from: string; to: string }[];
}

export function catalogBlock(catalog: PlanCatalog): string {
  const name = new Map(catalog.resources.map((resource) => [resource.id, resource.name]));
  const lines = ['<deploy_targets>'];
  if (!catalog.links.length) lines.push('none');
  for (const link of catalog.links) {
    lines.push(`- linkId ${link.id}: deploys ${link.resourceName} (resourceId ${link.resourceId}) from ${link.repository} with ${link.workflow ?? 'no workflow'}${link.environment ? `, environment ${link.environment}` : ''}${link.tagPattern && !link.ref ? `, needs a tag matching ${link.tagPattern} as ref` : ''}`);
  }
  lines.push('</deploy_targets>', '<test_scenarios>');
  if (!catalog.scenarios.length) lines.push('none');
  for (const scenario of catalog.scenarios) lines.push(`- scenarioId ${scenario.id}: ${scenario.name} (${scenario.type})${scenario.resourceName ? ` on ${scenario.resourceName}` : ''}`);
  lines.push('</test_scenarios>', '<resources>');
  for (const resource of catalog.resources) lines.push(`- resourceId ${resource.id}: ${resource.name} (${resource.kind})`);
  lines.push('</resources>', '<dependencies>');
  if (!catalog.uses.length) lines.push('none');
  for (const edge of catalog.uses) lines.push(`- ${name.get(edge.from) ?? edge.from} uses ${name.get(edge.to) ?? edge.to}`);
  lines.push('</dependencies>');
  return lines.join('\n');
}

export function flowInstruction(language: OutputLanguage, current: boolean): string {
  return [
    current
      ? 'Change the release flow in <current_flow> as <flow_request> asks, keeping the steps the request does not touch.'
      : 'Design a release flow for <flow_request>: the steps that ship the changes across the services listed in <deploy_targets>, and the checks that prove each one works before the next goes out.',
    'A flow is a graph of steps. Each step has a short id (lowercase letters, digits and hyphens, starting with a letter, at most 40 characters), a readable name, and needs: the ids of the steps that must finish first. Steps whose needs are done run at the same time, so order steps with needs only where one really has to wait for another, and leave independent services parallel.',
    'Step kinds:',
    '- deploy: starts the deploy pipeline of one entry in <deploy_targets>. linkId is that entry\'s linkId, never invented; ref is a branch or tag only when the request names one or the entry needs a tag, otherwise null.',
    '- test: runs one scenario from <test_scenarios> by scenarioId and passes only if it passes. Use it after the deploys it verifies.',
    '- gate: watches a resource after its deploy. check "regression" waits for wizmoni\'s comparison of the resource before and after its deploy and fails if it got worse; check "findings" watches minutes (1-240) and fails if a finding of severity CRIT opens on the resource. resourceId from <resources>.',
    '- approval: waits until a person approves in wizmoni; note says what to look at. Use it only where the request asks for a human decision, such as before production.',
    '- wait: pauses for minutes (1-720).',
    'Deploy what a service uses before the service itself, following <dependencies>: when A uses B and both are deployed, the step deploying A needs the step deploying B, or a check after it. Put a gate or a test after every deploy unless the request says not to.',
    'onFailure is "stop" (default; the steps after it do not run) or "continue" for an optional step. timeoutMin is how long a step may take, 60 when unsure. parallel is how many steps may run at once (1 to ' + MAX_PARALLEL + ', 4 when unsure). rollbackOnFailure is true only when the request asks to undo deploys when the flow fails.',
    `Use at most ${MAX_STEPS} steps. Fields that do not apply to a step's kind are null. When the request needs something the catalog does not have — a service without a deploy target, a test that does not exist — leave it out and say so in gaps, one sentence each.`,
    'name is a short title for the flow; summary says in two or three sentences what runs in which order and why.',
    'schedule is set only when the request says when the flow should run by itself, such as "every night at 2" or "Sundays at 03:00": cron is a five-field cron expression (minute hour day-of-month month day-of-week) and timeZone the IANA time zone the request names, or null. Otherwise schedule is null.',
    languageInstruction(language),
  ].join('\n');
}

export function currentFlowBlock(definition: FlowDefinition): string {
  return `<current_flow>\n${JSON.stringify(definition)}\n</current_flow>`;
}

export interface Dropped {
  step: string;
  reason: 'kind' | 'link' | 'scenario' | 'resource' | 'invalid' | 'limit';
}

export interface PlannedFlow {
  name: string;
  summary: string;
  definition: FlowDefinition;
  dropped: Dropped[];
  gaps: string[];
  schedule: { cron: string; timeZone: string | null } | null;
}

function clamp(value: number | null, min: number, max: number, fallback: number): number {
  return value === null || !Number.isFinite(value) ? fallback : Math.max(min, Math.min(max, Math.round(value)));
}

export function plannedFlow(plan: FlowPlan, catalog: PlanCatalog): PlannedFlow {
  const links = new Set(catalog.links.map((link) => link.id));
  const scenarios = new Set(catalog.scenarios.map((scenario) => scenario.id));
  const resources = new Set(catalog.resources.map((resource) => resource.id));
  const dropped: Dropped[] = [];
  const renamed = new Map<string, string>();
  const steps: FlowStep[] = [];
  const wanted = new Map<string, string[]>();
  for (const raw of plan.steps) {
    if (steps.length >= MAX_STEPS) {
      dropped.push({ step: raw.name || raw.id, reason: 'limit' });
      continue;
    }
    const id = nextStepId(steps, raw.id || raw.name);
    const base = { id, name: (raw.name || raw.id).trim().slice(0, 80) || id, needs: [] as string[], onFailure: raw.onFailure ?? 'stop', timeoutMin: clamp(raw.timeoutMin, 1, 720, 60) };
    let candidate: unknown;
    if (raw.kind === 'deploy') {
      if (!raw.linkId || !links.has(raw.linkId)) {
        dropped.push({ step: base.name, reason: 'link' });
        continue;
      }
      candidate = { ...base, kind: 'deploy', linkId: raw.linkId, ref: raw.ref?.trim() || null, inputs: {} };
    } else if (raw.kind === 'test') {
      if (!raw.scenarioId || !scenarios.has(raw.scenarioId)) {
        dropped.push({ step: base.name, reason: 'scenario' });
        continue;
      }
      candidate = { ...base, kind: 'test', scenarioId: raw.scenarioId };
    } else if (raw.kind === 'gate') {
      if (!raw.resourceId || !resources.has(raw.resourceId)) {
        dropped.push({ step: base.name, reason: 'resource' });
        continue;
      }
      candidate = { ...base, kind: 'gate', resourceId: raw.resourceId, check: raw.check ?? 'regression', minutes: clamp(raw.minutes, 1, 240, 10), severity: 'CRIT' };
    } else if (raw.kind === 'approval') {
      candidate = { ...base, kind: 'approval', note: (raw.note ?? '').slice(0, 500) };
    } else {
      candidate = { ...base, kind: 'wait', minutes: clamp(raw.minutes, 1, 720, 5) };
    }
    const parsed = stepSchema.safeParse(candidate);
    if (!parsed.success) {
      dropped.push({ step: base.name, reason: 'invalid' });
      continue;
    }
    if (raw.id && raw.id !== id) renamed.set(raw.id, id);
    wanted.set(id, raw.needs);
    steps.push(parsed.data);
  }
  const kept = new Set(steps.map((step) => step.id));
  const droppedIds = new Set(plan.steps.map((step) => step.id).filter((value) => !kept.has(renamed.get(value) ?? value)));
  const dropNeeds = (step: FlowStep, needs: string[]): string[] => {
    const out = new Set<string>();
    const seen = new Set<string>();
    const pending = [...needs];
    while (pending.length) {
      const need = pending.shift() as string;
      if (seen.has(need)) continue;
      seen.add(need);
      const target = renamed.get(need) ?? need;
      if (kept.has(target) && target !== step.id) out.add(target);
      else if (droppedIds.has(need)) pending.push(...(plan.steps.find((item) => item.id === need)?.needs ?? []));
    }
    return [...out];
  };
  for (const step of steps) step.needs = dropNeeds(step, wanted.get(step.id) ?? []);
  if (graphIssues(steps).some((issue) => issue.key === 'deployflow.error.cycle')) {
    const order = new Map(steps.map((step, index) => [step.id, index]));
    for (const step of steps) step.needs = step.needs.filter((need) => (order.get(need) ?? 0) < (order.get(step.id) ?? 0));
  }
  return {
    name: plan.name.trim().slice(0, 80) || 'Release flow',
    summary: plan.summary.trim().slice(0, 2000),
    definition: { steps, parallel: clamp(plan.parallel, 1, MAX_PARALLEL, 4), rollbackOnFailure: plan.rollbackOnFailure === true },
    dropped,
    gaps: plan.gaps.map((gap) => gap.trim()).filter(Boolean).slice(0, 20),
    schedule: plan.schedule && parseCron(plan.schedule.cron.trim()) ? { cron: plan.schedule.cron.trim(), timeZone: plan.schedule.timeZone && isTimeZone(plan.schedule.timeZone) ? plan.schedule.timeZone : null } : null,
  };
}
