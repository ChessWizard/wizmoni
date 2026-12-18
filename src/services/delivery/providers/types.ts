import type { CodeRepository, Credential, PipelineRun } from '@prisma/client';
import type { DispatchSpec } from '@/core/delivery/dispatch';
import type { RunRecord } from '@/core/delivery/github';
import type { LogStep, ParsedLog } from '@/core/delivery/logs';
import type { CodeHost, PipelineState } from '@/core/delivery/model';
import type { ProviderJob, ProviderPending } from '@/core/delivery/providers/common';
import type { DeliveryError } from '../errors';

export type ProviderRepository = CodeRepository & { credential: Credential };

import type { ChangeSet } from '@/core/deployflow/changes';

export type Wait = (ms: number) => Promise<void>;

export interface RunListing {
  changed: boolean;
  etag: string | null;
  runs: RunRecord[];
}

export interface ProviderDetail {
  state: PipelineState | null;
  jobs: ProviderJob[];
  pending: ProviderPending[];
  unavailable?: string | null;
}

export interface JobLogResult {
  name: string;
  state: PipelineState;
  url: string | null;
  available: 'ready' | 'pending' | 'gone';
  log: ParsedLog | null;
  truncated: boolean;
}

export interface FailureJob {
  id: number;
  name: string;
  state: PipelineState;
  excerpt: string;
  steps: LogStep[];
}

export interface FailureLogs {
  jobs: FailureJob[];
  unavailable: string[];
}

export interface RepositoryOptions {
  workflows: { name: string; path: string; active: boolean }[];
  branches: string[];
  tags: string[];
  defaultBranch: string | null;
  freeRef?: boolean;
}

export interface StartSpec {
  path: string;
  file: string;
  ref: string;
  spec: DispatchSpec;
  environments: string[] | null;
  kinds?: Record<string, string>;
  context?: Record<string, string>;
}

export interface Started {
  externalId: string | null;
  url: string | null;
}

export interface DeployFact {
  externalRef: string;
  runExternalId: string | null;
  environment: string;
  at: Date;
  sha: string | null;
  ref: string | null;
  author: string | null;
  url: string | null;
  description: string;
}

export interface RollbackTarget {
  row: PipelineRun;
  externalRef: string | null;
}

export type Restarted = { reopened: true } | { reopened: false; externalId: string | null };

export interface DeliveryProvider {
  readonly kind: CodeHost;
  listRuns(repository: ProviderRepository): Promise<RunListing>;
  waitingOn(repository: ProviderRepository, record: RunRecord): Promise<string[]>;
  deployments?(repository: ProviderRepository, environments: readonly string[], since: Date): Promise<DeployFact[]>;
  detail(repository: ProviderRepository, row: PipelineRun, state: PipelineState): Promise<ProviderDetail>;
  jobLog(repository: ProviderRepository, row: PipelineRun, jobId: number): Promise<JobLogResult>;
  failureLogs(repository: ProviderRepository, row: PipelineRun, maxJobs: number): Promise<FailureLogs>;
  options(repository: ProviderRepository): Promise<RepositoryOptions>;
  startSpec(repository: ProviderRepository, workflow: string, ref: string | null): Promise<StartSpec>;
  start(repository: ProviderRepository, spec: StartSpec, ref: string, inputs: Record<string, string>, options: { wait: Wait; now: () => number }): Promise<Started>;
  fetchRun(repository: ProviderRepository, externalId: string): Promise<RunRecord | null>;
  review(repository: ProviderRepository, row: PipelineRun, ids: readonly number[], decision: 'approved' | 'rejected', comment: string, by: string): Promise<string[]>;
  rerun(repository: ProviderRepository, row: PipelineRun, failedOnly: boolean): Promise<Restarted>;
  cancel(repository: ProviderRepository, row: PipelineRun): Promise<void>;
  rollback(repository: ProviderRepository, target: RollbackTarget): Promise<Restarted>;
  configFile?(repository: ProviderRepository, path: string, ref: string | null): Promise<{ path: string; text: string } | null>;
  compare?(repository: ProviderRepository, from: string, to: string): Promise<{ filename: string; status: string }[] | null>;
  changes?(repository: ProviderRepository, from: string, to: string): Promise<ChangeSet | null>;
  failure(error: unknown, detailed?: boolean): DeliveryError;
}
