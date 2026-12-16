import { parse } from 'yaml';
import { z } from 'zod';
import { GIT_REF, INPUT_KEY, inputsSchema } from './model';

export const DISPATCH_INPUT_TYPES = ['string', 'choice', 'boolean', 'number', 'environment'] as const;
export type DispatchInputType = (typeof DISPATCH_INPUT_TYPES)[number];

export interface DispatchField {
  name: string;
  type: DispatchInputType;
  description: string | null;
  required: boolean;
  default: string | null;
  options: string[];
}

export type DispatchSpec = { state: 'ok'; fields: DispatchField[] } | { state: 'none' } | { state: 'invalid' };

export const MAX_DISPATCH_FIELDS = 25;
export const RERUN_WINDOW_MS = 30 * 86_400_000;
export const START_LOOKBACK_MS = 15_000;

function scalar(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function fieldOf(name: string, raw: unknown): DispatchField {
  const def = record(raw) ?? {};
  const declared = scalar(def.type);
  const type: DispatchInputType = (DISPATCH_INPUT_TYPES as readonly string[]).includes(declared ?? '') ? (declared as DispatchInputType) : 'string';
  const options = Array.isArray(def.options) ? def.options.map(scalar).filter((item): item is string => item !== null).slice(0, 200) : [];
  let fallback = scalar(def.default);
  if (type === 'boolean') fallback = fallback === null ? 'false' : fallback === 'true' ? 'true' : 'false';
  const description = scalar(def.description)?.trim() || null;
  return {
    name,
    type,
    description: description ? description.slice(0, 500) : null,
    required: def.required === true || def.required === 'true',
    default: fallback,
    options: type === 'choice' ? options : [],
  };
}

export function dispatchSpec(text: string): DispatchSpec {
  let doc: unknown;
  try {
    doc = parse(text, { maxAliasCount: 100 });
  } catch {
    return { state: 'invalid' };
  }
  const root = record(doc);
  if (!root) return { state: 'invalid' };
  const on = root.on;
  if (on === 'workflow_dispatch') return { state: 'ok', fields: [] };
  if (Array.isArray(on)) return on.includes('workflow_dispatch') ? { state: 'ok', fields: [] } : { state: 'none' };
  const events = record(on);
  if (!events || !('workflow_dispatch' in events)) return { state: 'none' };
  const inputs = record(record(events.workflow_dispatch)?.inputs);
  if (!inputs) return { state: 'ok', fields: [] };
  const fields = Object.entries(inputs)
    .filter(([name]) => INPUT_KEY.test(name))
    .slice(0, MAX_DISPATCH_FIELDS)
    .map(([name, raw]) => fieldOf(name, raw));
  return { state: 'ok', fields };
}

export function initialValues(fields: readonly DispatchField[], saved: Record<string, string>): { values: Record<string, string>; ignored: string[] } {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const kept = saved[field.name];
    if (kept !== undefined) values[field.name] = kept;
    else if (field.default !== null) values[field.name] = field.default;
    else if (field.type === 'choice' && field.required && field.options[0]) values[field.name] = field.options[0];
    else values[field.name] = '';
  }
  const known = new Set(fields.map((field) => field.name));
  return { values, ignored: Object.keys(saved).filter((key) => !known.has(key)) };
}

export const INPUT_PROBLEMS = ['delivery.dispatch.error.unknown', 'delivery.dispatch.error.required', 'delivery.dispatch.error.choice', 'delivery.dispatch.error.boolean', 'delivery.dispatch.error.number', 'delivery.dispatch.error.environment'] as const;
export type InputProblemKey = (typeof INPUT_PROBLEMS)[number];
export interface InputProblem {
  key: InputProblemKey;
  input: string;
}

export function checkInputs(fields: readonly DispatchField[], values: Record<string, string>, environments: readonly string[] | null = null): { inputs: Record<string, string>; problems: InputProblem[] } {
  const problems: InputProblem[] = [];
  const inputs: Record<string, string> = {};
  const known = new Map(fields.map((field) => [field.name, field]));
  for (const key of Object.keys(values)) if (!known.has(key)) problems.push({ key: 'delivery.dispatch.error.unknown', input: key });
  for (const field of fields) {
    const raw = values[field.name] ?? '';
    if (!raw.trim()) {
      if (field.required && field.default === null) problems.push({ key: 'delivery.dispatch.error.required', input: field.name });
      continue;
    }
    if (field.type === 'choice' && field.options.length && !field.options.includes(raw)) problems.push({ key: 'delivery.dispatch.error.choice', input: field.name });
    else if (field.type === 'boolean' && raw !== 'true' && raw !== 'false') problems.push({ key: 'delivery.dispatch.error.boolean', input: field.name });
    else if (field.type === 'number' && !Number.isFinite(Number(raw.trim()))) problems.push({ key: 'delivery.dispatch.error.number', input: field.name });
    else if (field.type === 'environment' && environments?.length && !environments.includes(raw)) problems.push({ key: 'delivery.dispatch.error.environment', input: field.name });
    inputs[field.name] = field.type === 'number' ? raw.trim() : raw;
  }
  return { inputs, problems };
}

export function workflowPathOf(workflow: string): string | null {
  const clean = workflow.split('@')[0].trim();
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(clean)) return clean;
  const file = clean.split('/').pop() ?? '';
  return /\.ya?ml$/.test(file) ? `.github/workflows/${file}` : null;
}

const refSchema = z
  .string()
  .trim()
  .max(200)
  .refine((value) => !value || GIT_REF.test(value), 'delivery.error.ref')
  .transform((value) => value || null)
  .nullable()
  .default(null);

export const startSchema = z.object({
  repositoryId: z.string().trim().min(1),
  workflow: z.string().trim().min(1, 'delivery.dispatch.error.workflow').max(300),
  ref: refSchema,
  inputs: inputsSchema,
});
export type StartInput = z.infer<typeof startSchema>;

export const formSchema = z.object({
  repositoryId: z.string().trim().min(1),
  workflow: z.string().trim().min(1).max(300),
  ref: refSchema,
  linkId: z.string().trim().min(1).nullable().default(null),
});
export type FormInput = z.infer<typeof formSchema>;

export interface StartedRun {
  externalId: string;
  createdAt: number | null;
  event: string;
  branch: string | null;
}

export function pickStarted(runs: readonly StartedRun[], sentAt: number, ref: string): StartedRun | null {
  const fresh = runs.filter((run) => run.event === 'workflow_dispatch' && run.createdAt !== null && run.createdAt >= sentAt - START_LOOKBACK_MS && (!run.branch || run.branch === ref));
  fresh.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return fresh[0] ?? null;
}

export interface DeployHistoryItem {
  runId: string;
  number: number;
  revision: string | null;
  at: number;
  runStartedAt: number | null;
  branch: string | null;
  author: string | null;
  externalRef?: string | null;
}

export type RollbackChoice = { state: 'ready'; current: DeployHistoryItem; target: DeployHistoryItem } | { state: 'expired'; current: DeployHistoryItem; target: DeployHistoryItem } | { state: 'none'; current: DeployHistoryItem | null };

export function rollbackChoice(history: readonly DeployHistoryItem[], now: number, windowMs: number | null = RERUN_WINDOW_MS): RollbackChoice {
  const ordered = [...history].sort((a, b) => b.at - a.at);
  const current = ordered[0] ?? null;
  if (!current) return { state: 'none', current: null };
  const target = ordered.find((item) => item.runId !== current.runId && item.revision && item.revision !== current.revision) ?? null;
  if (!target) return { state: 'none', current };
  const started = target.runStartedAt ?? target.at;
  return { state: windowMs !== null && now - started > windowMs ? 'expired' : 'ready', current, target };
}
