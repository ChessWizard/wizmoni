import type { CloudScope } from '@/core/cloudsec/model';

export interface RepairContext {
  projectId: string;
  credentialId: string | null;
  scope: CloudScope;
}

/** What was there before, as much of it as putting it back needs. */
export type Kept = Record<string, unknown>;

export interface Mender {
  apply: (context: RepairContext, args: Record<string, string>, sources: readonly string[]) => Promise<Kept>;
  undo?: (context: RepairContext, args: Record<string, string>, kept: Kept) => Promise<void>;
}

/** A repair wizmoni does not make, with the reason as a message. */
export class RepairRefusal extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
    this.name = 'RepairRefusal';
  }
}

export const gone = (name: string): RepairRefusal => new RepairRefusal('cloudsec.error.gone', { name });
export const own = (name: string): RepairRefusal => new RepairRefusal('cloudsec.error.own', { name });
