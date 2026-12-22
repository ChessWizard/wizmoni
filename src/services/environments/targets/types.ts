import type { AppEnvironment, CodeRepository, Credential, EnvTarget, Project, Resource, SecretStore } from '@prisma/client';
import type { EntryKind, EntryType } from '@/core/environments/model';
import type { RemoteFact } from '@/core/environments/plan';

export type TargetRow = EnvTarget & {
  environment: AppEnvironment & { store: SecretStore | null; project: Pick<Project, 'slug'> };
  repository: (CodeRepository & { credential: Credential }) | null;
  resource: Resource | null;
};

export interface OutValue {
  name: string;
  kind: EntryKind;
  type: EntryType;
  value: string;
  reference: string | null;
}

export interface RemoteValue extends RemoteFact {
  value: string | null;
}

export interface RemoteState {
  values: RemoteValue[];
  exists: boolean;
  warnings: string[];
  shadowed?: string[];
}

export interface ApplyInput {
  set: OutValue[];
  remove: { name: string; kind: EntryKind }[];
  dryRun: boolean;
}

export interface ApplyResult {
  detail: Record<string, unknown>;
  warnings: string[];
  references?: Map<string, string>;
}

export interface TargetAdapter {
  read(row: TargetRow): Promise<RemoteState>;
  apply(row: TargetRow, input: ApplyInput): Promise<ApplyResult>;
}
