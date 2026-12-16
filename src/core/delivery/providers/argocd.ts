import { z } from 'zod';
import type { DispatchField } from '../dispatch';
import type { RunRecord } from '../github';
import { stamp } from '../github';
import type { ParsedLog } from '../logs';
import type { PipelineState } from '../model';
import { stateFacts } from '../model';
import type { ProviderJob, TextSection } from './common';
import { clip, sectionedLog } from './common';

export const ARGO_NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
export const ARGO_APP = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;

export function argoServer(value: string): string {
  return value.trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '');
}

export const argoConnectionSchema = z.object({
  name: z.string().trim().min(1, 'delivery.error.name').max(60, 'delivery.error.name'),
  serverUrl: z
    .string()
    .trim()
    .max(300)
    .refine((value) => /^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(value), 'delivery.provider.argocd.error.serverUrl')
    .transform(argoServer),
  token: z.string().trim().min(20, 'delivery.provider.argocd.error.token').max(8000, 'delivery.provider.argocd.error.token').regex(/^[A-Za-z0-9_\-.=]+$/, 'delivery.provider.argocd.error.token'),
  ca: z
    .string()
    .trim()
    .max(20000)
    .refine((value) => !value || /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(value), 'delivery.provider.argocd.error.ca')
    .default(''),
  insecure: z.boolean().default(false),
});
export type ArgoConnectionInput = z.infer<typeof argoConnectionSchema>;

export const argoTokenSchema = z.object({ token: argoConnectionSchema.shape.token });

export interface ArgoMeta {
  serverUrl?: string | null;
  insecure?: boolean | null;
  username?: string | null;
}

export interface ArgoSecret {
  token: string;
  ca: string | null;
}

export interface ArgoSource {
  repoURL?: string | null;
  path?: string | null;
  chart?: string | null;
  targetRevision?: string | null;
}

export interface ArgoInitiator {
  username?: string | null;
  automated?: boolean | null;
}

export interface ArgoResourceResult {
  group?: string | null;
  version?: string | null;
  kind?: string | null;
  namespace?: string | null;
  name?: string | null;
  status?: string | null;
  message?: string | null;
  hookType?: string | null;
  hookPhase?: string | null;
  syncPhase?: string | null;
}

export interface ArgoOperationState {
  operation?: { sync?: { revision?: string | null; revisions?: string[] | null; dryRun?: boolean | null; prune?: boolean | null } | null; initiatedBy?: ArgoInitiator | null } | null;
  phase?: string | null;
  message?: string | null;
  syncResult?: { resources?: ArgoResourceResult[] | null; revision?: string | null; revisions?: string[] | null } | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  retryCount?: number | null;
}

export interface ArgoHistory {
  id: number;
  revision?: string | null;
  revisions?: string[] | null;
  deployedAt?: string | null;
  deployStartedAt?: string | null;
  source?: ArgoSource | null;
  sources?: ArgoSource[] | null;
  initiatedBy?: ArgoInitiator | null;
}

export interface ArgoApp {
  metadata: { name: string; namespace?: string | null; resourceVersion?: string | null; uid?: string | null };
  spec?: { project?: string | null; source?: ArgoSource | null; sources?: ArgoSource[] | null; syncPolicy?: { automated?: Record<string, unknown> | null } | null } | null;
  status?: {
    history?: ArgoHistory[] | null;
    operationState?: ArgoOperationState | null;
    sync?: { status?: string | null; revision?: string | null } | null;
    health?: { status?: string | null } | null;
    resources?: { group?: string | null; kind?: string | null; namespace?: string | null; name?: string | null; syncWave?: number | null }[] | null;
  } | null;
}

export function appSource(app: ArgoApp): ArgoSource | null {
  return app.spec?.source ?? app.spec?.sources?.[0] ?? null;
}

export function argoAppUrl(server: string, app: { metadata: { name: string; namespace?: string | null } }): string {
  const namespace = app.metadata.namespace;
  return `${server}/applications/${namespace ? `${encodeURIComponent(namespace)}/` : ''}${encodeURIComponent(app.metadata.name)}`;
}

export function argoState(phase: string | null | undefined): PipelineState {
  switch (phase) {
    case 'Succeeded':
      return 'success';
    case 'Failed':
    case 'Error':
      return 'failure';
    case 'Running':
    case 'Terminating':
      return 'running';
    default:
      return 'queued';
  }
}

function iso(value: string | null | undefined): string | null {
  const at = stamp(value);
  return at ? at.toISOString() : null;
}

function eventOf(initiator: ArgoInitiator | null | undefined, dryRun = false): string {
  if (dryRun) return 'dry_run';
  if (initiator?.automated) return 'automated';
  if (initiator?.username) return 'manual';
  return 'sync';
}

export function argoRuns(app: ArgoApp, server: string): RunRecord[] {
  const url = argoAppUrl(server, app);
  const history = [...(app.status?.history ?? [])].sort((a, b) => a.id - b.id);
  const records = new Map<string, RunRecord>();
  for (const entry of history) {
    const externalId = iso(entry.deployStartedAt) ?? iso(entry.deployedAt);
    if (!externalId) continue;
    const source = entry.source ?? entry.sources?.[0] ?? appSource(app);
    records.set(externalId, {
      externalId,
      number: entry.id,
      attempt: 1,
      workflow: 'sync',
      workflowPath: null,
      title: null,
      event: eventOf(entry.initiatedBy),
      branch: clip(source?.targetRevision, 200),
      sha: entry.revision ?? entry.revisions?.[0] ?? null,
      actor: entry.initiatedBy?.username ?? null,
      ...stateFacts('success'),
      url,
      pullNumbers: [],
      startedAt: stamp(entry.deployStartedAt) ?? stamp(entry.deployedAt),
      finishedAt: stamp(entry.deployedAt),
    });
  }
  const op = app.status?.operationState;
  const started = iso(op?.startedAt);
  if (op && started) {
    const state = argoState(op.phase);
    const facts = stateFacts(state);
    const sync = op.operation?.sync ?? null;
    const known = records.get(started);
    const latest = history[history.length - 1];
    const number = known?.number ?? (latest ? latest.id + 1 : 1);
    records.set(started, {
      externalId: started,
      number,
      attempt: (op.retryCount ?? 0) + 1,
      workflow: 'sync',
      workflowPath: null,
      title: state === 'success' ? null : clip(op.message, 300),
      event: eventOf(op.operation?.initiatedBy, Boolean(sync?.dryRun)),
      branch: known?.branch ?? clip(appSource(app)?.targetRevision, 200),
      sha: op.syncResult?.revision ?? op.syncResult?.revisions?.[0] ?? sync?.revision ?? sync?.revisions?.[0] ?? known?.sha ?? null,
      actor: op.operation?.initiatedBy?.username ?? known?.actor ?? null,
      status: facts.status,
      conclusion: facts.conclusion,
      url,
      pullNumbers: [],
      startedAt: stamp(op.startedAt),
      finishedAt: facts.status === 'completed' ? (stamp(op.finishedAt) ?? known?.finishedAt ?? null) : null,
    });
  }
  return [...records.values()].sort((a, b) => (a.startedAt?.getTime() ?? 0) - (b.startedAt?.getTime() ?? 0));
}

export function currentOperationId(app: ArgoApp): string | null {
  return iso(app.status?.operationState?.startedAt);
}

const PHASES = ['PreSync', 'Sync', 'PostSync', 'SyncFail', 'PostDelete'];

function phaseOf(result: ArgoResourceResult): string {
  return result.syncPhase || result.hookType || 'Sync';
}

function resourceKey(item: { group?: string | null; kind?: string | null; namespace?: string | null; name?: string | null }): string {
  return `${item.group ?? ''}/${item.kind ?? ''}/${item.namespace ?? ''}/${item.name ?? ''}`;
}

export function argoResourceState(result: ArgoResourceResult, operation: PipelineState): PipelineState {
  if (result.hookPhase) {
    const state = argoState(result.hookPhase);
    return state === 'queued' && operation !== 'running' ? 'neutral' : state;
  }
  if (result.status === 'SyncFailed') return 'failure';
  if (result.status === 'PruneSkipped') return 'skipped';
  if (result.status === 'Synced' || result.status === 'Pruned') return 'success';
  return operation === 'running' ? 'running' : 'neutral';
}

function combine(states: readonly PipelineState[]): PipelineState {
  if (states.includes('failure')) return 'failure';
  if (states.includes('running')) return 'running';
  if (states.includes('queued')) return 'queued';
  if (states.length && states.every((state) => state === 'skipped')) return 'skipped';
  if (states.every((state) => state === 'success' || state === 'skipped')) return 'success';
  return 'neutral';
}

export interface ArgoJobGroup {
  key: string;
  phase: string;
  wave: number;
  resources: ArgoResourceResult[];
}

export function argoGroups(app: ArgoApp): ArgoJobGroup[] {
  const results = app.status?.operationState?.syncResult?.resources ?? [];
  const waves = new Map((app.status?.resources ?? []).map((item) => [resourceKey(item), item.syncWave ?? 0]));
  const groups = new Map<string, ArgoJobGroup>();
  for (const result of results) {
    const phase = phaseOf(result);
    const wave = waves.get(resourceKey(result)) ?? 0;
    const key = `${phase}:${wave}`;
    const group = groups.get(key) ?? { key, phase, wave, resources: [] };
    group.resources.push(result);
    groups.set(key, group);
  }
  const rank = (phase: string) => {
    const index = PHASES.indexOf(phase);
    return index === -1 ? PHASES.length : index;
  };
  return [...groups.values()].sort((a, b) => rank(a.phase) - rank(b.phase) || a.wave - b.wave);
}

export function resourceLabel(result: ArgoResourceResult): string {
  return `${result.kind ?? 'Resource'}/${result.name ?? '?'}`;
}

export function argoJobs(app: ArgoApp, server: string): ProviderJob[] {
  const op = app.status?.operationState;
  if (!op) return [];
  const operation = argoState(op.phase);
  const groups = argoGroups(app);
  const perPhase = new Map<string, number>();
  for (const group of groups) perPhase.set(group.phase, (perPhase.get(group.phase) ?? 0) + 1);
  const started = stamp(op.startedAt);
  const finished = stamp(op.finishedAt);
  const url = argoAppUrl(server, app);
  return groups.map((group, index) => {
    const steps = group.resources.map((result, position) => ({ number: position + 1, name: resourceLabel(result), state: argoResourceState(result, operation), startedAt: null, durationMs: null }));
    return {
      id: index + 1,
      name: (perPhase.get(group.phase) ?? 0) > 1 || group.wave !== 0 ? `${group.phase} · wave ${group.wave}` : group.phase,
      key: group.key,
      needs: index > 0 ? [groups[index - 1].key] : [],
      group: group.phase,
      state: combine(steps.map((step) => step.state)),
      startedAt: index === 0 ? (started?.getTime() ?? null) : null,
      finishedAt: index === groups.length - 1 && operation !== 'running' ? (finished?.getTime() ?? null) : null,
      durationMs: null,
      url,
      runner: null,
      steps,
    };
  });
}

export function argoLog(app: ArgoApp, jobId: number): { name: string; state: PipelineState; log: ParsedLog } | null {
  const op = app.status?.operationState;
  if (!op) return null;
  const operation = argoState(op.phase);
  const groups = argoGroups(app);
  const group = groups[jobId - 1];
  if (!group) return null;
  const at = stamp(op.startedAt)?.getTime() ?? null;
  const sections: TextSection[] = [];
  if (op.message) sections.push({ name: 'operation', state: operation, lines: op.message.split('\n').map((text) => ({ text, at })) });
  const lines = group.resources.map((result) => {
    const state = argoResourceState(result, operation);
    const where = result.namespace ? ` (${result.namespace})` : '';
    const status = result.hookPhase ?? result.status ?? '';
    const text = `${resourceLabel(result)}${where} ${status}${result.message ? `: ${result.message}` : ''}`.trim();
    return { text, at, ...(state === 'failure' ? { kind: 'error' as const } : {}) };
  });
  const state = combine(group.resources.map((result) => argoResourceState(result, operation)));
  sections.push({ name: group.phase, state, lines });
  const name = groups.filter((item) => item.phase === group.phase).length > 1 || group.wave !== 0 ? `${group.phase} · wave ${group.wave}` : group.phase;
  return { name, state, log: sectionedLog(sections) };
}

export function argoFields(): DispatchField[] {
  return [
    { name: 'prune', type: 'boolean', description: null, required: false, default: 'false', options: [] },
    { name: 'dryRun', type: 'boolean', description: null, required: false, default: 'false', options: [] },
  ];
}

export function argoSyncBody(app: ArgoApp, revision: string | null, values: Record<string, string>): Record<string, unknown> {
  return {
    name: app.metadata.name,
    ...(app.metadata.namespace ? { appNamespace: app.metadata.namespace } : {}),
    ...(revision ? { revision } : {}),
    prune: values.prune === 'true',
    dryRun: values.dryRun === 'true',
  };
}

export function argoTokenExpiry(token: string): string | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? new Date(payload.exp * 1000).toISOString() : null;
  } catch {
    return null;
  }
}

export function historyEntry(app: ArgoApp, externalId: string): ArgoHistory | null {
  return (app.status?.history ?? []).find((entry) => iso(entry.deployStartedAt) === externalId || iso(entry.deployedAt) === externalId) ?? null;
}

export function historyJobs(entry: ArgoHistory | null, state: PipelineState, url: string): ProviderJob[] {
  const started = stamp(entry?.deployStartedAt);
  const finished = stamp(entry?.deployedAt);
  return [
    {
      id: 1,
      name: 'Sync',
      key: 'Sync:0',
      needs: [],
      group: 'Sync',
      state,
      startedAt: started?.getTime() ?? null,
      finishedAt: finished?.getTime() ?? null,
      durationMs: started && finished ? Math.max(0, finished.getTime() - started.getTime()) : null,
      url,
      runner: null,
      steps: [],
    },
  ];
}

export function historyLog(entry: ArgoHistory | null, state: PipelineState): ParsedLog {
  const source = entry?.source ?? entry?.sources?.[0] ?? null;
  const at = stamp(entry?.deployedAt)?.getTime() ?? null;
  const lines = [
    entry ? `history #${entry.id}` : '',
    entry?.revision || entry?.revisions?.length ? `revision ${entry.revision ?? entry.revisions?.join(', ')}` : '',
    source?.repoURL ? `source ${source.repoURL}${source.path ? ` ${source.path}` : ''}${source.chart ? ` chart ${source.chart}` : ''}` : '',
    source?.targetRevision ? `target ${source.targetRevision}` : '',
    entry?.initiatedBy?.username ? `initiated by ${entry.initiatedBy.username}` : entry?.initiatedBy?.automated ? 'initiated by automated sync' : '',
    entry?.deployedAt ? `deployed at ${entry.deployedAt}` : '',
  ].filter(Boolean);
  return sectionedLog([{ name: 'Sync', state, lines: lines.map((text) => ({ text, at })) }]);
}
