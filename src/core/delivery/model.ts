import { z } from 'zod';

export const CODE_HOSTS = ['github', 'gitlab', 'cloudbuild', 'argocd'] as const;
export type CodeHost = (typeof CODE_HOSTS)[number];

export interface CodeHostTraits {
  credentialKind: string;
  defaultApi: string;
  pipelines: boolean;
  approvals: boolean;
  dispatch: boolean;
  pullRequests: boolean;
  rerunFailed: boolean;
  rerunWindowMs: number | null;
  matchRef: boolean;
  listsRefs: boolean;
  deployEvents: readonly string[];
  reviewEvents: readonly string[];
}

const GITHUB_DEPLOY_EVENTS = ['push', 'workflow_dispatch', 'release', 'schedule', 'deployment', 'repository_dispatch', 'workflow_run', 'merge_group'] as const;

export const HOST_TRAITS: Record<CodeHost, CodeHostTraits> = {
  github: {
    credentialKind: 'github',
    defaultApi: 'https://api.github.com',
    pipelines: true,
    approvals: true,
    dispatch: true,
    pullRequests: true,
    rerunFailed: true,
    rerunWindowMs: 30 * 86_400_000,
    matchRef: true,
    listsRefs: true,
    deployEvents: GITHUB_DEPLOY_EVENTS,
    reviewEvents: ['pull_request', 'pull_request_target'],
  },
  gitlab: {
    credentialKind: 'gitlab',
    defaultApi: 'https://gitlab.com',
    pipelines: true,
    approvals: true,
    dispatch: true,
    pullRequests: false,
    rerunFailed: true,
    rerunWindowMs: null,
    matchRef: true,
    listsRefs: true,
    deployEvents: ['push', 'web', 'trigger', 'api', 'schedule', 'pipeline', 'chat'],
    reviewEvents: ['merge_request_event', 'external_pull_request_event'],
  },
  cloudbuild: {
    credentialKind: 'cloudbuild',
    defaultApi: 'https://cloudbuild.googleapis.com/v1',
    pipelines: true,
    approvals: true,
    dispatch: true,
    pullRequests: false,
    rerunFailed: false,
    rerunWindowMs: null,
    matchRef: true,
    listsRefs: false,
    deployEvents: ['trigger', 'api'],
    reviewEvents: ['pull_request'],
  },
  argocd: {
    credentialKind: 'argocd',
    defaultApi: '',
    pipelines: true,
    approvals: false,
    dispatch: true,
    pullRequests: false,
    rerunFailed: false,
    rerunWindowMs: null,
    matchRef: false,
    listsRefs: false,
    deployEvents: ['automated', 'manual', 'sync', 'rollback'],
    reviewEvents: ['dry_run'],
  },
};

export function isCodeHost(value: unknown): value is CodeHost {
  return typeof value === 'string' && (CODE_HOSTS as readonly string[]).includes(value);
}

export function codeHostOf(value: string | null | undefined): CodeHost {
  return isCodeHost(value) ? value : 'github';
}

export const CREDENTIAL_HOSTS: Record<string, CodeHost> = Object.fromEntries(CODE_HOSTS.map((host) => [HOST_TRAITS[host].credentialKind, host]));

export const PIPELINE_STATES = ['queued', 'running', 'waiting', 'success', 'failure', 'cancelled', 'skipped', 'neutral'] as const;
export type PipelineState = (typeof PIPELINE_STATES)[number];

export function pipelineState(status: string, conclusion: string | null | undefined): PipelineState {
  if (status === 'completed') {
    switch (conclusion) {
      case 'success':
        return 'success';
      case 'failure':
      case 'timed_out':
      case 'startup_failure':
        return 'failure';
      case 'cancelled':
        return 'cancelled';
      case 'skipped':
        return 'skipped';
      case 'action_required':
        return 'waiting';
      default:
        return 'neutral';
    }
  }
  if (status === 'waiting' || status === 'action_required') return 'waiting';
  if (status === 'in_progress') return 'running';
  return 'queued';
}

export function isActive(state: PipelineState): boolean {
  return state === 'queued' || state === 'running' || state === 'waiting';
}

export function stateFacts(state: PipelineState): { status: string; conclusion: string | null } {
  if (state === 'queued') return { status: 'queued', conclusion: null };
  if (state === 'running') return { status: 'in_progress', conclusion: null };
  if (state === 'waiting') return { status: 'waiting', conclusion: null };
  return { status: 'completed', conclusion: state };
}

export const PIPELINE_TONE: Record<PipelineState, 'ok' | 'warn' | 'crit' | 'info' | 'muted'> = {
  queued: 'muted',
  running: 'info',
  waiting: 'warn',
  success: 'ok',
  failure: 'crit',
  cancelled: 'muted',
  skipped: 'muted',
  neutral: 'muted',
};

const TOKEN = z.string().trim().min(20, 'delivery.error.token').max(400, 'delivery.error.token').regex(/^[A-Za-z0-9_\-.]+$/, 'delivery.error.token');

export const connectionSchema = z.object({
  name: z.string().trim().min(1, 'delivery.error.name').max(60, 'delivery.error.name'),
  token: TOKEN,
  apiUrl: z
    .string()
    .trim()
    .max(300)
    .refine((value) => !value || /^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(value), 'delivery.error.apiUrl')
    .transform((value) => (value ? value.replace(/\/+$/, '') : null))
    .nullable()
    .default(null),
});
export type ConnectionInput = z.infer<typeof connectionSchema>;

export const tokenSchema = z.object({ token: TOKEN });

export const FULL_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export function splitFullName(value: string): { owner: string; name: string } | null {
  const text = value
    .trim()
    .replace(/^https:\/\/[^/]+\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  if (!FULL_NAME.test(text)) return null;
  const [owner, name] = text.split('/');
  return { owner, name };
}

export const GIT_REF = /^(?!.*\.\.)(?!\/)(?!.*\/$)[^\s~^:?*[\\]{1,200}$/;
const TAG_PATTERN = /^(?!.*\.\.)(?!\/)(?!.*\/$)[^\s~^:[\\]{1,100}$/;

export function tagMatches(pattern: string | null | undefined, name: string | null | undefined): boolean {
  if (!pattern || !name) return false;
  const source = pattern
    .split('')
    .map((char) => (char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[.+^${}()|[\]\\/]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`).test(name);
}

export function matchingTags(pattern: string | null | undefined, tags: readonly string[]): string[] {
  if (!pattern) return [];
  return [...new Set(tags.filter((tag) => tagMatches(pattern, tag)))].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

export function linkBranch(link: { ref: string | null; tagPattern?: string | null }, defaultBranch: string | null): string | null {
  return link.ref ?? (link.tagPattern ? null : defaultBranch);
}

export function runMatchesLink(run: Pick<RunFacts, 'branch'>, link: { ref: string | null; tagPattern?: string | null }, defaultBranch: string | null): boolean {
  const branch = linkBranch(link, defaultBranch);
  if (branch && run.branch === branch) return true;
  if (link.tagPattern) return tagMatches(link.tagPattern, run.branch);
  return !branch;
}

export const INPUT_KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,99}$/;

export const inputsSchema = z
  .record(z.string(), z.string().max(1000))
  .refine((value) => Object.keys(value).length <= 25 && Object.keys(value).every((key) => INPUT_KEY.test(key)), 'delivery.error.inputs')
  .default({});

export const linkSchema = z.object({
  repositoryId: z.string().trim().min(1),
  resourceId: z.string().trim().min(1, 'delivery.error.resource'),
  workflow: z
    .string()
    .trim()
    .max(300)
    .transform((value) => value || null)
    .nullable()
    .default(null),
  ref: z
    .string()
    .trim()
    .max(200)
    .refine((value) => !value || GIT_REF.test(value), 'delivery.error.ref')
    .transform((value) => value || null)
    .nullable()
    .default(null),
  tagPattern: z
    .string()
    .trim()
    .max(100)
    .refine((value) => !value || TAG_PATTERN.test(value), 'delivery.error.tagPattern')
    .transform((value) => value || null)
    .nullable()
    .default(null),
  environment: z
    .string()
    .trim()
    .max(100)
    .transform((value) => value || null)
    .nullable()
    .default(null),
  paths: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  inputs: inputsSchema,
});
export type LinkInput = z.infer<typeof linkSchema>;

export const dispatchSchema = z.object({
  linkId: z.string().trim().min(1),
  ref: z
    .string()
    .trim()
    .max(200)
    .refine((value) => !value || GIT_REF.test(value), 'delivery.error.ref')
    .transform((value) => value || null)
    .nullable()
    .default(null),
  inputs: inputsSchema,
});
export type DispatchInput = z.infer<typeof dispatchSchema>;

export const reviewSchema = z.object({
  runId: z.string().trim().min(1),
  decision: z.enum(['approved', 'rejected']),
  environments: z.array(z.number().int().positive()).max(20).default([]),
  comment: z.string().trim().max(1000).default(''),
});
export type ReviewInput = z.infer<typeof reviewSchema>;

export function parseInputs(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf('=');
    if (at <= 0) return null;
    const key = line.slice(0, at).trim();
    if (!INPUT_KEY.test(key)) return null;
    out[key] = line.slice(at + 1).trim();
  }
  return out;
}

export function inputsText(inputs: unknown): string {
  if (!inputs || typeof inputs !== 'object') return '';
  return Object.entries(inputs as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    .map(([key, value]) => `${key}=${String(value)}`)
    .join('\n');
}

export function workflowFile(workflow: string): string {
  const clean = workflow.split('@')[0].trim();
  return clean.split('/').pop() ?? clean;
}

export interface RunFacts {
  workflow: string;
  workflowPath: string | null;
  event: string;
  branch: string | null;
  status: string;
  conclusion: string | null;
  finishedAt: Date | null;
}

export interface LinkFacts {
  resourceId: string;
  workflow: string | null;
  ref: string | null;
  tagPattern?: string | null;
  createdAt: Date;
}

export const BACKFILL_MS = 7 * 86_400_000;

function refMatches(run: Pick<RunFacts, 'branch'>, link: { ref: string | null; tagPattern?: string | null }, defaultBranch: string | null, host: CodeHost): boolean {
  return !HOST_TRAITS[host].matchRef || runMatchesLink(run, link, defaultBranch);
}

export function workflowMatches(run: Pick<RunFacts, 'workflow' | 'workflowPath'>, workflow: string | null): boolean {
  if (!workflow) return false;
  const wanted = workflow.trim().toLowerCase();
  const path = (run.workflowPath ?? '').split('@')[0].toLowerCase();
  if (path && (path === wanted || workflowFile(path) === workflowFile(wanted))) return true;
  return run.workflow.trim().toLowerCase() === wanted;
}

export function deployTargets(run: RunFacts, links: readonly LinkFacts[], defaultBranch: string | null, host: CodeHost = 'github'): string[] {
  if (pipelineState(run.status, run.conclusion) !== 'success' || !HOST_TRAITS[host].deployEvents.includes(run.event) || !run.finishedAt) return [];
  return links
    .filter((link) => workflowMatches(run, link.workflow))
    .filter((link) => refMatches(run, link, defaultBranch, host))
    .filter((link) => run.finishedAt!.getTime() >= link.createdAt.getTime() - BACKFILL_MS)
    .map((link) => link.resourceId);
}

export function deployLinks<T extends LinkFacts>(run: Pick<RunFacts, 'workflow' | 'workflowPath' | 'branch' | 'event'>, links: readonly T[], defaultBranch: string | null, host: CodeHost = 'github'): T[] {
  if (HOST_TRAITS[host].reviewEvents.includes(run.event)) return [];
  return links.filter((link) => workflowMatches(run, link.workflow) && refMatches(run, link, defaultBranch, host));
}

export function syncEveryMs(active: boolean, failing: boolean): number {
  if (failing) return 300_000;
  return active ? 20_000 : 120_000;
}

export function durationMs(run: { startedAt: Date | null; finishedAt: Date | null }, now = Date.now()): number | null {
  if (!run.startedAt) return null;
  const end = run.finishedAt ? run.finishedAt.getTime() : now;
  return Math.max(0, end - run.startedAt.getTime());
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export interface PipelineStats {
  runs: number;
  finished: number;
  successPct: number | null;
  medianMs: number | null;
  deploys: number;
  failedDeploys: number;
  waiting: number;
  active: number;
}

export function pipelineStats(runs: readonly { status: string; conclusion: string | null; startedAt: Date | null; finishedAt: Date | null; deployedAt: Date | null; deployTarget: boolean }[]): PipelineStats {
  let finished = 0;
  let succeeded = 0;
  let deploys = 0;
  let failedDeploys = 0;
  let waiting = 0;
  let active = 0;
  const durations: number[] = [];
  for (const run of runs) {
    const state = pipelineState(run.status, run.conclusion);
    if (state === 'waiting') waiting += 1;
    if (isActive(state)) {
      active += 1;
      continue;
    }
    if (state === 'skipped' || state === 'neutral') continue;
    finished += 1;
    if (state === 'success') succeeded += 1;
    if (run.deployedAt) deploys += 1;
    if (run.deployTarget && state === 'failure') failedDeploys += 1;
    const duration = durationMs(run);
    if (duration !== null && run.finishedAt) durations.push(duration);
  }
  return { runs: runs.length, finished, successPct: finished ? Math.round((succeeded / finished) * 1000) / 10 : null, medianMs: median(durations), deploys, failedDeploys, waiting, active };
}

export function tokenKind(token: string): 'classic' | 'fine-grained' | 'oauth' | 'app' | 'unknown' {
  if (token.startsWith('ghp_')) return 'classic';
  if (token.startsWith('github_pat_')) return 'fine-grained';
  if (token.startsWith('gho_') || token.startsWith('ghu_')) return 'oauth';
  if (token.startsWith('ghs_')) return 'app';
  return 'unknown';
}

export function hostLabel(apiUrl: string | null): string {
  if (!apiUrl) return 'github.com';
  try {
    return new URL(apiUrl).host;
  } catch {
    return apiUrl;
  }
}

export function signature(text: string, by: string): string {
  const body = text.trim();
  return `${body}${body ? '\n\n' : ''}<sub>Sent from wizmoni by ${by.replace(/[<>]/g, '')}</sub>`;
}

export const BRANCH_PAGE_SIZE = 100;
export const BRANCH_PAGES = 50;

export function orderBranches(names: string[], preferred: string | null): string[] {
  const unique = [...new Set(names)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }));
  return preferred && unique.includes(preferred) ? [preferred, ...unique.filter((name) => name !== preferred)] : unique;
}
