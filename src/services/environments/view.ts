import type { Prisma } from '@prisma/client';
import type { Access } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { ValueWarning } from '@/core/environments/classify';
import { readFacts, warningsOf } from '@/core/environments/classify';
import { targetOfHost } from '@/core/environments/clouds';
import type { EntryAge, EntryKind, EntryType, RequestStatus, Stage, StoreKind, TargetKind } from '@/core/environments/model';
import { REQUEST_FACTS, RUNTIME_TARGETS, canDecide, entryAge } from '@/core/environments/model';
import type { TargetState } from '@/core/environments/plan';
import { planOptions, targetState, waitingNames } from '@/core/environments/plan';
import { PULL_PATH } from '@/core/environments/pull';
import { hostOf } from '@/core/hosts/target';
import type { CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import { describesRemote } from '@/core/remote/model';
import { decryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import type { ResourceRecord } from '@/services/resources/repo';
import { deliveredOf, takes, wantedOf } from './deliver';
import type { ChangeSummary } from './requests';
import { approversOf } from './requests';
import { driftNames } from './watch';

export interface EntryPlace {
  targetId: string;
  name: string;
  kind: TargetKind;
  version: number | null;
  current: boolean;
}

export interface EntryView {
  id: string;
  key: string;
  kind: EntryKind;
  type: EntryType;
  note: string;
  version: number;
  value: string | null;
  hint: string;
  mode: 'live' | 'test' | null;
  warnings: ValueWarning[];
  twins: string[];
  changedAt: number;
  changedBy: string | null;
  rotateDays: number | null;
  expiresAt: number | null;
  age: EntryAge;
  stored: boolean;
  places: EntryPlace[];
}

export interface TargetView {
  id: string;
  kind: TargetKind;
  name: string;
  place: string;
  config: Record<string, unknown>;
  secrets: boolean;
  takesAll: boolean;
  picked: string[];
  prune: boolean;
  repositoryId: string | null;
  resourceId: string | null;
  state: TargetState;
  waiting: string[];
  drift: string[];
  error: string | null;
  checkedAt: number | null;
  deliveredAt: number | null;
  busy: boolean;
  runtime: boolean;
}

export interface EnvironmentView {
  id: string;
  key: string;
  name: string;
  stage: Stage;
  description: string;
  protected: boolean;
  revealable: boolean;
  storeId: string | null;
  entries: EntryView[];
  hiddenSecrets: number;
  targets: TargetView[];
}

export interface StoreView {
  id: string;
  kind: StoreKind;
  name: string;
  place: string;
  config: Record<string, unknown>;
  credentialId: string | null;
  checkedAt: number | null;
  error: string | null;
  environments: string[];
  values: number;
}

export interface TokenView {
  id: string;
  environmentId: string;
  name: string;
  prefix: string;
  keys: string[];
  networks: string[];
  createdBy: string | null;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  lastUsedAt: number | null;
  lastUsedFrom: string | null;
  uses: number;
  expired: boolean;
}

export interface RequestView {
  id: string;
  environmentId: string;
  environment: string;
  summary: ChangeSummary;
  note: string;
  status: RequestStatus;
  requestedBy: string;
  requestedAt: number;
  mine: boolean;
  decidable: boolean;
  decidedBy: string | null;
  decidedAt: number | null;
  decisionNote: string | null;
  error: string | null;
}

export interface DeliveryView {
  id: string;
  environment: string;
  target: string;
  kind: TargetKind;
  status: string;
  changes: { name: string; action: string; kind: string }[];
  previous: string[];
  error: string | null;
  actor: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface EnvironmentChoices {
  repositories: { id: string; kind: 'github' | 'gitlab'; name: string }[];
  resources: { id: string; kind: TargetKind; name: string }[];
  credentials: { id: string; name: string; cloud: CloudId; project: string | null; region: string | null }[];
}

export interface EnvironmentRights {
  view: boolean;
  history: boolean;
  values: boolean;
  sync: boolean;
  targets: boolean;
  protect: boolean;
  manage: boolean;
  secretsView: boolean;
  secretValues: boolean;
  secretDelete: boolean;
  secretTargets: boolean;
  reveal: boolean;
  stores: boolean;
  tokens: boolean;
  runtime: boolean;
  repositories: boolean;
  resources: boolean;
  remote: boolean;
  owner: boolean;
}

export interface EnvironmentsData {
  project: { id: string; slug: string; name: string };
  environments: EnvironmentView[];
  stores: StoreView[];
  tokens: TokenView[];
  requests: RequestView[];
  deliveries: DeliveryView[];
  choices: EnvironmentChoices;
  rights: EnvironmentRights;
  pull: string;
  at: number;
}

const ENVIRONMENT_INCLUDE = {
  entries: { orderBy: { key: 'asc' } },
  targets: { orderBy: { createdAt: 'asc' }, include: { bindings: true, repository: { select: { owner: true, name: true, provider: true } }, resource: { select: { name: true } } } },
} satisfies Prisma.AppEnvironmentInclude;

type EnvironmentRow = Prisma.AppEnvironmentGetPayload<{ include: typeof ENVIRONMENT_INCLUDE }>;
type TargetWithPlace = EnvironmentRow['targets'][number];

export function rightsOf(access: Access, role: string): EnvironmentRights {
  return {
    view: permits(access, 'environments', 'view'),
    history: allows(access, 'environments.history'),
    values: allows(access, 'environments.values'),
    sync: allows(access, 'environments.sync'),
    targets: allows(access, 'environments.targets'),
    protect: allows(access, 'environments.protection') && permits(access, 'secrets', 'configure'),
    manage: allows(access, 'environments.manage'),
    secretsView: permits(access, 'secrets', 'view'),
    secretValues: allows(access, 'secrets.values'),
    secretDelete: allows(access, 'secrets.values.delete'),
    secretTargets: allows(access, 'secrets.targets'),
    reveal: allows(access, 'secrets.reveal'),
    stores: allows(access, 'secrets.stores'),
    tokens: allows(access, 'secrets.tokens'),
    runtime: allows(access, 'resources.revisions.change'),
    repositories: allows(access, 'delivery.connections'),
    resources: allows(access, 'resources.manage'),
    remote: allows(access, 'onprem.remote.connect'),
    owner: role === 'OWNER',
  };
}

export function placeOf(target: Pick<TargetWithPlace, 'kind' | 'config' | 'repository' | 'resource'>): string {
  const config = (target.config ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof config[key] === 'string' ? (config[key] as string) : '');
  if (target.repository) {
    const scope = target.kind === 'github' ? (text('scope') === 'environment' ? text('environment') : '') : text('scope') === '*' ? '' : text('scope');
    return `${target.repository.owner}/${target.repository.name}${scope ? ` · ${scope}` : ''}`;
  }
  if (target.kind === 'env_file') return `${text('username')}@${text('host')}:${text('path')}`;
  if (target.kind === 'kubernetes') return `${target.resource?.name ?? ''} · ${text('secretName')}`;
  return target.resource?.name ?? '';
}

function targetView(target: TargetWithPlace, entries: EnvironmentRow['entries'], now: number): TargetView {
  const kind = target.kind as TargetKind;
  const delivered = target.bindings.map(deliveredOf);
  const waiting = waitingNames(entries.filter((entry) => takes(target, entry)).map(wantedOf), delivered, planOptions({ kind, prune: target.prune }));
  const drift = driftNames(target.drift);
  return {
    id: target.id,
    kind,
    name: target.name,
    place: placeOf(target),
    config: (target.config ?? {}) as Record<string, unknown>,
    secrets: target.secrets,
    takesAll: target.takesAll,
    picked: target.picked,
    prune: target.prune,
    repositoryId: target.repositoryId,
    resourceId: target.resourceId,
    state: targetState({ deliveredAt: target.deliveredAt?.getTime() ?? null, failed: target.status === 'failed', drifted: drift.length, waiting: waiting.length }),
    waiting,
    drift,
    error: target.error,
    checkedAt: target.checkedAt?.getTime() ?? null,
    deliveredAt: target.deliveredAt?.getTime() ?? null,
    busy: (target.busyUntil?.getTime() ?? 0) > now,
    runtime: RUNTIME_TARGETS.includes(kind),
  };
}

function entryPlaces(entry: EnvironmentRow['entries'][number], targets: EnvironmentRow['targets']): EntryPlace[] {
  return targets
    .filter((target) => takes(target, entry))
    .map((target) => {
      const binding = target.bindings.find((item) => item.entryId === entry.id);
      return { targetId: target.id, name: target.name, kind: target.kind as TargetKind, version: binding?.at ? binding.version : null, current: Boolean(binding?.at) && binding?.print === entry.print };
    });
}

async function plainValues(rows: readonly EnvironmentRow[]): Promise<Map<string, string>> {
  const variables = rows.flatMap((row) => row.entries.filter((entry) => entry.kind === 'variable' && entry.version > 0));
  if (!variables.length) return new Map();
  const versions = await prisma.envVersion.findMany({ where: { OR: variables.map((entry) => ({ entryId: entry.id, version: entry.version })) }, select: { entryId: true, value: true } });
  return new Map(versions.flatMap((version) => {
    const value = decryptSecret(version.value);
    return value === null ? [] : [[version.entryId, value] as const];
  }));
}

function storePlace(kind: string, value: unknown): string {
  const config = (value ?? {}) as Record<string, unknown>;
  if (kind === 'vault') return `${config.address ?? ''} · ${config.mount ?? ''}/${config.path ?? ''}`;
  const place = kind === 'gcp' ? config.project : kind === 'aws' ? config.region : config.vault;
  return `${place ?? ''}${config.prefix ? ` · ${config.prefix}*` : ''}`;
}

async function choicesOf(projectId: string): Promise<EnvironmentChoices> {
  const [repositories, resources, credentials] = await Promise.all([
    prisma.codeRepository.findMany({ where: { projectId, provider: { in: ['github', 'gitlab'] } }, orderBy: [{ owner: 'asc' }, { name: 'asc' }], select: { id: true, provider: true, owner: true, name: true } }),
    prisma.resource.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    prisma.credential.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, meta: true } }),
  ]);
  return {
    repositories: repositories.map((item) => ({ id: item.id, kind: item.provider as 'github' | 'gitlab', name: `${item.owner}/${item.name}` })),
    resources: resources.flatMap((item) => {
      const type = hostOf((item as unknown as ResourceRecord).kind, item.config).type;
      const kind = item.kind === 'machine' ? (type === 'none' ? ('customer_server' as const) : null) : describesRemote(item.config) ? null : targetOfHost(type);
      return kind ? [{ id: item.id, kind, name: item.name }] : [];
    }),
    credentials: credentials.flatMap((item) => {
      const cloud = cloudOfConnection(item.kind);
      const meta = (item.meta ?? {}) as { project?: string | null; aws?: { region?: string } };
      return cloud ? [{ id: item.id, name: item.name, cloud, project: meta.project ?? null, region: meta.aws?.region ?? null }] : [];
    }),
  };
}

export async function loadEnvironments(project: { id: string; slug: string; name: string }, user: { id: string; role: string; access: Access }, now = Date.now()): Promise<EnvironmentsData> {
  const rights = rightsOf(user.access, user.role);
  const [rows, stores, tokens, requests, deliveries, choices, approvers] = await Promise.all([
    prisma.appEnvironment.findMany({ where: { projectId: project.id }, orderBy: [{ rank: 'desc' }, { name: 'asc' }], include: ENVIRONMENT_INCLUDE }),
    prisma.secretStore.findMany({ where: { projectId: project.id }, orderBy: { name: 'asc' }, include: { _count: { select: { versions: { where: { retiredAt: null } } } } } }),
    rights.secretsView ? prisma.envToken.findMany({ where: { projectId: project.id }, orderBy: [{ createdAt: 'desc' }], take: 100 }) : [],
    prisma.envRequest.findMany({ where: { projectId: project.id }, orderBy: { requestedAt: 'desc' }, take: 60, include: { environment: { select: { name: true } } } }),
    prisma.envDelivery.findMany({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' }, take: 60, include: { environment: { select: { name: true } }, target: { select: { name: true, kind: true } } } }),
    choicesOf(project.id),
    approversOf(project.id),
  ]);
  const values = rights.view ? await plainValues(rows) : new Map<string, string>();
  const twins = new Map<string, Set<string>>();
  for (const row of rows) for (const entry of row.entries) if (entry.version > 0) twins.set(`${entry.key}:${entry.print}`, (twins.get(`${entry.key}:${entry.print}`) ?? new Set()).add(row.key));
  const nameOf = new Map(rows.map((row) => [row.key, row.name]));
  const stageOf = new Map(rows.map((row) => [row.key, row.stage]));
  const visible = (entry: { kind: string }) => (entry.kind === 'secret' ? rights.secretsView : rights.view);
  return {
    project,
    rights,
    choices,
    pull: publicUrl(PULL_PATH) ?? '',
    at: now,
    environments: rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      stage: row.stage as Stage,
      description: row.description,
      protected: row.protected,
      revealable: row.revealable,
      storeId: row.storeId,
      hiddenSecrets: rights.secretsView ? 0 : row.entries.filter((entry) => entry.kind === 'secret').length,
      entries: row.entries.filter(visible).map((entry) => {
        const facts = readFacts(entry.facts);
        const others = [...(twins.get(`${entry.key}:${entry.print}`) ?? [])].filter((key) => key !== row.key);
        const crosses = entry.kind === 'secret' && others.some((key) => (stageOf.get(key) === 'production') !== (row.stage === 'production'));
        const expiresAt = entry.expiresAt?.getTime() ?? null;
        return {
          id: entry.id,
          key: entry.key,
          kind: entry.kind as EntryKind,
          type: entry.type as EntryType,
          note: entry.note,
          version: entry.version,
          value: entry.kind === 'variable' ? (values.get(entry.id) ?? null) : null,
          hint: facts.hint,
          mode: facts.mode,
          warnings: entry.version === 0 ? [] : [...warningsOf(facts, entry.kind as EntryKind, row.stage as Stage), ...(crosses ? (['shared'] as const) : [])],
          twins: entry.version === 0 ? [] : others.map((key) => nameOf.get(key) ?? key),
          changedAt: entry.changedAt.getTime(),
          changedBy: entry.changedBy,
          rotateDays: entry.rotateDays,
          expiresAt,
          age: entry.version === 0 ? 'fresh' : entryAge({ changedAt: entry.changedAt.getTime(), rotateDays: entry.rotateDays, expiresAt }, now),
          stored: row.storeId !== null && entry.kind === 'secret',
          places: entryPlaces(entry, row.targets),
        };
      }),
      targets: row.targets.map((target) => {
        const view = targetView(target, row.entries, now);
        if (rights.secretsView) return view;
        const secret = new Set(row.entries.filter((entry) => entry.kind === 'secret').map((entry) => entry.key));
        return { ...view, waiting: view.waiting.filter((name) => !secret.has(name)), drift: view.drift.filter((name) => !secret.has(name)), picked: view.picked.filter((name) => !secret.has(name)) };
      }),
    })),
    stores: stores.map((store) => ({
      id: store.id,
      kind: store.kind as StoreKind,
      name: store.name,
      place: storePlace(store.kind, store.config),
      config: (store.config ?? {}) as Record<string, unknown>,
      credentialId: store.credentialId,
      checkedAt: store.checkedAt?.getTime() ?? null,
      error: store.checkError,
      environments: rows.filter((row) => row.storeId === store.id).map((row) => row.name),
      values: store._count.versions,
    })),
    tokens: tokens.map((token) => ({
      id: token.id,
      environmentId: token.environmentId,
      name: token.name,
      prefix: token.prefix,
      keys: token.keys,
      networks: token.networks,
      createdBy: token.createdBy,
      createdAt: token.createdAt.getTime(),
      expiresAt: token.expiresAt?.getTime() ?? null,
      revokedAt: token.revokedAt?.getTime() ?? null,
      lastUsedAt: token.lastUsedAt?.getTime() ?? null,
      lastUsedFrom: token.lastUsedFrom,
      uses: token.uses,
      expired: token.expiresAt !== null && token.expiresAt.getTime() <= now,
    })),
    requests: requests.map((request) => ({
      id: request.id,
      environmentId: request.environmentId,
      environment: request.environment.name,
      summary: summaryView(request.summary, rights.secretsView, request.status === 'OPEN'),
      note: request.note,
      status: request.status as RequestStatus,
      requestedBy: request.requestedBy,
      requestedAt: request.requestedAt.getTime(),
      mine: request.requestedById === user.id,
      decidable: request.status === 'OPEN' && canDecide(request, user.id, approvers),
      decidedBy: request.decidedBy,
      decidedAt: request.decidedAt?.getTime() ?? null,
      decisionNote: request.decisionNote,
      error: request.error,
    })),
    deliveries: deliveries.map((delivery) => {
      const changes = (Array.isArray(delivery.changes) ? delivery.changes : []) as unknown as DeliveryView['changes'];
      const previous = ((delivery.detail ?? {}) as { previous?: unknown }).previous;
      return {
        id: delivery.id,
        environment: delivery.environment.name,
        target: delivery.target.name,
        kind: delivery.target.kind as TargetKind,
        status: delivery.status,
        changes: changes.filter((change) => rights.secretsView || change.kind !== 'secret').map(({ name, action, kind }) => ({ name, action, kind })),
        previous: Array.isArray(previous) ? previous.filter((item): item is string => typeof item === 'string') : [],
        error: delivery.error,
        actor: delivery.actor,
        startedAt: delivery.startedAt.getTime(),
        endedAt: delivery.endedAt?.getTime() ?? null,
      };
    }),
  };
}

function summaryView(value: unknown, secrets: boolean, open: boolean): ChangeSummary {
  const summary = (value ?? {}) as Partial<ChangeSummary>;
  const names = Array.isArray(summary.names) ? summary.names : [];
  return {
    op: summary.op ?? 'save',
    names: secrets || !summary.secrets ? names : [],
    value: summary.value ?? null,
    target: summary.target ?? null,
    targetId: summary.targetId ?? null,
    from: summary.from ?? null,
    restarts: summary.restarts === true,
    version: summary.version ?? null,
    secrets: summary.secrets === true,
    variables: summary.variables === true,
    settings: open && Array.isArray(summary.settings) ? summary.settings : [],
    facts: REQUEST_FACTS.filter((fact) => summary.facts?.includes(fact)),
  };
}

export interface VersionView {
  version: number;
  value: string | null;
  createdAt: number;
  createdBy: string | null;
  retiredAt: number | null;
  current: boolean;
  store: string | null;
}

export async function entryVersions(environmentId: string, entryId: string): Promise<VersionView[]> {
  const entry = await prisma.envEntry.findFirst({ where: { id: entryId, environmentId }, select: { version: true, kind: true } });
  if (!entry) return [];
  const rows = await prisma.envVersion.findMany({ where: { entryId }, orderBy: { version: 'desc' }, take: 50, include: { store: { select: { name: true } } } });
  return rows.map((row) => ({
    version: row.version,
    value: entry.kind === 'variable' && row.value ? decryptSecret(row.value) : null,
    createdAt: row.createdAt.getTime(),
    createdBy: row.createdBy,
    retiredAt: row.retiredAt?.getTime() ?? null,
    current: row.version === entry.version,
    store: row.store?.name ?? null,
  }));
}
