import type { RevisionConfig } from './template';

export interface RevisionRow {
  name: string;
  created: string | null;
  sharePct: number | null;
  tags: string[];
  ready: boolean | null;
  image: string;
  current: boolean;
  detail: string;
  config: RevisionConfig | null;
  deletable: boolean;
}

export const REVISION_PLATFORMS = ['cloud_run', 'kubernetes', 'aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service'] as const;
export type RevisionPlatform = (typeof REVISION_PLATFORMS)[number];
export type RevisionKind = 'service' | 'workerPool' | 'deployment' | 'statefulset' | 'function' | 'slots';

/** What can be seen and changed about the revisions of one resource, read from the state it is in. */
export interface RevisionAbilities {
  /** What the share of a revision is a share of; null where the platform tells none. */
  shares: 'traffic' | 'instances' | null;
  split: boolean;
  deploy: boolean;
  restart: boolean;
  pause: boolean;
  undo: boolean;
}

export const NO_REVISION_ABILITIES: RevisionAbilities = { shares: null, split: false, deploy: false, restart: false, pause: false, undo: false };

export const DEPLOY_FIELDS = ['source', 'image', 'cpu', 'memory', 'concurrency', 'timeout', 'min', 'max', 'suffix', 'tag', 'env', 'traffic', 'restart'] as const;
export type DeployField = (typeof DEPLOY_FIELDS)[number];

const POOL_FIELDS: readonly DeployField[] = ['source', 'image', 'cpu', 'memory', 'suffix', 'env', 'traffic', 'restart'];

const PLAN_FIELDS: Record<RevisionPlatform, readonly DeployField[]> = {
  cloud_run: DEPLOY_FIELDS,
  kubernetes: [],
  aws_ecs: ['source', 'image', 'cpu', 'memory', 'env', 'restart'],
  aws_lambda: ['image', 'env', 'traffic'],
  azure_container_app: ['source', 'image', 'cpu', 'memory', 'min', 'max', 'suffix', 'env', 'traffic', 'restart'],
  azure_app_service: ['image'],
};

export interface RevisionsView {
  platform: RevisionPlatform;
  kind: RevisionKind;
  rows: RevisionRow[];
  latestReady: string | null;
  paused: boolean;
  error: string | null;
  resourceName: string;
  abilities: RevisionAbilities;
  /** Why something is missing here, as a message key. */
  note: string | null;
}

/** What a plan for a new revision can say here. Where requests cannot be shared out, a new revision takes all of them. */
export function deployFields(view: Pick<RevisionsView, 'platform' | 'kind' | 'abilities'>): ReadonlySet<DeployField> {
  const fields = view.kind === 'workerPool' ? POOL_FIELDS : PLAN_FIELDS[view.platform];
  return new Set(view.abilities.split ? fields : fields.filter((field) => field !== 'traffic'));
}
