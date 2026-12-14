import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';
import type { InlineComment } from './pulls';
import { commentable } from './pulls';

const level = z.enum(['low', 'medium', 'high']);
export type ImpactLevel = z.infer<typeof level>;

export const pullImpactSchema = z.object({
  summary: z.string(),
  risk: level,
  riskReason: z.string(),
  servers: z.array(z.object({ resourceId: z.string(), effect: z.string(), risk: level })),
  endpoints: z.array(z.object({ name: z.string(), service: z.string().nullable(), kind: z.enum(['new', 'changed', 'removed', 'behavior', 'performance']), change: z.string(), risk: level, files: z.array(z.string()) })),
  performance: z.array(z.object({ concern: z.string(), where: z.string(), severity: level, evidence: z.string() })),
  breaking: z.array(z.object({ what: z.string(), who: z.string(), severity: level })),
  operations: z.array(z.string()),
  checks: z.array(z.string()),
  watch: z.array(z.object({ resourceId: z.string().nullable(), signal: z.string(), expectation: z.string() })),
  review: z.object({ verdict: z.enum(['approve', 'comment', 'request_changes']), body: z.string(), comments: z.array(z.object({ path: z.string(), line: z.number(), body: z.string() })) }),
});
export type PullImpact = z.infer<typeof pullImpactSchema>;

export const PULL_IMPACT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(pullImpactSchema));

export const PULL_IMPACT_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "risk": "low"|"medium"|"high", "riskReason": string, "servers": [{"resourceId": string, "effect": string, "risk": "low"|"medium"|"high"}], "endpoints": [{"name": string, "service": string|null, "kind": "new"|"changed"|"removed"|"behavior"|"performance", "change": string, "risk": "low"|"medium"|"high", "files": string[]}], "performance": [{"concern": string, "where": string, "severity": "low"|"medium"|"high", "evidence": string}], "breaking": [{"what": string, "who": string, "severity": "low"|"medium"|"high"}], "operations": string[], "checks": string[], "watch": [{"resourceId": string|null, "signal": string, "expectation": string}], "review": {"verdict": "approve"|"comment"|"request_changes", "body": string, "comments": [{"path": string, "line": number, "body": string}]}}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

export function impactInstruction(language: OutputLanguage): string {
  return [
    'You review a GitHub pull request for its effect on the running system, not for code style. The team does not want the code rewritten; it wants to know, before merging and deploying, what this change does to the servers and endpoints in <delivery_targets> and <endpoints>, whether anything can slow down or break, and what to watch after the deploy.',
    'Work only from the evidence given: <pull_request>, <changed_files>, <diff>, <delivery_targets>, <endpoints>, <current_load> and the live context. Files listed as omitted were not shown to you; say so when they could matter instead of guessing their content.',
    'summary: three to five sentences on what the change does at run time and where it lands. risk: the overall deploy risk; riskReason: one sentence naming the deciding evidence.',
    'servers: the delivery targets this change reaches when merged, by resourceId from <delivery_targets> only (never invent ids); effect says what changes on that server. Use the path matches given there and the diff itself.',
    'endpoints: the HTTP routes, RPC methods, queue subjects or jobs whose behaviour or cost changes. Prefer the exact names from <endpoints>; name new ones as they appear in the diff. kind tells new, changed, removed, behavior (same contract, different result or side effect) or performance. files lists the changed files behind it.',
    'performance: concrete regressions such as a query inside a loop, a missing index for a new filter, a larger payload, a new synchronous call on a hot path, lost caching, a lock or a retry storm. Tie each to the load in <endpoints> or <current_load> when you can; evidence quotes the file and what in it.',
    'breaking: contract changes callers will notice: removed or renamed fields, status codes, error shapes, defaults, configuration keys, message formats, database migrations that old code cannot read. who says which callers or servers are affected.',
    'operations: what the people deploying must do or check on the servers: new environment variables, secrets, migrations and their order, new dependencies, resource limits, feature flags, rollback concerns.',
    'checks: tests or measurements to run before merging that would prove the change safe, such as a load test on a named endpoint.',
    'watch: signals to look at in the first hour after the deploy, with the server (resourceId or null) and what normal looks like, such as p95 latency of an endpoint staying under its current value.',
    'review: a draft review the team can edit and send. verdict is request_changes only for a concrete risk of breaking or slowing production; comment when there are questions; approve when the change looks safe. body is the review text in Markdown. comments are inline remarks on lines that appear in the diff: path is the file, line is the line number in the new version of that file, taken from the hunk headers; only lines shown in <diff> can be commented on. Keep at most ten comments, each about run-time effect.',
    'Empty lists are fine. Never pad with generic advice.',
    `Write every text in ${LANGUAGE[language]}; keep code, paths, endpoint names and identifiers as they are.`,
  ].join('\n\n');
}

export interface ImpactPull {
  repository: string;
  number: number;
  title: string;
  author: string | null;
  base: string;
  head: string;
  body: string | null;
  additions: number;
  deletions: number;
  files: number;
  commits: number;
  labels: string[];
}

export function pullBlock(pull: ImpactPull): string {
  const lines = [
    `repository: ${pull.repository}`,
    `number: ${pull.number}`,
    `title: ${pull.title}`,
    `author: ${pull.author ?? 'unknown'}`,
    `merges: ${pull.head} → ${pull.base}`,
    `size: ${pull.files} files, +${pull.additions} −${pull.deletions}, ${pull.commits} commits`,
  ];
  if (pull.labels.length) lines.push(`labels: ${pull.labels.join(', ')}`);
  const body = (pull.body ?? '').trim();
  if (body) lines.push(`description:\n${body.slice(0, 4000)}${body.length > 4000 ? '\n[description cut]' : ''}`);
  return `<pull_request>\n${lines.join('\n')}\n</pull_request>`;
}

export function filesBlock(files: readonly { filename: string; status: string; additions: number; deletions: number; previous_filename?: string | null }[], reach: ReadonlyMap<string, string[]>): string {
  const rows = files.slice(0, 400).map((file) => {
    const servers = reach.get(file.filename) ?? [];
    const renamed = file.previous_filename ? ` (from ${file.previous_filename})` : '';
    return `- ${file.status} ${file.filename}${renamed} +${file.additions} −${file.deletions}${servers.length ? ` → ${servers.join(', ')}` : ''}`;
  });
  if (files.length > 400) rows.push(`- … ${files.length - 400} more files not listed`);
  return `<changed_files>\n${rows.join('\n')}\n</changed_files>`;
}

export function diffBlock(included: readonly { filename: string; patch: string; truncated: boolean }[], omitted: readonly string[]): string {
  const parts = included.map((file) => `--- ${file.filename}${file.truncated ? ' (patch cut)' : ''}\n${file.patch}`);
  if (omitted.length) parts.push(`Omitted, not shown: ${omitted.slice(0, 200).join(', ')}${omitted.length > 200 ? ` and ${omitted.length - 200} more` : ''}`);
  return `<diff>\n${parts.join('\n\n')}\n</diff>`;
}

export interface ImpactTarget {
  resourceId: string;
  name: string;
  kind: string;
  workflow: string | null;
  branch: string;
  environment: string | null;
  paths: string[];
  matched: number;
  deploysOnMerge: boolean;
}

export function targetsBlock(targets: readonly ImpactTarget[]): string {
  if (!targets.length) return '<delivery_targets>\nNo server is linked to this repository in wizmoni.\n</delivery_targets>';
  const rows = targets.map(
    (target) =>
      `- ${target.name} (resourceId: ${target.resourceId}, kind: ${target.kind}) deploys from branch ${target.branch}${target.workflow ? ` with ${target.workflow}` : ''}${target.environment ? `, environment ${target.environment}` : ''}; paths: ${target.paths.length ? target.paths.join(', ') : 'whole repository'}; changed files reaching it: ${target.matched}${target.deploysOnMerge ? '; this pull request deploys it when merged' : '; this pull request does not target its deploy branch'}`,
  );
  return `<delivery_targets>\n${rows.join('\n')}\n</delivery_targets>`;
}

export interface ImpactEndpoint {
  service: string;
  resource: string | null;
  name: string;
  perMin: number;
  p95Ms: number | null;
  errorPct: number | null;
}

export function endpointsBlock(endpoints: readonly ImpactEndpoint[]): string {
  if (!endpoints.length) return '<endpoints>\nNo traced endpoint in the last 30 minutes.\n</endpoints>';
  const rows = endpoints.map((item) => `- ${item.service}${item.resource ? ` (${item.resource})` : ''}: ${item.name} — ${item.perMin.toFixed(1)}/min${item.p95Ms === null ? '' : `, p95 ${Math.round(item.p95Ms)} ms`}${item.errorPct === null ? '' : `, errors ${item.errorPct.toFixed(2)}%`}`);
  return `<endpoints>\nTraced operations of the last 30 minutes:\n${rows.join('\n')}\n</endpoints>`;
}

export function loadBlock(rows: readonly { resource: string; values: { key: string; avg: number }[] }[]): string {
  if (!rows.length) return '<current_load>\nNo recent metrics for the affected servers.\n</current_load>';
  const lines = rows.map((row) => `- ${row.resource}: ${row.values.map((value) => `${value.key} ${Number.isInteger(value.avg) ? value.avg : value.avg.toFixed(2)}`).join(', ') || 'no metrics'}`);
  return `<current_load>\nLast hour averages:\n${lines.join('\n')}\n</current_load>`;
}

const cut = (value: string, max: number) => value.trim().slice(0, max);

export interface ImpactResult extends PullImpact {
  droppedComments: number;
}

export function impactOf(raw: PullImpact, known: ReadonlySet<string>, files: readonly { filename: string; patch?: string | null }[]): ImpactResult {
  const draft: InlineComment[] = raw.review.comments
    .filter((comment) => comment.body.trim() && Number.isInteger(comment.line) && comment.line > 0)
    .map((comment) => ({ path: comment.path.trim(), line: comment.line, body: cut(comment.body, 5000) }));
  const { kept, dropped } = commentable(draft, files);
  return {
    summary: cut(raw.summary, 2000),
    risk: raw.risk,
    riskReason: cut(raw.riskReason, 500),
    servers: raw.servers.filter((item) => known.has(item.resourceId)).slice(0, 20).map((item) => ({ ...item, effect: cut(item.effect, 600) })),
    endpoints: raw.endpoints.slice(0, 30).map((item) => ({ ...item, name: cut(item.name, 200), change: cut(item.change, 600), files: item.files.slice(0, 10) })),
    performance: raw.performance.slice(0, 15).map((item) => ({ ...item, concern: cut(item.concern, 600), where: cut(item.where, 300), evidence: cut(item.evidence, 600) })),
    breaking: raw.breaking.slice(0, 15).map((item) => ({ ...item, what: cut(item.what, 600), who: cut(item.who, 300) })),
    operations: raw.operations.map((item) => cut(item, 400)).filter(Boolean).slice(0, 12),
    checks: raw.checks.map((item) => cut(item, 400)).filter(Boolean).slice(0, 12),
    watch: raw.watch.slice(0, 12).map((item) => ({ resourceId: item.resourceId && known.has(item.resourceId) ? item.resourceId : null, signal: cut(item.signal, 300), expectation: cut(item.expectation, 400) })),
    review: { verdict: raw.review.verdict, body: cut(raw.review.body, 20_000), comments: kept.slice(0, 10) },
    droppedComments: dropped + Math.max(0, kept.length - 10),
  };
}

export function impactReport(impact: ImpactResult, names: ReadonlyMap<string, string>): string {
  const lines = [impact.summary, '', `**Risk: ${impact.risk}** — ${impact.riskReason}`];
  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    lines.push('', `### ${title}`, ...items.map((item) => `- ${item}`));
  };
  section('Servers', impact.servers.map((item) => `**${names.get(item.resourceId) ?? item.resourceId}** (${item.risk}): ${item.effect}`));
  section('Endpoints', impact.endpoints.map((item) => `\`${item.name}\` ${item.kind} (${item.risk}): ${item.change}`));
  section('Performance', impact.performance.map((item) => `${item.concern} — ${item.where} (${item.severity}). ${item.evidence}`));
  section('Breaking changes', impact.breaking.map((item) => `${item.what} — ${item.who} (${item.severity})`));
  section('Operations', impact.operations);
  section('Checks before merge', impact.checks);
  section('Watch after deploy', impact.watch.map((item) => `${item.resourceId ? `${names.get(item.resourceId) ?? item.resourceId}: ` : ''}${item.signal} — ${item.expectation}`));
  return lines.join('\n');
}
