import type { AppEnvironment, EnvEntry, EnvVersion, Prisma, SecretStore } from '@prisma/client';
import { valueFacts } from '@/core/environments/classify';
import type { EntryType } from '@/core/environments/model';
import { byteLength } from '@/core/environments/model';
import { jwtClaims } from '@/core/security/inventory';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { factsOf, parseCertificates } from '@/services/certs/x509';
import { prisma } from '@/services/db/client';
import { EnvError } from './errors';
import { printOf } from './prints';
import { storeClient } from './stores';

export type EnvironmentWithStore = AppEnvironment & { store: SecretStore | null };

export interface HeldValue {
  entry: EnvEntry;
  value: string;
  reference: string | null;
}

type Placed = { value: string | null; storeId: string | null; reference: string | null };

function knownExpiry(type: string, value: string): Date | null {
  if (type === 'certificate' && value.includes('-----BEGIN CERTIFICATE-----')) {
    const ends = parseCertificates(value).map((certificate) => Date.parse(factsOf(certificate).validTo)).filter(Number.isFinite);
    return ends.length ? new Date(Math.min(...ends)) : null;
  }
  if (type !== 'token' && type !== 'ci') return null;
  const exp = jwtClaims(value)?.exp;
  return exp ? new Date(exp * 1000) : null;
}

async function addVersion(tx: Prisma.TransactionClient, entry: EnvEntry, value: string, placed: Placed, actor: string | null, now: Date): Promise<EnvEntry> {
  const print = printOf(value);
  const size = byteLength(value);
  const version = entry.version + 1;
  await tx.envVersion.create({ data: { entryId: entry.id, version, value: placed.value, storeId: placed.storeId, reference: placed.reference, print, size, createdBy: actor, createdAt: now } });
  const expiresAt = knownExpiry(entry.type, value);
  return tx.envEntry.update({ where: { id: entry.id }, data: { version, print, size, changedAt: now, changedBy: actor, facts: { ...valueFacts(entry.key, entry.type as EntryType, value) }, ...(expiresAt ? { expiresAt } : {}) } });
}

/** Reads again what a value says about itself for its type, such as the host of a connection or the end of a certificate. */
export async function refreshFacts(entry: EnvEntry, value: string): Promise<void> {
  const expiresAt = knownExpiry(entry.type, value);
  await prisma.envEntry.update({ where: { id: entry.id }, data: { facts: { ...valueFacts(entry.key, entry.type as EntryType, value) }, ...(expiresAt ? { expiresAt } : {}) } });
}

export async function dropHistory(entry: Pick<EnvEntry, 'id' | 'version'>): Promise<void> {
  await prisma.envVersion.updateMany({ where: { entryId: entry.id, version: { lt: entry.version }, retiredAt: null }, data: { value: null, reference: null, retiredAt: new Date() } });
}

export async function writeValues(environment: EnvironmentWithStore, writes: readonly { entry: EnvEntry; value: string }[], actor: string | null, now = new Date()): Promise<EnvEntry[]> {
  const changed = writes.filter(({ entry, value }) => entry.version === 0 || entry.print !== printOf(value));
  if (!changed.length) return [];
  const outside = environment.store ? changed.filter(({ entry }) => entry.kind === 'secret') : [];
  const references = outside.length && environment.store ? await storeClient(environment.store).write(environment.key, outside.map(({ entry, value }) => ({ key: entry.key, value }))) : new Map<string, string>();
  return prisma.$transaction(async (tx) => {
    const out: EnvEntry[] = [];
    for (const { entry, value } of changed) {
      const reference = references.get(entry.key) ?? null;
      const placed: Placed = reference && environment.store ? { value: null, storeId: environment.store.id, reference } : { value: encryptSecret(value), storeId: null, reference: null };
      out.push(await addVersion(tx, entry, value, placed, actor, now));
    }
    return out;
  });
}

function open(version: Pick<EnvVersion, 'value'> | undefined): string {
  const value = decryptSecret(version?.value);
  if (value === null) throw new EnvError('env.error.unreadable');
  return value;
}

export async function currentValues(environment: EnvironmentWithStore, entries: readonly EnvEntry[]): Promise<HeldValue[]> {
  const set = entries.filter((entry) => entry.version > 0);
  if (!set.length) return [];
  const versions = await prisma.envVersion.findMany({ where: { OR: set.map((entry) => ({ entryId: entry.id, version: entry.version })) }, include: { store: true } });
  const byEntry = new Map(versions.map((version) => [version.entryId, version]));
  const byStore = new Map<string, { store: SecretStore; entries: EnvEntry[] }>();
  for (const entry of set) {
    const store = byEntry.get(entry.id)?.store;
    if (!store) continue;
    const group = byStore.get(store.id) ?? { store, entries: [] };
    group.entries.push(entry);
    byStore.set(store.id, group);
  }
  const held = new Map<string, HeldValue>();
  for (const { store, entries: grouped } of byStore.values()) {
    const found = await storeClient(store).read(environment.key, grouped.map((entry) => entry.key));
    for (const entry of grouped) {
      const item = found.get(entry.key);
      if (!item) throw new EnvError('env.store.error.missingValue', entry.key);
      const fresh = printOf(item.value) === entry.print ? entry : await prisma.$transaction((tx) => addVersion(tx, entry, item.value, { value: null, storeId: store.id, reference: item.reference }, store.name, new Date()));
      held.set(entry.id, { entry: fresh, value: item.value, reference: item.reference });
    }
  }
  return set.map((entry) => held.get(entry.id) ?? { entry, value: open(byEntry.get(entry.id)), reference: null });
}

export async function valueAt(environment: EnvironmentWithStore, entry: EnvEntry, version: number): Promise<string> {
  if (version === entry.version) return (await currentValues(environment, [entry]))[0]?.value ?? '';
  const row = await prisma.envVersion.findUnique({ where: { entryId_version: { entryId: entry.id, version } }, include: { store: true } });
  if (!row || row.retiredAt) throw new EnvError('env.error.retired');
  if (!row.store || !row.reference) return open(row);
  const value = await storeClient(row.store).readAt(row.reference, entry.key);
  if (value === null) throw new EnvError('env.error.retired');
  return value;
}

export async function retireVersion(entry: EnvEntry, version: number): Promise<{ erased: boolean }> {
  if (version === entry.version) throw new EnvError('env.error.retireCurrent');
  const row = await prisma.envVersion.findUnique({ where: { entryId_version: { entryId: entry.id, version } }, include: { store: true } });
  if (!row || row.retiredAt) throw new EnvError('env.error.retired');
  const erased = row.store && row.reference ? await storeClient(row.store).retire(row.reference) : true;
  await prisma.envVersion.update({ where: { id: row.id }, data: { value: null, reference: erased ? null : row.reference, retiredAt: new Date() } });
  return { erased };
}

export async function removeEntries(environment: EnvironmentWithStore, entries: readonly EnvEntry[]): Promise<void> {
  const versions = await prisma.envVersion.findMany({ where: { entryId: { in: entries.map((entry) => entry.id) }, storeId: { not: null } }, include: { store: true, entry: { select: { key: true } } } });
  const stores = new Map<string, { store: SecretStore; keys: Set<string> }>();
  for (const version of versions) {
    if (!version.store) continue;
    const group = stores.get(version.store.id) ?? { store: version.store, keys: new Set<string>() };
    group.keys.add(version.entry.key);
    stores.set(version.store.id, group);
  }
  for (const { store, keys } of stores.values()) await storeClient(store).remove(environment.key, [...keys]);
  await prisma.envEntry.deleteMany({ where: { id: { in: entries.map((entry) => entry.id) } } });
}

export async function moveToStore(environment: EnvironmentWithStore, store: SecretStore | null, actor: string | null): Promise<number> {
  const entries = await prisma.envEntry.findMany({ where: { environmentId: environment.id, kind: 'secret', version: { gt: 0 } } });
  const held = await currentValues(environment, entries);
  const now = new Date();
  const references = store && held.length ? await storeClient(store).write(environment.key, held.map((item) => ({ key: item.entry.key, value: item.value }))) : new Map<string, string>();
  await prisma.$transaction(async (tx) => {
    for (const item of held) {
      const reference = references.get(item.entry.key) ?? null;
      await addVersion(tx, item.entry, item.value, store && reference ? { value: null, storeId: store.id, reference } : { value: encryptSecret(item.value), storeId: null, reference: null }, actor, now);
      await tx.envEntry.update({ where: { id: item.entry.id }, data: { changedAt: item.entry.changedAt, changedBy: item.entry.changedBy } });
    }
    await tx.appEnvironment.update({ where: { id: environment.id }, data: { storeId: store?.id ?? null } });
  });
  return held.length;
}
