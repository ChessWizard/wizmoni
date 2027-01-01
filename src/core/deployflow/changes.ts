import { z } from 'zod';
import type { OutputLanguage } from '../claude/prompts';
import { languageInstruction } from '../claude/prompts';
import type { FlowDefinition } from './model';

export interface ChangeCommit {
  sha: string;
  title: string;
  author: string | null;
}

export interface ChangeFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string | null;
}

export interface ChangeSet {
  commits: ChangeCommit[];
  files: ChangeFile[];
  totalCommits: number;
  truncated: boolean;
}

export const CHANGE_SIGNALS = ['migration', 'contract', 'config', 'dependencies', 'infrastructure', 'workflow'] as const;
export type ChangeSignal = (typeof CHANGE_SIGNALS)[number];

const SIGNAL_PATTERNS: Record<ChangeSignal, RegExp[]> = {
  migration: [/(^|\/)migrations?\//i, /(^|\/)db\/migrate\//i, /(^|\/)alembic\//i, /(^|\/)flyway\//i, /(^|\/)liquibase\//i, /\.sql$/i, /(^|\/)schema\.prisma$/i],
  contract: [/(^|\/)(openapi|swagger)[^/]*\.(ya?ml|json)$/i, /\.proto$/i, /\.graphqls?$/i, /\.avsc$/i, /(^|\/)(api|contracts?|schemas?)\/.*\.(json|ya?ml)$/i],
  config: [/(^|\/)\.env(\.[^/]+)?$/i, /(^|\/)config\//i, /(^|\/)settings\.[a-z]+$/i, /(^|\/)application(-[a-z]+)?\.(ya?ml|properties)$/i, /(^|\/)values(-[^/]+)?\.ya?ml$/i],
  dependencies: [/(^|\/)package(-lock)?\.json$/i, /(^|\/)(yarn\.lock|pnpm-lock\.yaml)$/i, /(^|\/)go\.(mod|sum)$/i, /(^|\/)requirements[^/]*\.txt$/i, /(^|\/)(pyproject\.toml|poetry\.lock|Pipfile(\.lock)?)$/i, /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/i, /(^|\/)(Cargo\.(toml|lock)|Gemfile(\.lock)?|composer\.(json|lock))$/i],
  infrastructure: [/(^|\/)Dockerfile[^/]*$/i, /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i, /\.tf$/i, /(^|\/)(k8s|kubernetes|helm|charts|deploy|manifests)\//i],
  workflow: [/^\.github\/workflows\//i, /^\.gitlab-ci\.ya?ml$/i, /(^|\/)cloudbuild\.ya?ml$/i],
};

export function changeSignals(files: readonly { filename: string }[]): { signal: ChangeSignal; files: string[] }[] {
  const found: { signal: ChangeSignal; files: string[] }[] = [];
  for (const signal of CHANGE_SIGNALS) {
    const matched = files.filter((file) => SIGNAL_PATTERNS[signal].some((pattern) => pattern.test(file.filename))).map((file) => file.filename);
    if (matched.length) found.push({ signal, files: matched.slice(0, 20) });
  }
  return found;
}

export const CHANGE_STATES = ['changes', 'same', 'firstDeploy', 'unsupported', 'error'] as const;
export type ChangeState = (typeof CHANGE_STATES)[number];

export interface StepChanges {
  stepId: string;
  stepName: string;
  resourceId: string;
  resource: string;
  repository: string;
  from: string | null;
  to: string;
  state: ChangeState;
  error: string | null;
  commits: ChangeCommit[];
  totalCommits: number;
  files: { filename: string; status: string; additions: number; deletions: number }[];
  totalFiles: number;
  signals: { signal: ChangeSignal; files: string[] }[];
}

export const REVIEW_VERDICTS = ['safe', 'caution', 'risky'] as const;
export const RISK_LEVELS = ['high', 'medium', 'low'] as const;

export const releaseReviewSchema = z.object({
  verdict: z.enum(REVIEW_VERDICTS),
  summary: z.string(),
  risks: z
    .array(
      z.object({
        level: z.enum(RISK_LEVELS),
        title: z.string(),
        detail: z.string(),
        steps: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  orderAdvice: z.string().nullable().default(null),
  checks: z.array(z.string()).default([]),
});
export type ReleaseReview = z.infer<typeof releaseReviewSchema>;

export const RELEASE_REVIEW_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(releaseReviewSchema));

export const RELEASE_REVIEW_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"verdict": "safe"|"caution"|"risky", "summary": string, "risks": [{"level": "high"|"medium"|"low", "title": string, "detail": string, "steps": string[]}], "orderAdvice": string|null, "checks": string[]}`;

export function reviewInstruction(language: OutputLanguage): string {
  return [
    'You review a release before it goes out. <release_flow> lists its steps in order with their needs; <dependencies> says which services use which; each <service_changes> block holds what one deploy step will ship: the commits and changed files between the revision running now and the one being deployed, with parts of the diff.',
    'Find what could break when these changes go out together and in this order: an API, message, event or schema change in one service that a service using it does not handle yet; a database migration that code deployed earlier or later depends on; a service deployed before something it needs; configuration, secrets or dependencies the change expects; removed or renamed fields, endpoints, topics or environment variables still used elsewhere; changes that need a feature flag or a data backfill.',
    'Ground every risk in the changes you were given: name the files or commits it comes from. Do not invent problems the diff does not show; when a part of the diff is missing, say what you could not check instead of guessing.',
    'risks: each with level high (likely to break production), medium (could break, needs a look) or low (worth knowing), a short title, detail saying what breaks, where and why, and steps: the ids from <release_flow> it concerns.',
    'orderAdvice: when the step order should change for these changes, say how in one or two sentences; otherwise null. checks: concrete things to verify after the release (a request, a query, a screen), at most six.',
    'verdict: risky when any high risk remains, caution when there are medium risks or you could not see enough, safe otherwise. summary: two or three sentences on what this release changes and how safe it is.',
    languageInstruction(language),
  ].join('\n');
}

export function releaseBlock(definition: FlowDefinition, selection: readonly string[]): string {
  const chosen = selection.length ? new Set(selection) : null;
  const lines = ['<release_flow>'];
  for (const step of definition.steps) {
    if (chosen && !chosen.has(step.id)) continue;
    const needs = step.needs.filter((need) => !chosen || chosen.has(need));
    lines.push(`- ${step.id} (${step.kind}) "${step.name}"${needs.length ? ` after ${needs.join(', ')}` : ''}`);
  }
  lines.push('</release_flow>');
  return lines.join('\n');
}

export const PATCH_BUDGET = 300_000;
export const FILE_PATCH_LIMIT = 40_000;

export function changesBlock(step: StepChanges, patches: ReadonlyMap<string, string>, budget: { left: number }): string {
  const lines = [`<service_changes step="${step.stepId}" service="${step.resource}" repository="${step.repository}" from="${step.from ?? 'none'}" to="${step.to}">`];
  if (step.state !== 'changes') {
    lines.push(step.state === 'same' ? 'No change: the revision being deployed is the one running now.' : step.state === 'firstDeploy' ? 'No earlier deploy is known, so the changes could not be listed.' : 'The changes could not be read from the code host.');
  } else {
    lines.push(`Commits (${step.totalCommits}${step.totalCommits > step.commits.length ? `, newest ${step.commits.length} shown` : ''}):`);
    for (const commit of step.commits) lines.push(`- ${commit.sha.slice(0, 8)} ${commit.title}${commit.author ? ` (${commit.author})` : ''}`);
    if (step.signals.length) lines.push(`Signals: ${step.signals.map((item) => `${item.signal}: ${item.files.join(', ')}`).join('; ')}`);
    lines.push(`Files (${step.totalFiles}):`);
    const omitted: string[] = [];
    for (const file of step.files) {
      lines.push(`- ${file.status} ${file.filename} +${file.additions} -${file.deletions}`);
      const patch = patches.get(file.filename);
      if (!patch) continue;
      const piece = patch.length > FILE_PATCH_LIMIT ? `${patch.slice(0, FILE_PATCH_LIMIT)}\n[cut]` : patch;
      if (piece.length > budget.left) {
        omitted.push(file.filename);
        continue;
      }
      budget.left -= piece.length;
      lines.push('```diff', piece, '```');
    }
    if (omitted.length) lines.push(`Diff not included for: ${omitted.join(', ')}`);
  }
  lines.push('</service_changes>');
  return lines.join('\n');
}

export function reviewOf(raw: ReleaseReview, known: ReadonlySet<string>): ReleaseReview {
  const risks = raw.risks
    .map((risk) => ({ level: risk.level, title: risk.title.trim().slice(0, 200), detail: risk.detail.trim().slice(0, 2000), steps: risk.steps.filter((step) => known.has(step)) }))
    .filter((risk) => risk.title)
    .slice(0, 20);
  const order = { high: 0, medium: 1, low: 2 } as const;
  risks.sort((a, b) => order[a.level] - order[b.level]);
  const verdict = risks.some((risk) => risk.level === 'high') ? 'risky' : raw.verdict === 'safe' && risks.some((risk) => risk.level === 'medium') ? 'caution' : raw.verdict;
  return {
    verdict,
    summary: raw.summary.trim().slice(0, 2000),
    risks,
    orderAdvice: raw.orderAdvice?.trim().slice(0, 1000) || null,
    checks: raw.checks.map((check) => check.trim()).filter(Boolean).slice(0, 6),
  };
}

export function reviewReport(review: ReleaseReview): string {
  return [review.summary, ...review.risks.map((risk) => `- [${risk.level}] ${risk.title}: ${risk.detail}`), review.orderAdvice ? `Order: ${review.orderAdvice}` : '', ...review.checks.map((check) => `- check: ${check}`)].filter(Boolean).join('\n');
}
