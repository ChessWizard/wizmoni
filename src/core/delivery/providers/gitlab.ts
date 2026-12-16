import { parseAllDocuments } from 'yaml';
import { z } from 'zod';
import type { DispatchField } from '../dispatch';
import { MAX_DISPATCH_FIELDS } from '../dispatch';
import type { RunRecord } from '../github';
import { stamp } from '../github';
import type { ParsedLog } from '../logs';
import { stripAnsi } from '../logs';
import type { PipelineState } from '../model';
import { INPUT_KEY, stateFacts } from '../model';
import type { ProviderJob, ProviderPending, TextSection } from './common';
import { clip, reduceNeeds, sectionedLog, spanMs } from './common';

export const GITLAB_DEFAULT_URL = 'https://gitlab.com';
export const GITLAB_CI_FILE = '.gitlab-ci.yml';

const TOKEN = z.string().trim().min(20, 'delivery.error.token').max(400, 'delivery.error.token').regex(/^[A-Za-z0-9_\-.]+$/, 'delivery.error.token');

export function gitlabBase(value: string | null | undefined): string {
  const text = (value ?? '').trim().replace(/\/+$/, '').replace(/\/api\/v4$/, '');
  return text || GITLAB_DEFAULT_URL;
}

export const gitlabConnectionSchema = z.object({
  name: z.string().trim().min(1, 'delivery.error.name').max(60, 'delivery.error.name'),
  token: TOKEN,
  baseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((value) => !value || /^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(value), 'delivery.provider.gitlab.error.baseUrl')
    .transform((value) => gitlabBase(value))
    .default(GITLAB_DEFAULT_URL),
});
export type GitLabConnectionInput = z.infer<typeof gitlabConnectionSchema>;

export interface GlUser {
  id?: number;
  username?: string | null;
  name?: string | null;
}

export interface GlPipeline {
  id: number;
  iid?: number | null;
  name?: string | null;
  status: string;
  source?: string | null;
  ref?: string | null;
  sha?: string | null;
  tag?: boolean | null;
  web_url?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  user?: GlUser | null;
}

export interface GlJob {
  id: number;
  name: string;
  stage?: string | null;
  status: string;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  web_url?: string | null;
  allow_failure?: boolean | null;
  runner?: { id?: number; description?: string | null } | null;
  pipeline?: { id: number } | null;
}

export interface GlDeployment {
  id: number;
  iid?: number | null;
  ref?: string | null;
  sha?: string | null;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
  user?: GlUser | null;
  environment?: { id?: number; name?: string | null } | null;
  deployable?: {
    id: number;
    name?: string | null;
    status?: string | null;
    started_at?: string | null;
    finished_at?: string | null;
    pipeline?: { id: number; ref?: string | null; sha?: string | null; web_url?: string | null } | null;
  } | null;
}

export interface GlProject {
  id: number;
  path_with_namespace: string;
  path: string;
  namespace?: { full_path?: string | null } | null;
  default_branch?: string | null;
  visibility?: string | null;
  description?: string | null;
  web_url?: string | null;
  last_activity_at?: string | null;
  archived?: boolean | null;
  ci_config_path?: string | null;
}

export interface GlToken {
  name?: string | null;
  scopes?: string[] | null;
  expires_at?: string | null;
}

export interface GitLabMeta {
  ciConfigPath?: string | null;
  projectId?: number | null;
}

export function splitProjectPath(value: string): { owner: string; name: string } | null {
  const text = value
    .trim()
    .replace(/^https:\/\/[^/]+\//, '')
    .replace(/\.git$/, '')
    .replace(/\/-\/.*$/, '')
    .replace(/\/+$/, '');
  if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+){1,20}$/.test(text) || text.length > 255) return null;
  const at = text.lastIndexOf('/');
  return { owner: text.slice(0, at), name: text.slice(at + 1) };
}

export function ciConfigPath(meta: GitLabMeta | null | undefined): string {
  const path = meta?.ciConfigPath?.trim();
  if (!path || path.includes('@') || /^https?:/.test(path)) return GITLAB_CI_FILE;
  return path.slice(0, 300);
}

export function gitlabState(status: string | null | undefined): PipelineState {
  switch (status) {
    case 'success':
      return 'success';
    case 'failed':
      return 'failure';
    case 'canceled':
      return 'cancelled';
    case 'skipped':
      return 'skipped';
    case 'manual':
    case 'scheduled':
      return 'waiting';
    case 'running':
    case 'canceling':
      return 'running';
    case 'created':
    case 'pending':
    case 'preparing':
    case 'waiting_for_resource':
    case 'waiting_for_callback':
      return 'queued';
    default:
      return 'neutral';
  }
}

export function gitlabRunRecord(pipeline: GlPipeline, path: string, attempt = 1): RunRecord {
  const state = gitlabState(pipeline.status);
  const facts = stateFacts(state);
  const file = path.split('/').pop() || path;
  return {
    externalId: String(pipeline.id),
    number: pipeline.iid ?? pipeline.id,
    attempt,
    workflow: (clip(pipeline.name, 200) ?? file).slice(0, 200),
    workflowPath: path,
    title: clip(pipeline.name, 300),
    event: (pipeline.source ?? 'push').slice(0, 60),
    branch: clip(pipeline.ref, 200),
    sha: pipeline.sha ?? null,
    actor: pipeline.user?.username ?? null,
    status: facts.status,
    conclusion: facts.conclusion,
    url: pipeline.web_url ?? null,
    pullNumbers: [],
    startedAt: stamp(pipeline.started_at) ?? stamp(pipeline.created_at),
    finishedAt: facts.status === 'completed' ? (stamp(pipeline.finished_at) ?? stamp(pipeline.updated_at)) : null,
  };
}

const RESERVED = new Set(['image', 'services', 'stages', 'types', 'before_script', 'after_script', 'variables', 'cache', 'include', 'workflow', 'default', 'spec']);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function scalar(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

interface CiDocuments {
  header: Record<string, unknown> | null;
  body: Record<string, unknown> | null;
}

function ciDocuments(text: string): CiDocuments | null {
  let docs;
  try {
    docs = parseAllDocuments(text);
  } catch {
    return null;
  }
  const list = Array.isArray(docs) ? docs : [];
  if (list.some((doc) => doc.errors.length)) return null;
  let values: unknown[];
  try {
    values = list.map((doc) => doc.toJS({ maxAliasCount: 100 }) as unknown);
  } catch {
    return null;
  }
  const first = record(values[0]);
  if (first && 'spec' in first && Object.keys(first).length === 1) return { header: record(first.spec), body: record(values[1]) };
  return { header: null, body: first };
}

export interface CiJobSpec {
  stage: string | null;
  needs: string[] | null;
}

export interface CiSpec {
  stages: string[];
  jobs: Map<string, CiJobSpec>;
}

function needsOf(value: unknown): string[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') out.push(item);
    else {
      const entry = record(item);
      if (entry && typeof entry.job === 'string' && entry.project === undefined && entry.pipeline === undefined) out.push(entry.job);
    }
  }
  return out;
}

export function gitlabCiSpec(text: string): CiSpec | null {
  const docs = ciDocuments(text);
  if (!docs?.body) return null;
  const stages = Array.isArray(docs.body.stages) ? docs.body.stages.filter((item): item is string => typeof item === 'string') : [];
  const jobs = new Map<string, CiJobSpec>();
  for (const [key, raw] of Object.entries(docs.body)) {
    if (key.startsWith('.') || RESERVED.has(key)) continue;
    const job = record(raw);
    if (!job) continue;
    jobs.set(key, { stage: typeof job.stage === 'string' ? job.stage : null, needs: needsOf(job.needs) });
  }
  return { stages, jobs };
}

export function ciJobKey(name: string, known: ReadonlyMap<string, CiJobSpec> | null): string {
  if (known?.has(name)) return name;
  const parallel = name.replace(/ \d+\/\d+$/, '');
  if (known?.has(parallel)) return parallel;
  const matrix = name.replace(/: \[.*\]$/, '');
  if (known?.has(matrix)) return matrix;
  return parallel === name ? matrix : parallel;
}

function stageOrder(jobs: readonly GlJob[], spec: CiSpec | null): string[] {
  const seen = new Map<string, number>();
  for (const job of jobs) {
    const stage = job.stage ?? '';
    seen.set(stage, Math.min(seen.get(stage) ?? Number.MAX_SAFE_INTEGER, job.id));
  }
  const declared = (spec?.stages ?? []).filter((stage) => seen.has(stage));
  const rest = [...seen.entries()].filter(([stage]) => !declared.includes(stage)).sort((a, b) => a[1] - b[1]).map(([stage]) => stage);
  const order = [...declared, ...rest];
  const preIndex = order.indexOf('.pre');
  if (preIndex > 0) order.unshift(...order.splice(preIndex, 1));
  const postIndex = order.indexOf('.post');
  if (postIndex >= 0 && postIndex < order.length - 1) order.push(...order.splice(postIndex, 1));
  return order;
}

export function gitlabJobs(jobs: readonly GlJob[], spec: CiSpec | null, now = Date.now()): ProviderJob[] {
  const order = stageOrder(jobs, spec);
  const stageIndex = new Map(order.map((stage, index) => [stage, index]));
  const keyed = jobs.map((job) => ({ job, key: ciJobKey(job.name, spec?.jobs ?? null) }));
  const explicit = keyed.some(({ key }) => spec?.jobs.get(key)?.needs);
  let needsByKey = new Map<string, string[]>();
  if (explicit) {
    const keysByStage = new Map<number, Set<string>>();
    for (const { job, key } of keyed) {
      const index = stageIndex.get(job.stage ?? '') ?? 0;
      const set = keysByStage.get(index) ?? new Set<string>();
      set.add(key);
      keysByStage.set(index, set);
    }
    const entries = [...new Map(keyed.map(({ job, key }) => [key, job])).entries()].map(([key, job]) => {
      const declared = spec?.jobs.get(key)?.needs ?? null;
      if (declared) return { key, needs: declared, implicit: false };
      const index = stageIndex.get(job.stage ?? '') ?? 0;
      const earlier: string[] = [];
      for (const [stage, keys] of keysByStage) if (stage < index) earlier.push(...keys);
      return { key, needs: earlier, implicit: true };
    });
    needsByKey = reduceNeeds(entries);
  }
  const sorted = [...keyed].sort((a, b) => (stageIndex.get(a.job.stage ?? '') ?? 0) - (stageIndex.get(b.job.stage ?? '') ?? 0) || a.job.id - b.job.id);
  return sorted.map(({ job, key }) => {
    const startedAt = stamp(job.started_at);
    const finishedAt = stamp(job.finished_at);
    const state = gitlabState(job.status);
    return {
      id: job.id,
      name: job.name,
      key,
      needs: needsByKey.get(key) ?? [],
      group: job.stage ?? null,
      state,
      startedAt: startedAt?.getTime() ?? null,
      finishedAt: finishedAt?.getTime() ?? null,
      durationMs: spanMs(startedAt, finishedAt ?? (startedAt && state === 'running' ? new Date(now) : null)),
      url: job.web_url ?? null,
      runner: job.runner?.description ?? null,
      steps: [],
    };
  });
}

export function gitlabPending(jobs: readonly GlJob[]): ProviderPending[] {
  return jobs.filter((job) => job.status === 'manual').map((job) => ({ id: job.id, name: job.name, canApprove: true, reviewers: [], waitTimerMin: null }));
}

export type GitLabFieldKind = 'input' | 'number' | 'boolean' | 'array' | 'variable';

export interface GitLabStartSpec {
  fields: DispatchField[];
  kinds: Record<string, GitLabFieldKind>;
}

function inputField(name: string, raw: unknown): { field: DispatchField; kind: GitLabFieldKind } {
  const def = record(raw) ?? {};
  const declared = scalar(def.type) ?? 'string';
  const options = Array.isArray(def.options) ? def.options.map(scalar).filter((item): item is string => item !== null).slice(0, 200) : [];
  const hasDefault = 'default' in def && def.default !== null;
  let fallback: string | null = null;
  if (hasDefault) fallback = Array.isArray(def.default) || record(def.default) ? JSON.stringify(def.default) : scalar(def.default);
  const description = clip(scalar(def.description), 500);
  if (declared === 'boolean') return { field: { name, type: 'boolean', description, required: false, default: fallback === 'true' ? 'true' : 'false', options: [] }, kind: 'boolean' };
  if (declared === 'array') return { field: { name, type: 'string', description, required: !hasDefault, default: fallback, options: [] }, kind: 'array' };
  const kind: GitLabFieldKind = declared === 'number' ? 'number' : 'input';
  if (options.length) return { field: { name, type: 'choice', description, required: !hasDefault, default: fallback, options }, kind };
  return { field: { name, type: declared === 'number' ? 'number' : 'string', description, required: !hasDefault, default: fallback, options: [] }, kind };
}

export function gitlabStartSpec(text: string): GitLabStartSpec | null {
  const docs = ciDocuments(text);
  if (!docs) return null;
  const fields: DispatchField[] = [];
  const kinds: Record<string, GitLabFieldKind> = {};
  const inputs = record(docs.header?.inputs);
  for (const [name, raw] of Object.entries(inputs ?? {})) {
    if (!INPUT_KEY.test(name) || fields.length >= MAX_DISPATCH_FIELDS) continue;
    const made = inputField(name, raw);
    fields.push(made.field);
    kinds[name] = made.kind;
  }
  const variables = record(docs.body?.variables);
  for (const [name, raw] of Object.entries(variables ?? {})) {
    const def = record(raw);
    if (!def || !('description' in def) || !INPUT_KEY.test(name) || name in kinds || fields.length >= MAX_DISPATCH_FIELDS) continue;
    const options = Array.isArray(def.options) ? def.options.map(scalar).filter((item): item is string => item !== null).slice(0, 200) : [];
    fields.push({ name, type: options.length ? 'choice' : 'string', description: clip(scalar(def.description), 500), required: false, default: scalar(def.value), options });
    kinds[name] = 'variable';
  }
  return { fields, kinds };
}

export function gitlabStartBody(ref: string, values: Record<string, string>, kinds: Record<string, GitLabFieldKind>): { ref: string; variables?: { key: string; value: string }[]; inputs?: Record<string, unknown> } {
  const variables: { key: string; value: string }[] = [];
  const inputs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values)) {
    const kind = kinds[name] ?? 'variable';
    if (kind === 'variable') variables.push({ key: name, value });
    else if (kind === 'number') inputs[name] = Number(value);
    else if (kind === 'boolean') inputs[name] = value === 'true';
    else if (kind === 'array') {
      try {
        inputs[name] = JSON.parse(value) as unknown;
      } catch {
        inputs[name] = value;
      }
    } else inputs[name] = value;
  }
  return { ref, ...(variables.length ? { variables } : {}), ...(Object.keys(inputs).length ? { inputs } : {}) };
}

const SECTION_START = /^section_start:(\d+):([^\s[\r]+)(?:\[[^\]]*\])?\r?(.*)$/;
const SECTION_END = /^section_end:(\d+):([^\s\r]+)\r?(.*)$/;
const RUNNER_STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) [0-9a-f]{2}[OE]\+?\s?/;

export function gitlabTrace(text: string): ParsedLog {
  const sections: TextSection[] = [];
  const stack: { name: string; section: TextSection }[] = [];
  const continued = new Set<TextSection>();
  let current: TextSection | null = null;
  const open = (name: string, continuation = false): TextSection => {
    const section: TextSection = { name, state: null, lines: [] };
    sections.push(section);
    if (continuation) continued.add(section);
    return section;
  };
  const rows = text.split('\n');
  if (rows.length && rows[rows.length - 1] === '') rows.pop();
  for (const raw of rows) {
    let line = raw.replace(/\r$/, '');
    let at: number | null = null;
    const stampMatch = RUNNER_STAMP.exec(line);
    if (stampMatch) {
      const parsed = Date.parse(stampMatch[1]);
      at = Number.isFinite(parsed) ? parsed : null;
      line = line.slice(stampMatch[0].length);
    }
    line = stripAnsi(line);
    let marked = false;
    let scanning = true;
    while (scanning) {
      const end = SECTION_END.exec(line);
      if (end) {
        marked = true;
        const index = stack.map((entry) => entry.name).lastIndexOf(end[2]);
        if (index >= 0) stack.splice(index);
        const parent = stack[stack.length - 1];
        current = parent ? open(parent.section.name, true) : null;
        if (parent) parent.section = current as TextSection;
        line = end[3] ?? '';
        continue;
      }
      const start = SECTION_START.exec(line);
      if (start) {
        marked = true;
        current = open(start[3].trim() || start[2]);
        stack.push({ name: start[2], section: current });
        line = '';
      }
      scanning = false;
    }
    if (marked && !line.trim()) continue;
    const visible = line.includes('\r') ? (line.split('\r').filter((part) => part.length).pop() ?? '') : line;
    if (!current) current = open('');
    current.lines.push({ text: visible, at });
  }
  return sectionedLog(sections.filter((section) => section.lines.length || (section.name && !continued.has(section))));
}
