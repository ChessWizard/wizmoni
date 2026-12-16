import { z } from 'zod';
import type { DispatchField } from '../dispatch';
import { MAX_DISPATCH_FIELDS } from '../dispatch';
import type { RunRecord } from '../github';
import { stamp } from '../github';
import type { ParsedLog } from '../logs';
import type { PipelineState } from '../model';
import { INPUT_KEY, isActive, stateFacts } from '../model';
import type { ProviderJob, ProviderPending, TextSection } from './common';
import { clip, reduceNeeds, sectionedLog, spanMs } from './common';

export const GCP_PROJECT = /^(?:[a-z0-9.-]{1,63}:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
export const BUILD_LOCATION = /^(?:global|[a-z]+(?:-[a-z]+)+\d+)$/;

export const cloudBuildConnectionSchema = z.object({
  name: z.string().trim().min(1, 'delivery.error.name').max(60, 'delivery.error.name'),
  credentialId: z.string().trim().min(1, 'delivery.provider.cloudbuild.error.credential'),
  project: z
    .string()
    .trim()
    .max(100)
    .refine((value) => !value || GCP_PROJECT.test(value), 'delivery.provider.cloudbuild.error.project')
    .default(''),
});
export type CloudBuildConnectionInput = z.infer<typeof cloudBuildConnectionSchema>;

export interface CloudBuildMeta {
  gcpCredentialId?: string | null;
  project?: string | null;
}

export function splitBuildScope(value: string): { owner: string; name: string } | null {
  const [project, location, ...rest] = value.trim().split('/');
  if (rest.length || !project || !GCP_PROJECT.test(project)) return null;
  const where = (location || 'global').trim();
  if (!BUILD_LOCATION.test(where)) return null;
  return { owner: project, name: where };
}

export function buildsConsoleUrl(project: string, location: string): string {
  return `https://console.cloud.google.com/cloud-build/builds;region=${encodeURIComponent(location)}?project=${encodeURIComponent(project)}`;
}

export interface CbTimeSpan {
  startTime?: string | null;
  endTime?: string | null;
}

export interface CbStep {
  name: string;
  id?: string | null;
  args?: string[] | null;
  entrypoint?: string | null;
  script?: string | null;
  waitFor?: string[] | null;
  status?: string | null;
  timing?: CbTimeSpan | null;
}

export interface CbRepoSource {
  projectId?: string | null;
  repoName?: string | null;
  branchName?: string | null;
  tagName?: string | null;
  commitSha?: string | null;
  substitutions?: Record<string, string> | null;
}

export interface CbBuild {
  id: string;
  name?: string | null;
  status: string;
  statusDetail?: string | null;
  steps?: CbStep[] | null;
  createTime?: string | null;
  startTime?: string | null;
  finishTime?: string | null;
  logUrl?: string | null;
  buildTriggerId?: string | null;
  substitutions?: Record<string, string> | null;
  source?: { repoSource?: CbRepoSource | null; gitSource?: { url?: string | null; revision?: string | null } | null; connectedRepository?: { repository?: string | null; revision?: string | null } | null } | null;
  sourceProvenance?: {
    resolvedRepoSource?: CbRepoSource | null;
    resolvedGitSource?: { url?: string | null; revision?: string | null } | null;
    resolvedConnectedRepository?: { repository?: string | null; revision?: string | null } | null;
  } | null;
  approval?: { state?: string | null } | null;
  failureInfo?: { type?: string | null; detail?: string | null } | null;
}

export interface CbTrigger {
  id: string;
  name?: string | null;
  description?: string | null;
  disabled?: boolean | null;
  substitutions?: Record<string, string> | null;
  github?: { push?: { branch?: string | null; tag?: string | null } | null } | null;
  repositoryEventConfig?: { push?: { branch?: string | null; tag?: string | null } | null } | null;
  triggerTemplate?: CbRepoSource | null;
  sourceToBuild?: { ref?: string | null } | null;
}

export interface CbOperation {
  name?: string | null;
  done?: boolean | null;
  metadata?: { build?: CbBuild | null } | null;
}

export interface CbLogEntry {
  timestamp?: string | null;
  textPayload?: string | null;
  jsonPayload?: Record<string, unknown> | null;
  labels?: Record<string, string> | null;
  severity?: string | null;
}

export function cloudBuildState(status: string | null | undefined, approval?: string | null): PipelineState {
  switch (status) {
    case 'SUCCESS':
      return 'success';
    case 'FAILURE':
    case 'INTERNAL_ERROR':
    case 'TIMEOUT':
    case 'EXPIRED':
      return 'failure';
    case 'CANCELLED':
      return 'cancelled';
    case 'WORKING':
      return 'running';
    case 'PENDING':
      return approval === 'PENDING' ? 'waiting' : 'queued';
    case 'QUEUED':
      return 'queued';
    default:
      return 'neutral';
  }
}

export function buildSubstitution(build: CbBuild, key: string): string | null {
  const value = build.substitutions?.[key];
  return typeof value === 'string' && value ? value : null;
}

export function buildBranch(build: CbBuild): string | null {
  const repo = build.source?.repoSource ?? build.sourceProvenance?.resolvedRepoSource ?? null;
  return buildSubstitution(build, 'BRANCH_NAME') ?? buildSubstitution(build, 'TAG_NAME') ?? repo?.branchName ?? repo?.tagName ?? null;
}

export function buildSha(build: CbBuild): string | null {
  const provenance = build.sourceProvenance;
  return (
    buildSubstitution(build, 'COMMIT_SHA') ??
    buildSubstitution(build, 'REVISION_ID') ??
    provenance?.resolvedRepoSource?.commitSha ??
    provenance?.resolvedGitSource?.revision ??
    provenance?.resolvedConnectedRepository?.revision ??
    null
  );
}

export function buildEvent(build: CbBuild): string {
  if (buildSubstitution(build, '_PR_NUMBER')) return 'pull_request';
  return build.buildTriggerId ? 'trigger' : 'api';
}

export function cloudBuildRunRecord(build: CbBuild, trigger: string | null, number: number): RunRecord {
  const state = cloudBuildState(build.status, build.approval?.state ?? null);
  const facts = stateFacts(state);
  const sha = buildSha(build);
  return {
    externalId: build.id,
    number,
    attempt: 1,
    workflow: (clip(trigger, 200) ?? (build.buildTriggerId ? build.buildTriggerId.slice(0, 200) : 'build')).slice(0, 200),
    workflowPath: build.buildTriggerId ? build.buildTriggerId.slice(0, 300) : null,
    title: state === 'failure' ? clip(build.failureInfo?.detail ?? build.statusDetail, 300) : null,
    event: buildEvent(build),
    branch: clip(buildBranch(build), 200),
    sha: sha && /^[0-9a-f]{7,64}$/i.test(sha) ? sha : null,
    actor: null,
    status: facts.status,
    conclusion: facts.conclusion,
    url: build.logUrl ?? null,
    pullNumbers: [],
    startedAt: stamp(build.startTime) ?? stamp(build.createTime),
    finishedAt: facts.status === 'completed' ? (stamp(build.finishTime) ?? stamp(build.createTime)) : null,
  };
}

export function stepKey(step: CbStep, index: number): string {
  return step.id?.trim() || String(index);
}

export function stepName(step: CbStep, index: number): string {
  const image = step.name.split('/').pop() ?? step.name;
  return step.id?.trim() ? step.id.trim() : `Step #${index} · ${image}`;
}

function stepState(step: CbStep, build: PipelineState): PipelineState {
  if (step.status && step.status !== 'STATUS_UNKNOWN') {
    const state = cloudBuildState(step.status, null);
    if (state !== 'neutral') return state;
  }
  if (step.timing?.startTime && !step.timing.endTime) return isActive(build) ? 'running' : build === 'success' ? 'success' : build;
  if (step.timing?.endTime) return 'success';
  return isActive(build) ? 'queued' : 'skipped';
}

export function cloudBuildJobs(build: CbBuild, now = Date.now()): ProviderJob[] {
  const steps = build.steps ?? [];
  const buildState = cloudBuildState(build.status, build.approval?.state ?? null);
  const keys = steps.map((step, index) => stepKey(step, index));
  const needs = reduceNeeds(
    steps.map((step, index) => {
      const waits = (step.waitFor ?? []).filter((item) => typeof item === 'string' && item.trim());
      if (waits.includes('-')) return { key: keys[index], needs: [], implicit: false };
      if (waits.length) return { key: keys[index], needs: waits, implicit: false };
      return { key: keys[index], needs: keys.slice(0, index), implicit: true };
    }),
  );
  return steps.map((step, index) => {
    const startedAt = stamp(step.timing?.startTime);
    const finishedAt = stamp(step.timing?.endTime);
    const state = stepState(step, buildState);
    return {
      id: index + 1,
      name: stepName(step, index),
      key: keys[index],
      needs: needs.get(keys[index]) ?? [],
      group: null,
      state,
      startedAt: startedAt?.getTime() ?? null,
      finishedAt: finishedAt?.getTime() ?? null,
      durationMs: spanMs(startedAt, finishedAt ?? (startedAt && state === 'running' ? new Date(now) : null)),
      url: build.logUrl ?? null,
      runner: step.name,
      steps: [],
    };
  });
}

export function cloudBuildPending(build: CbBuild, name: string): ProviderPending[] {
  return build.approval?.state === 'PENDING' ? [{ id: 1, name, canApprove: true, reviewers: [], waitTimerMin: null }] : [];
}

export function triggerPush(trigger: CbTrigger): { branch: string | null; tag: string | null } {
  const push = trigger.github?.push ?? trigger.repositoryEventConfig?.push ?? null;
  return { branch: push?.branch ?? trigger.triggerTemplate?.branchName ?? null, tag: push?.tag ?? trigger.triggerTemplate?.tagName ?? null };
}

function literal(pattern: string | null): string | null {
  if (!pattern) return null;
  const text = pattern.replace(/^\^/, '').replace(/\$$/, '');
  return /^[A-Za-z0-9._/-]+$/.test(text) ? text : null;
}

export function triggerRef(trigger: CbTrigger): string | null {
  const push = triggerPush(trigger);
  const fromSource = trigger.sourceToBuild?.ref?.replace(/^refs\/(heads|tags)\//, '') ?? null;
  return literal(push.branch) ?? literal(push.tag) ?? fromSource;
}

export function cloudBuildFields(trigger: CbTrigger): DispatchField[] {
  return Object.entries(trigger.substitutions ?? {})
    .filter(([name]) => name.startsWith('_') && INPUT_KEY.test(name))
    .slice(0, MAX_DISPATCH_FIELDS)
    .map(([name, value]): DispatchField => ({ name, type: 'string', description: null, required: false, default: typeof value === 'string' ? value : null, options: [] }));
}

export function triggerRefKind(trigger: CbTrigger): 'tag' | 'branch' {
  const push = triggerPush(trigger);
  return push.tag && !push.branch ? 'tag' : 'branch';
}

export function cloudBuildSource(kind: 'tag' | 'branch', ref: string, substitutions: Record<string, string>): CbRepoSource {
  const clean = ref.trim();
  const source: CbRepoSource = Object.keys(substitutions).length ? { substitutions } : {};
  if (!clean) return source;
  if (/^[0-9a-f]{40}$/i.test(clean)) return { ...source, commitSha: clean };
  if (clean.startsWith('refs/tags/')) return { ...source, tagName: clean.slice('refs/tags/'.length) };
  if (clean.startsWith('refs/heads/')) return { ...source, branchName: clean.slice('refs/heads/'.length) };
  return kind === 'tag' ? { ...source, tagName: clean } : { ...source, branchName: clean };
}

export function entryStep(entry: CbLogEntry): { step: number | null; text: string } {
  const text = entry.textPayload ?? (entry.jsonPayload ? String(entry.jsonPayload.message ?? entry.jsonPayload.textPayload ?? JSON.stringify(entry.jsonPayload)) : '');
  const label = entry.labels?.build_step ?? '';
  const fromLabel = /^Step #(\d+)/.exec(label);
  if (fromLabel) return { step: Number(fromLabel[1]), text: text.replace(/^Step #\d+(?: - "[^"]*")?: ?/, '') };
  const fromText = /^Step #(\d+)(?: - "[^"]*")?: ?/.exec(text);
  if (fromText) return { step: Number(fromText[1]), text: text.slice(fromText[0].length) };
  return { step: null, text };
}

export function cloudBuildLog(entries: readonly CbLogEntry[], index: number, name: string, state: PipelineState): ParsedLog {
  const lines: TextSection['lines'] = [];
  for (const entry of entries) {
    const found = entryStep(entry);
    if (found.step !== index) continue;
    const at = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
    const severity = (entry.severity ?? '').toUpperCase();
    for (const part of found.text.replace(/\n$/, '').split('\n')) {
      lines.push({ text: part, at: Number.isFinite(at) ? at : null, ...(severity === 'ERROR' || severity === 'CRITICAL' || severity === 'ALERT' || severity === 'EMERGENCY' ? { kind: 'error' as const } : {}) });
    }
  }
  return sectionedLog([{ name, state, lines }]);
}
