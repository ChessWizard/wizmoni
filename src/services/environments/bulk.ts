import type { EnvEntry } from '@prisma/client';
import type { CopyInput, EntryType } from '@/core/environments/model';
import { MAX_ENTRIES, kindOf } from '@/core/environments/model';
import { prisma } from '@/services/db/client';
import { EnvError } from './errors';
import type { EnvironmentWithStore } from './values';
import { currentValues, dropHistory, refreshFacts, writeValues } from './values';

export interface PutValue {
  key: string;
  type: EntryType;
  value: string | null;
  note?: string;
  rotateDays?: number | null;
  expiresAt?: Date | null;
}

export interface PutOutcome {
  created: string[];
  changed: string[];
  kept: string[];
}

/** Puts many values into an environment at once. A value that is already there is replaced only when asked, and then it takes the type that came with the new one; a name still without a value is filled. */
export async function putEntries(environment: EnvironmentWithStore, wanted: readonly PutValue[], overwrite: boolean, actor: string | null): Promise<PutOutcome> {
  const items = [...new Map(wanted.map((item) => [item.key, item])).values()];
  const existing = new Map((await prisma.envEntry.findMany({ where: { environmentId: environment.id } })).map((entry) => [entry.key, entry]));
  const fresh = items.filter((item) => !existing.has(item.key));
  if (fresh.length && existing.size + fresh.length > MAX_ENTRIES) throw new EnvError('env.error.tooMany');
  const replaced = items.flatMap((item) => {
    const entry = existing.get(item.key);
    return entry && item.value !== null && (overwrite || entry.version === 0) ? [{ entry, type: item.type, value: item.value }] : [];
  });
  const retyped = replaced.filter(({ entry, type }) => entry.type !== type);
  const rows = await prisma.$transaction([
    ...fresh.map((item) => prisma.envEntry.create({ data: { projectId: environment.projectId, environmentId: environment.id, key: item.key, type: item.type, kind: kindOf(item.type), note: item.note ?? '', rotateDays: item.rotateDays ?? null, expiresAt: item.expiresAt ?? null } })),
    ...retyped.map(({ entry, type }) => prisma.envEntry.update({ where: { id: entry.id }, data: { type, kind: kindOf(type) } })),
  ]);
  const created = rows.slice(0, fresh.length);
  const now = new Map(rows.slice(fresh.length).map((entry) => [entry.id, entry]));
  const turned = new Set(retyped.filter(({ entry, type }) => entry.kind !== kindOf(type)).map(({ entry }) => entry.id));
  const values = new Map(fresh.map((item) => [item.key, item.value]));
  const writes = [
    ...created.flatMap((entry) => {
      const value = values.get(entry.key) ?? null;
      return value === null ? [] : [{ entry, value }];
    }),
    ...replaced.map(({ entry, value }) => ({ entry: { ...(now.get(entry.id) ?? entry), ...(turned.has(entry.id) ? { print: '' } : {}) }, value })),
  ];
  let written: EnvEntry[];
  try {
    written = await writeValues(environment, writes, actor);
  } catch (error) {
    await prisma.envEntry.deleteMany({ where: { id: { in: created.map((entry) => entry.id) }, version: 0 } }).catch(() => undefined);
    await prisma.$transaction(retyped.map(({ entry }) => prisma.envEntry.update({ where: { id: entry.id }, data: { type: entry.type, kind: entry.kind } }))).catch(() => undefined);
    throw error;
  }
  const done = new Set(written.map((entry) => entry.id));
  for (const entry of written) if (turned.has(entry.id)) await dropHistory(entry);
  for (const { entry, value } of retyped) if (!done.has(entry.id)) await refreshFacts(now.get(entry.id) ?? entry, value);
  const touched = new Set(replaced.map(({ entry }) => entry.key));
  return {
    created: fresh.map((item) => item.key),
    changed: replaced.filter(({ entry, type }) => done.has(entry.id) || entry.type !== type).map(({ entry }) => entry.key),
    kept: items.filter((item) => existing.has(item.key) && !touched.has(item.key)).map((item) => item.key),
  };
}

export interface CopySource {
  environment: EnvironmentWithStore;
  entries: EnvEntry[];
}

export async function copySource(environment: Pick<EnvironmentWithStore, 'id' | 'projectId'>, input: Pick<CopyInput, 'from' | 'keys'>): Promise<CopySource> {
  const source = input.from === environment.id ? null : await prisma.appEnvironment.findFirst({ where: { id: input.from, projectId: environment.projectId }, include: { store: true } });
  if (!source) throw new EnvError('env.error.missing');
  const entries = await prisma.envEntry.findMany({ where: { environmentId: source.id, key: { in: input.keys } }, orderBy: { key: 'asc' } });
  if (!entries.length) throw new EnvError('env.error.importEmpty');
  return { environment: source, entries };
}

/** Copies values of another environment. Secrets come as names that wait for a value of their own, unless their values are asked for too. */
export async function copyEntries(environment: EnvironmentWithStore, input: CopyInput, actor: string | null): Promise<PutOutcome> {
  const source = await copySource(environment, input);
  const held = await currentValues(source.environment, source.entries.filter((entry) => entry.kind === 'variable' || input.secrets));
  const values = new Map(held.map((item) => [item.entry.id, item.value]));
  const items = source.entries.map((entry) => ({ key: entry.key, type: entry.type as EntryType, value: values.get(entry.id) ?? null, note: entry.note, rotateDays: entry.rotateDays, expiresAt: values.has(entry.id) ? entry.expiresAt : null }));
  return putEntries(environment, items, input.overwrite, actor);
}
