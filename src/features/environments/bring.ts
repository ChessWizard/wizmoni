import type { ValueWarning } from '@/core/environments/classify';
import { guessType, valueWarnings } from '@/core/environments/classify';
import { envLine, parseEnv } from '@/core/environments/dotenv';
import type { EntryKind, EntryType } from '@/core/environments/model';
import { kindOf } from '@/core/environments/model';
import type { EnvChange } from '@/services/environments/requests';
import type { EntryView, EnvironmentRights, EnvironmentView } from '@/services/environments/view';

type WriteRights = Pick<EnvironmentRights, 'values' | 'secretValues'>;
type CopyRights = Pick<EnvironmentRights, 'secretValues' | 'protect'>;

/** What an environment has under a name that is about to be brought in. */
export type Standing = 'new' | 'empty' | 'same' | 'other';

interface Row {
  key: string;
  type: EntryType;
  standing: Standing;
  allowed: boolean;
  on: boolean;
}

export interface FileRow extends Row {
  value: string;
  warnings: ValueWarning[];
}

export interface CopyRow extends Row {
  kind: EntryKind;
  value: string | null;
  named: boolean;
}

export interface FileDraft {
  text: string;
  types: Record<string, EntryType>;
  skipped: Record<string, boolean>;
  overwrite: boolean;
}

export interface CopyDraft {
  from: string;
  secrets: boolean;
  skipped: Record<string, boolean>;
  overwrite: boolean;
}

export const mayWrite = (rights: WriteRights, type: EntryType): boolean => (kindOf(type) === 'secret' ? rights.secretValues : rights.values);
export const mayCopySecrets = (rights: CopyRights, source: Pick<EnvironmentView, 'protected'>): boolean => rights.secretValues && (!source.protected || rights.protect);
export const moves = (row: Row, overwrite: boolean): boolean => row.on && (row.standing === 'new' || row.standing === 'empty' || (row.standing === 'other' && overwrite));

function heldBy(environment: Pick<EnvironmentView, 'entries'>): Map<string, EntryView> {
  return new Map(environment.entries.map((entry) => [entry.key, entry]));
}

/** The values of a pasted file against what the environment has; a name that is already there keeps its type until another one is chosen. */
export function fileRows(environment: EnvironmentView, rights: WriteRights, draft: FileDraft): { rows: FileRow[]; invalid: number[] } {
  const held = heldBy(environment);
  const { pairs, invalid } = parseEnv(draft.text);
  const rows = pairs.map(({ key, value }): FileRow => {
    const now = held.get(key);
    const type = draft.types[key] ?? now?.type ?? guessType(key, value);
    const standing = !now ? 'new' : now.version === 0 ? 'empty' : now.kind === 'variable' && now.value === value && now.type === type ? 'same' : 'other';
    const allowed = mayWrite(rights, type) && (!now || mayWrite(rights, now.type));
    return { key, value, type, standing, allowed, on: allowed && !draft.skipped[key], warnings: valueWarnings({ key, type, kind: kindOf(type), value }, environment.stage) };
  });
  return { rows, invalid };
}

/** Lines that cannot be read, without the last one: it may still be being typed. */
export function unreadLines(text: string, invalid: readonly number[]): number[] {
  const last = text.split('\n').length;
  return invalid.filter((line) => line < last);
}

/** The text with what is being pasted into it, or nothing when that holds no values and belongs in the box like any other text. */
export function withPasted(text: string, from: number, to: number, pasted: string): string | null {
  return parseEnv(pasted).pairs.length ? `${text.slice(0, from)}${pasted}${text.slice(to)}` : null;
}

export function fileChange(rows: readonly FileRow[], overwrite: boolean): EnvChange {
  return { op: 'import', input: { overwrite, entries: rows.filter((row) => moves(row, overwrite)).map(({ key, type, value }) => ({ key, type, value })) } };
}

/** What another environment could give: values that are not the same here, and names of secrets that are still missing. */
export function copyRows(source: EnvironmentView, environment: EnvironmentView, rights: WriteRights, draft: CopyDraft): { rows: CopyRow[]; same: number } {
  const held = heldBy(environment);
  const rows = source.entries.flatMap((entry): CopyRow[] => {
    const now = held.get(entry.key);
    const named = entry.version === 0 || (entry.kind === 'secret' && !draft.secrets);
    if (now && named) return [];
    const standing = !now ? 'new' : now.version === 0 ? 'empty' : entry.twins.includes(environment.name) ? 'same' : 'other';
    const allowed = mayWrite(rights, entry.type) && (!now || mayWrite(rights, now.type));
    return standing === 'same' ? [] : [{ key: entry.key, type: entry.type, kind: entry.kind, value: entry.value, named, standing, allowed, on: allowed && !draft.skipped[entry.key] }];
  });
  return { rows, same: source.entries.filter((entry) => entry.version > 0 && entry.twins.includes(environment.name)).length };
}

export function copyChange(rows: readonly CopyRow[], draft: CopyDraft): EnvChange {
  return { op: 'copy', input: { from: draft.from, secrets: draft.secrets, overwrite: draft.overwrite, keys: rows.filter((row) => moves(row, draft.overwrite)).map((row) => row.key) } };
}

/** The names of an environment as a file to share: plain settings with their values, secrets left empty. */
export function exampleText(entries: readonly Pick<EntryView, 'key' | 'kind' | 'value' | 'note' | 'warnings'>[]): string {
  const lines = entries.map((entry) => {
    const value = entry.kind === 'variable' && !entry.warnings.includes('plainSecret') ? (entry.value ?? '') : '';
    return `${entry.note ? `# ${entry.note.replace(/\s+/g, ' ')}\n` : ''}${envLine(entry.key, value, 'dotenv')}`;
  });
  return lines.length ? `${lines.join('\n')}\n` : '';
}
