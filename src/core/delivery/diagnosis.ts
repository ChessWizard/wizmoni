import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';

export const DIAGNOSIS_CATEGORIES = ['code', 'test', 'build', 'dependency', 'configuration', 'secret', 'permission', 'infrastructure', 'workflow', 'flaky', 'unknown'] as const;
export type DiagnosisCategory = (typeof DIAGNOSIS_CATEGORIES)[number];

export const FIX_KINDS = ['code', 'workflow', 'configuration', 'secret', 'rerun', 'infrastructure'] as const;
export type FixKind = (typeof FIX_KINDS)[number];

const level = z.enum(['low', 'medium', 'high']);

export const runDiagnosisSchema = z.object({
  summary: z.string(),
  category: z.enum(DIAGNOSIS_CATEGORIES),
  confidence: level,
  cause: z.string(),
  failedStep: z.object({ job: z.string(), step: z.string() }).nullable(),
  evidence: z.array(z.object({ job: z.string(), line: z.number().nullable(), text: z.string(), why: z.string() })),
  fixes: z.array(z.object({ title: z.string(), detail: z.string(), kind: z.enum(FIX_KINDS), files: z.array(z.string()) })),
  rerunLikelyHelps: z.boolean(),
  workflowPatch: z.object({ path: z.string(), content: z.string(), explanation: z.string() }).nullable(),
  questions: z.array(z.string()),
});
export type RunDiagnosisResult = z.infer<typeof runDiagnosisSchema>;

export const RUN_DIAGNOSIS_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(runDiagnosisSchema));

export const RUN_DIAGNOSIS_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "category": ${DIAGNOSIS_CATEGORIES.map((value) => `"${value}"`).join('|')}, "confidence": "low"|"medium"|"high", "cause": string, "failedStep": {"job": string, "step": string}|null, "evidence": [{"job": string, "line": number|null, "text": string, "why": string}], "fixes": [{"title": string, "detail": string, "kind": ${FIX_KINDS.map((value) => `"${value}"`).join('|')}, "files": string[]}], "rerunLikelyHelps": boolean, "workflowPatch": {"path": string, "content": string, "explanation": string}|null, "questions": string[]}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

export function diagnosisInstruction(language: OutputLanguage): string {
  return [
    'You diagnose a failed CI/CD pipeline run (GitHub Actions, GitLab CI, Cloud Build or Argo CD; <pipeline_run> says which) for the team that owns it. They want to know why it failed and the shortest safe way to make it pass, not a lecture on CI.',
    'Work only from the evidence given: <pipeline_run>, <failed_jobs> (log excerpts with line numbers; lines marked ERROR or WARN were flagged by the runner), <workflow_file> (the workflow at the commit that ran) and <changes_since_green> (files changed since the last successful run of this workflow, when known). When the logs do not show the cause, say what is missing instead of guessing.',
    'summary: two or three sentences a developer can act on. category: the single best fit. confidence: how sure the evidence makes you. cause: the root cause in one paragraph, naming the failing command, file or setting.',
    'failedStep: the job and step names where the failure surfaced, copied from the logs, or null.',
    'evidence: up to eight log lines that prove the cause, each with the job name, its line number from the excerpt (or null) and why it matters. Quote the line text exactly as shown.',
    'fixes: concrete changes in order of preference. kind says where the fix goes: code (application or test code), workflow (the pipeline definition: a file under .github/workflows, .gitlab-ci.yml, cloudbuild.yaml or the Argo CD application), configuration, secret (a missing or wrong secret or variable; name it, never invent its value), rerun (a transient failure) or infrastructure (runners, registries, cloud permissions). files lists the paths to change when known.',
    'rerunLikelyHelps: true only for transient causes such as a network timeout, a registry hiccup or a known flaky test.',
    'workflowPatch: only when the fix belongs in the workflow file shown in <workflow_file>: the complete corrected file in content (not a diff), path exactly as given there, and explanation saying what changed and why. Keep everything else in the file as it is, including comments and indentation. Otherwise null.',
    'questions: what the team should check that the evidence cannot answer, at most three.',
    'Never print, guess or ask for secret values.',
    `Write every text in ${LANGUAGE[language]}; keep code, paths, step names, log lines and identifiers as they are.`,
  ].join('\n');
}

export interface RunFactsBlock {
  repository: string;
  workflow: string;
  workflowPath: string | null;
  number: number;
  attempt: number;
  event: string;
  branch: string | null;
  sha: string | null;
  actor: string | null;
  conclusion: string | null;
  title: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

function iso(at: number | null): string {
  return at === null ? 'unknown' : new Date(at).toISOString();
}

export function runBlock(run: RunFactsBlock): string {
  return [
    '<pipeline_run>',
    `repository: ${run.repository}`,
    `workflow: ${run.workflow}${run.workflowPath ? ` (${run.workflowPath})` : ''}`,
    `run: #${run.number}, attempt ${run.attempt}, event ${run.event}`,
    `branch: ${run.branch ?? 'unknown'}, commit: ${run.sha ?? 'unknown'}`,
    `title: ${run.title ?? ''}`,
    `actor: ${run.actor ?? 'unknown'}`,
    `conclusion: ${run.conclusion ?? 'unknown'}`,
    `started: ${iso(run.startedAt)}, finished: ${iso(run.finishedAt)}`,
    '</pipeline_run>',
  ].join('\n');
}

export const EXCERPT_LIMIT = 24_000;

export function logsBlock(jobs: readonly { name: string; state: string; excerpt: string }[], unavailable: readonly string[]): string {
  const out = ['<failed_jobs>'];
  let budget = EXCERPT_LIMIT;
  for (const job of jobs) {
    const text = job.excerpt.length > budget ? job.excerpt.slice(job.excerpt.length - budget) : job.excerpt;
    budget = Math.max(0, budget - text.length);
    out.push(`<job name="${job.name.replace(/"/g, "'")}" state="${job.state}">`, text, '</job>');
  }
  if (!jobs.length) out.push('No job log could be read.');
  if (unavailable.length) out.push(`Logs not available for: ${unavailable.join(', ')}`);
  out.push('</failed_jobs>');
  return out.join('\n');
}

export const WORKFLOW_LIMIT = 40_000;

export function workflowBlock(file: { path: string; text: string } | null): string {
  if (!file) return '<workflow_file>\nNot available.\n</workflow_file>';
  const text = file.text.length > WORKFLOW_LIMIT ? `${file.text.slice(0, WORKFLOW_LIMIT)}\n[file truncated]` : file.text;
  return `<workflow_file path="${file.path}">\n${text}\n</workflow_file>`;
}

export function changesBlock(changes: { since: string; at: number | null; files: readonly { filename: string; status: string }[]; total: number } | null): string {
  if (!changes) return '<changes_since_green>\nUnknown: no earlier successful run of this workflow is on record.\n</changes_since_green>';
  const lines = changes.files.slice(0, 80).map((file) => `${file.status} ${file.filename}`);
  if (changes.total > lines.length) lines.push(`… and ${changes.total - lines.length} more`);
  return [`<changes_since_green since="${changes.since}" at="${iso(changes.at)}">`, ...(lines.length ? lines : ['No file changes.']), '</changes_since_green>'].join('\n');
}

export function diagnosisOf(result: RunDiagnosisResult, workflowPath: string | null): RunDiagnosisResult {
  const patch = result.workflowPatch;
  const validPatch = patch && workflowPath && patch.path.replace(/^\.?\//, '') === workflowPath && patch.content.trim() ? { ...patch, path: workflowPath } : null;
  return {
    ...result,
    evidence: result.evidence.slice(0, 8).map((item) => ({ ...item, text: item.text.slice(0, 600) })),
    fixes: result.fixes.slice(0, 8),
    questions: result.questions.slice(0, 3),
    workflowPatch: validPatch,
  };
}

export function diagnosisReport(diagnosis: RunDiagnosisResult): string {
  const lines = [`# ${diagnosis.summary}`, '', `Category: ${diagnosis.category}, confidence: ${diagnosis.confidence}`, '', diagnosis.cause];
  if (diagnosis.failedStep) lines.push('', `Failed at: ${diagnosis.failedStep.job} → ${diagnosis.failedStep.step}`);
  if (diagnosis.evidence.length) {
    lines.push('', '## Evidence');
    for (const item of diagnosis.evidence) lines.push(`- ${item.job}${item.line === null ? '' : `:${item.line}`}: \`${item.text}\` — ${item.why}`);
  }
  if (diagnosis.fixes.length) {
    lines.push('', '## Fixes');
    for (const fix of diagnosis.fixes) lines.push(`- [${fix.kind}] ${fix.title}: ${fix.detail}${fix.files.length ? ` (${fix.files.join(', ')})` : ''}`);
  }
  if (diagnosis.rerunLikelyHelps) lines.push('', 'A re-run is likely to pass.');
  if (diagnosis.workflowPatch) lines.push('', `A corrected ${diagnosis.workflowPatch.path} was proposed: ${diagnosis.workflowPatch.explanation}`);
  if (diagnosis.questions.length) {
    lines.push('', '## Open questions');
    for (const question of diagnosis.questions) lines.push(`- ${question}`);
  }
  return lines.join('\n');
}
