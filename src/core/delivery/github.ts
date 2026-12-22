import { z } from 'zod';

const text = z.string().nullable().optional();
const login = z.object({ login: z.string() }).nullable().optional();

export const ghUserSchema = z.object({ login: z.string(), name: text, html_url: text });

export const ghRepoSchema = z.object({
  id: z.number(),
  name: z.string(),
  full_name: z.string(),
  owner: z.object({ login: z.string() }),
  private: z.boolean().default(false),
  archived: z.boolean().optional(),
  default_branch: text,
  html_url: text,
  description: text,
  pushed_at: text,
  permissions: z.object({ admin: z.boolean().optional(), push: z.boolean().optional(), pull: z.boolean().optional() }).nullable().optional(),
});
export type GhRepo = z.infer<typeof ghRepoSchema>;

export const ghWorkflowSchema = z.object({ id: z.number(), name: z.string(), path: z.string(), state: z.string(), html_url: text });
export const ghWorkflowsSchema = z.object({ workflows: z.array(ghWorkflowSchema).default([]) });
export type GhWorkflow = z.infer<typeof ghWorkflowSchema>;

export const ghDispatchSchema = z.object({ workflow_run_id: z.number(), run_url: text, html_url: text });
export const ghEnvironmentsSchema = z.object({ environments: z.array(z.object({ id: z.number(), name: z.string() })).default([]) });
export const ghEnvironmentSchema = z.object({ id: z.number(), name: z.string(), protection_rules: z.unknown().optional(), deployment_branch_policy: z.unknown().optional() });
export const ghSecretListSchema = z.object({ secrets: z.array(z.object({ name: z.string(), updated_at: text.optional() })).default([]) });
export const ghVariableListSchema = z.object({ variables: z.array(z.object({ name: z.string(), value: z.string(), updated_at: text.optional() })).default([]) });
export const ghPublicKeySchema = z.object({ key_id: z.string(), key: z.string() });

export const ghRunSchema = z.object({
  id: z.number(),
  name: text,
  display_title: text,
  run_number: z.number(),
  run_attempt: z.number().nullable().optional(),
  event: z.string(),
  status: z.string().nullable().optional(),
  conclusion: text,
  head_branch: text,
  head_sha: text,
  path: text,
  html_url: text,
  created_at: text,
  updated_at: text,
  run_started_at: text,
  actor: login,
  triggering_actor: login,
  pull_requests: z.array(z.object({ number: z.number() })).nullable().optional(),
});
export type GhRun = z.infer<typeof ghRunSchema>;
export const ghRunsSchema = z.object({ workflow_runs: z.array(ghRunSchema).default([]) });

const ghStepSchema = z.object({ name: z.string(), number: z.number(), status: z.string(), conclusion: text, started_at: text, completed_at: text });
export const ghJobSchema = z.object({
  id: z.number(),
  run_id: z.number().optional(),
  name: z.string(),
  status: z.string(),
  conclusion: text,
  started_at: text,
  completed_at: text,
  html_url: text,
  runner_name: text,
  steps: z.array(ghStepSchema).nullable().optional(),
});
export type GhJob = z.infer<typeof ghJobSchema>;
export const ghJobsSchema = z.object({ jobs: z.array(ghJobSchema).default([]) });

export const ghPendingSchema = z.array(
  z.object({
    environment: z.object({ id: z.number(), name: z.string().nullable().optional(), html_url: text }),
    wait_timer: z.number().nullable().optional(),
    wait_timer_started_at: text,
    current_user_can_approve: z.boolean().default(false),
    reviewers: z
      .array(z.object({ type: z.string().optional(), reviewer: z.object({ login: text, name: text, slug: text }).nullable().optional() }))
      .nullable()
      .optional(),
  }),
);
export type GhPending = z.infer<typeof ghPendingSchema>;

export const ghBranchSchema = z.array(z.object({ name: z.string(), protected: z.boolean().optional() }));
export const ghTagSchema = z.array(z.object({ name: z.string() }));

export function stamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

export function tokenExpiry(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(?:UTC|GMT|Z)?\s*(?:([+-]\d{2}):?(\d{2}))?$/.exec(header.trim());
  const at = match ? new Date(`${match[1]}T${match[2]}${match[3] ? `${match[3]}:${match[4] ?? '00'}` : 'Z'}`) : new Date(header);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export interface RunRecord {
  externalId: string;
  number: number;
  attempt: number;
  workflow: string;
  workflowPath: string | null;
  title: string | null;
  event: string;
  branch: string | null;
  sha: string | null;
  actor: string | null;
  status: string;
  conclusion: string | null;
  url: string | null;
  pullNumbers: number[];
  startedAt: Date | null;
  finishedAt: Date | null;
}

export function runRecord(run: GhRun): RunRecord {
  const status = run.status ?? 'queued';
  return {
    externalId: String(run.id),
    number: run.run_number,
    attempt: run.run_attempt ?? 1,
    workflow: (run.name ?? run.path ?? 'workflow').slice(0, 200),
    workflowPath: run.path ? run.path.slice(0, 300) : null,
    title: run.display_title ? run.display_title.slice(0, 300) : null,
    event: run.event.slice(0, 60),
    branch: run.head_branch ? run.head_branch.slice(0, 200) : null,
    sha: run.head_sha ?? null,
    actor: run.triggering_actor?.login ?? run.actor?.login ?? null,
    status: status.slice(0, 40),
    conclusion: run.conclusion ? run.conclusion.slice(0, 40) : null,
    url: run.html_url ?? null,
    pullNumbers: (run.pull_requests ?? []).map((item) => item.number).slice(0, 20),
    startedAt: stamp(run.run_started_at) ?? stamp(run.created_at),
    finishedAt: status === 'completed' ? stamp(run.updated_at) : null,
  };
}

export const GITHUB_ERRORS = ['delivery.error.unauthorized', 'delivery.error.forbidden', 'delivery.error.notFound', 'delivery.error.rateLimited', 'delivery.error.invalid', 'delivery.error.conflict', 'delivery.error.notMergeable', 'delivery.error.unreachable', 'delivery.error.upstream'] as const;
export type GitHubErrorKey = (typeof GITHUB_ERRORS)[number];

export const ghContentSchema = z.object({
  type: z.string(),
  name: z.string(),
  path: z.string(),
  sha: z.string(),
  size: z.number().nullable().optional(),
  content: z.string().nullable().optional(),
  encoding: z.string().nullable().optional(),
});
export type GhContent = z.infer<typeof ghContentSchema>;

export const ghCompareFileSchema = z.object({
  filename: z.string(),
  status: z.string(),
  previous_filename: z.string().nullable().optional(),
  sha: z.string().nullable().optional(),
  additions: z.number().nullable().optional(),
  deletions: z.number().nullable().optional(),
});
export type GhCompareFile = z.infer<typeof ghCompareFileSchema>;

export const ghCompareSchema = z.object({
  status: z.string().nullable().optional(),
  ahead_by: z.number().nullable().optional(),
  behind_by: z.number().nullable().optional(),
  merge_base_commit: z.object({ sha: z.string() }),
  files: z.array(ghCompareFileSchema).nullable().optional(),
});
export type GhCompare = z.infer<typeof ghCompareSchema>;

export const ghCompareDetailSchema = z.object({
  total_commits: z.number().nullable().optional(),
  commits: z
    .array(
      z.object({
        sha: z.string(),
        commit: z.object({ message: z.string().default(''), author: z.object({ name: z.string().nullable().optional() }).nullable().optional() }),
        author: z.object({ login: z.string() }).nullable().optional(),
      }),
    )
    .default([]),
  files: z.array(ghCompareFileSchema.extend({ patch: z.string().nullable().optional() })).nullable().optional(),
});
export type GhCompareDetail = z.infer<typeof ghCompareDetailSchema>;

export const ghGitCommitSchema = z.object({
  sha: z.string(),
  tree: z.object({ sha: z.string() }),
  parents: z.array(z.object({ sha: z.string() })).default([]),
  html_url: z.string().nullable().optional(),
});

export const ghTreeEntrySchema = z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: z.string().nullable().optional() });
export const ghTreeSchema = z.object({ sha: z.string(), truncated: z.boolean().nullable().optional(), tree: z.array(ghTreeEntrySchema).default([]) });

export function contentPath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function githubErrorKey(status: number, remaining: string | null): GitHubErrorKey {
  if (status === 401) return 'delivery.error.unauthorized';
  if (status === 429 || (status === 403 && remaining === '0')) return 'delivery.error.rateLimited';
  if (status === 403) return 'delivery.error.forbidden';
  if (status === 404) return 'delivery.error.notFound';
  if (status === 405) return 'delivery.error.notMergeable';
  if (status === 409) return 'delivery.error.conflict';
  if (status === 422 || status === 400) return 'delivery.error.invalid';
  return 'delivery.error.upstream';
}
