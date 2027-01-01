import { describeError } from '@/core/format/errors';
import type { BlockNote, FileChange, Reload } from '@/core/proxies/blocking/model';
import { failureState } from '@/services/cloudsec/parts';
import { HttpError } from '@/services/net/http';

export class PlaceError extends Error {
  constructor(
    readonly problem: BlockNote,
    readonly final = false,
  ) {
    super(problem.key);
    this.name = 'PlaceError';
  }
}

export function problemOf(error: unknown): BlockNote {
  if (error instanceof PlaceError) return error.problem;
  if (error instanceof HttpError ? error.status === 403 : failureState(error) === 'denied') return { key: 'security.place.problem.forbidden', params: { said: describeError(error) } };
  return { key: 'security.place.problem.said', params: { said: describeError(error) } };
}

export interface PlannedChange {
  where: string;
  path: string;
  added: string[];
  fresh: boolean;
  gone: boolean;
}

/** What putting a list of addresses in a place comes to, before anything is touched. */
export interface PlaceLook {
  where: string[];
  problem: BlockNote | null;
  notes: BlockNote[];
  changes: PlannedChange[];
  test: string | null;
  reload: string | null;
}

export interface Applied {
  settled: boolean;
  changed: boolean;
  notes: BlockNote[];
}

export interface PlaceWork {
  wanted: readonly string[];
  gone: readonly string[];
  force: boolean;
  now: number;
}

export interface PlaceDriver {
  target: string;
  most: number;
  look: (wanted: readonly string[]) => Promise<PlaceLook>;
  apply: (work: PlaceWork) => Promise<Applied>;
  clear: (gone: readonly string[], now: number) => Promise<void>;
}

export function plannedChange(where: string, change: FileChange): PlannedChange {
  return { where, path: change.path, added: change.added, fresh: change.before === null, gone: change.after === null };
}

export function reloadText(reload: Reload): string | null {
  if ('command' in reload) return reload.command.join(' ');
  return 'signal' in reload ? `SIG${reload.signal}` : null;
}

export function uniqueNotes(notes: readonly BlockNote[]): BlockNote[] {
  const seen = new Map(notes.map((note) => [`${note.key} ${JSON.stringify(note.params ?? {})}`, note]));
  return [...seen.values()];
}
