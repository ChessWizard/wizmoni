import { Prisma } from '@prisma/client';
import type { EnvTarget, SecretStore } from '@prisma/client';
import type { EntryInput, EnvironmentInput, ImportInput, StoreInput, TargetInput } from '@/core/environments/model';
import { MAX_ENTRIES, STAGES, TARGET_SCHEMAS, gcpStoreSchema, kindOf, slugOf, targetNeeds, vaultStoreSchema } from '@/core/environments/model';
import { hostOf } from '@/core/hosts/target';
import { describesRemote } from '@/core/remote/model';
import { encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { GCP_CREDENTIAL_KINDS } from '@/services/gcp/auth';
import { storesHoldingKeys } from '@/services/onprem/keys';
import type { ResourceRecord } from '@/services/resources/repo';
import { EnvError } from './errors';
import { forgetVaultToken, storeClient } from './stores';
import type { EnvironmentWithStore } from './values';
import { currentValues, dropHistory, moveToStore, removeEntries, writeValues } from './values';

function taken(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function environmentOf(projectId: string, id: string): Promise<EnvironmentWithStore> {
  const row = await prisma.appEnvironment.findFirst({ where: { id, projectId }, include: { store: true } });
  if (!row) throw new EnvError('env.error.missing');
  return row;
}

async function storeOf(projectId: string, id: string | null): Promise<SecretStore | null> {
  if (!id) return null;
  const store = await prisma.secretStore.findFirst({ where: { id, projectId } });
  if (!store) throw new EnvError('env.store.error.missing');
  return store;
}

async function claimName(projectId: string, name: string, except: string | null): Promise<void> {
  const others = await prisma.appEnvironment.findMany({ where: { projectId, ...(except ? { id: { not: except } } : {}) }, select: { name: true } });
  if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) throw new EnvError('env.error.nameTaken');
}

async function freeKey(projectId: string, name: string): Promise<string> {
  const base = slugOf(name) || 'environment';
  const used = new Set((await prisma.appEnvironment.findMany({ where: { projectId }, select: { key: true } })).map((row) => row.key));
  if (!used.has(base)) return base;
  for (let index = 2; ; index += 1) if (!used.has(`${base}-${index}`)) return `${base}-${index}`;
}

export async function createEnvironment(projectId: string, input: EnvironmentInput): Promise<EnvironmentWithStore> {
  const store = await storeOf(projectId, input.storeId);
  await claimName(projectId, input.name, null);
  const key = await freeKey(projectId, input.name);
  try {
    return await prisma.appEnvironment.create({
      data: { projectId, key, name: input.name, stage: input.stage, description: input.description, protected: input.protected, revealable: input.revealable, storeId: store?.id ?? null, rank: STAGES.indexOf(input.stage) },
      include: { store: true },
    });
  } catch (error) {
    if (taken(error)) throw new EnvError('env.error.nameTaken');
    throw error;
  }
}

export async function updateEnvironment(environment: EnvironmentWithStore, input: EnvironmentInput, actor: string | null): Promise<{ moved: number | null }> {
  const store = await storeOf(environment.projectId, input.storeId);
  await claimName(environment.projectId, input.name, environment.id);
  const moved = (store?.id ?? null) === environment.storeId ? null : await moveToStore(environment, store, actor);
  await prisma.appEnvironment.update({ where: { id: environment.id }, data: { name: input.name, stage: input.stage, description: input.description, protected: input.protected, revealable: input.revealable, rank: STAGES.indexOf(input.stage) } });
  return { moved };
}

export async function deleteEnvironment(environment: EnvironmentWithStore): Promise<number> {
  const entries = await prisma.envEntry.findMany({ where: { environmentId: environment.id } });
  await removeEntries(environment, entries);
  await prisma.appEnvironment.delete({ where: { id: environment.id } });
  return entries.length;
}

function detailsOf(input: EntryInput) {
  return { note: input.note, rotateDays: input.rotateDays, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null };
}

export interface SavedEntry {
  id: string;
  key: string;
  kind: string;
  version: number;
  created: boolean;
  changed: boolean;
}

export async function saveEntry(environment: EnvironmentWithStore, id: string | null, input: EntryInput, actor: string | null): Promise<SavedEntry> {
  const kind = kindOf(input.type);
  if (!id) return addEntry(environment, input, kind, actor);
  const current = await prisma.envEntry.findFirst({ where: { id, environmentId: environment.id } });
  if (!current) throw new EnvError('env.error.entryMissing');
  const turned = current.kind !== kind && current.version > 0;
  if (turned && kind === 'variable' && input.value === null) throw new EnvError('env.error.kindValue');
  const value = input.value ?? (turned ? ((await currentValues(environment, [current]))[0]?.value ?? null) : null);
  const entry = await prisma.envEntry.update({ where: { id: current.id }, data: { type: input.type, kind, ...detailsOf(input) } });
  try {
    const [written] = value === null ? [] : await writeValues(environment, [{ entry: turned ? { ...entry, print: '' } : entry, value }], actor);
    if (written && turned) await dropHistory(written);
    return { id: entry.id, key: entry.key, kind, version: written?.version ?? entry.version, created: false, changed: Boolean(written) };
  } catch (error) {
    await prisma.envEntry.update({ where: { id: current.id }, data: { type: current.type, kind: current.kind, note: current.note, rotateDays: current.rotateDays, expiresAt: current.expiresAt } }).catch(() => undefined);
    throw error;
  }
}

async function addEntry(environment: EnvironmentWithStore, input: EntryInput, kind: string, actor: string | null): Promise<SavedEntry> {
  if (input.value === null) throw new EnvError('env.error.value');
  if ((await prisma.envEntry.count({ where: { environmentId: environment.id } })) >= MAX_ENTRIES) throw new EnvError('env.error.tooMany');
  let id: string | null = null;
  try {
    const entry = await prisma.envEntry.create({ data: { projectId: environment.projectId, environmentId: environment.id, key: input.key, kind, type: input.type, ...detailsOf(input) } });
    id = entry.id;
    const [written] = await writeValues(environment, [{ entry, value: input.value }], actor);
    return { id: entry.id, key: entry.key, kind, version: written?.version ?? 0, created: true, changed: true };
  } catch (error) {
    if (id) await prisma.envEntry.delete({ where: { id } }).catch(() => undefined);
    if (taken(error)) throw new EnvError('env.error.keyTaken');
    throw error;
  }
}

export async function importEntries(environment: EnvironmentWithStore, input: ImportInput, actor: string | null): Promise<{ created: string[]; changed: string[]; kept: string[] }> {
  const wanted = new Map(input.entries.map((entry) => [entry.key, entry]));
  const existing = new Map((await prisma.envEntry.findMany({ where: { environmentId: environment.id } })).map((entry) => [entry.key, entry]));
  const fresh = [...wanted.values()].filter((entry) => !existing.has(entry.key));
  if (existing.size + fresh.length > MAX_ENTRIES) throw new EnvError('env.error.tooMany');
  const kept = input.overwrite ? [] : [...wanted.keys()].filter((key) => existing.has(key));
  const created = await prisma.$transaction(fresh.map((entry) => prisma.envEntry.create({ data: { projectId: environment.projectId, environmentId: environment.id, key: entry.key, type: entry.type, kind: kindOf(entry.type) } })));
  const updates = input.overwrite ? [...wanted.values()].flatMap((entry) => (existing.has(entry.key) ? [{ entry: existing.get(entry.key)!, value: entry.value }] : [])) : [];
  try {
    const written = await writeValues(environment, [...created.map((entry) => ({ entry, value: wanted.get(entry.key)!.value })), ...updates], actor);
    const names = new Set(written.map((entry) => entry.key));
    return { created: fresh.map((entry) => entry.key), changed: updates.map(({ entry }) => entry.key).filter((key) => names.has(key)), kept };
  } catch (error) {
    await prisma.envEntry.deleteMany({ where: { id: { in: created.map((entry) => entry.id) }, version: 0 } }).catch(() => undefined);
    throw error;
  }
}

async function targetData(projectId: string, input: TargetInput, current: EnvTarget | null) {
  const parsed = TARGET_SCHEMAS[input.kind].safeParse(input.config);
  if (!parsed.success) throw new EnvError(parsed.error.issues[0]?.message ?? 'form.error.invalid');
  const needs = targetNeeds(input.kind);
  if (needs === 'repository') {
    const repository = await prisma.codeRepository.findFirst({ where: { id: input.repositoryId ?? '', projectId, provider: input.kind } });
    if (!repository) throw new EnvError('env.error.repository');
  }
  if (needs === 'resource') {
    const resource = await prisma.resource.findFirst({ where: { id: input.resourceId ?? '', projectId } });
    const host = resource ? hostOf((resource as unknown as ResourceRecord).kind, resource.config).type : 'none';
    const fits = input.kind === 'customer_server' ? resource?.kind === 'machine' : input.kind === 'cloud_run' ? host.startsWith('cloud_run') : host === input.kind && !describesRemote(resource?.config);
    if (!resource || !fits) throw new EnvError('env.error.resource');
  }
  if (needs === 'server' && !input.secret && !current?.secret) throw new EnvError('env.error.sshKey');
  return {
    name: input.name,
    kind: input.kind,
    config: parsed.data as object,
    secret: needs === 'server' ? (input.secret ? encryptSecret(input.secret.trim()) : (current?.secret ?? null)) : null,
    secrets: input.secrets,
    takesAll: input.picked === null,
    picked: input.picked ?? [],
    prune: input.prune,
    repositoryId: needs === 'repository' ? input.repositoryId : null,
    resourceId: needs === 'resource' ? input.resourceId : null,
  };
}

function samePlace(a: EnvTarget, b: { kind: string; config: object; repositoryId: string | null; resourceId: string | null }): boolean {
  const place = (config: unknown) => {
    const { scope, environment, secretName, configName, host, path } = (config ?? {}) as Record<string, unknown>;
    return JSON.stringify([scope, environment, secretName, configName, host, path]);
  };
  return a.kind === b.kind && a.repositoryId === b.repositoryId && a.resourceId === b.resourceId && place(a.config) === place(b.config);
}

export async function saveTarget(environment: EnvironmentWithStore, id: string | null, input: TargetInput): Promise<EnvTarget> {
  const current = id ? await prisma.envTarget.findFirst({ where: { id, environmentId: environment.id } }) : null;
  if (id && !current) throw new EnvError('env.error.targetMissing');
  const data = await targetData(environment.projectId, input, current);
  if (!current) return prisma.envTarget.create({ data: { projectId: environment.projectId, environmentId: environment.id, ...data } });
  if (samePlace(current, data)) return prisma.envTarget.update({ where: { id: current.id }, data });
  return prisma.$transaction(async (tx) => {
    await tx.envBinding.deleteMany({ where: { targetId: current.id } });
    return tx.envTarget.update({ where: { id: current.id }, data: { ...data, status: 'new', error: null, drift: Prisma.DbNull, deliveredAt: null, checkedAt: null } });
  });
}

export async function saveStore(projectId: string, id: string | null, input: StoreInput): Promise<SecretStore> {
  const current = id ? await prisma.secretStore.findFirst({ where: { id, projectId } }) : null;
  if (id && !current) throw new EnvError('env.store.error.missing');
  const parsed = input.kind === 'gcp' ? gcpStoreSchema.safeParse(input.config) : vaultStoreSchema.safeParse(input.config);
  if (!parsed.success) throw new EnvError(parsed.error.issues[0]?.message ?? 'form.error.invalid');
  if (input.kind === 'gcp') {
    const credential = await prisma.credential.findFirst({ where: { id: input.credentialId ?? '', projectId, kind: { in: [...GCP_CREDENTIAL_KINDS] } }, select: { id: true } });
    if (!credential) throw new EnvError('env.store.error.credential');
  } else if (!input.secret && !current?.secret) throw new EnvError('env.store.error.secret');
  if (current && current.kind !== input.kind) throw new EnvError('env.store.error.kind');
  const inUse = current ? await prisma.envVersion.count({ where: { storeId: current.id, retiredAt: null } }) : 0;
  if (current && inUse && placeOf(current.config) !== placeOf(parsed.data)) throw new EnvError('env.store.error.inUse');
  const data = {
    name: input.name,
    kind: input.kind,
    config: parsed.data as object,
    credentialId: input.kind === 'gcp' ? input.credentialId : null,
    secret: input.kind === 'vault' ? (input.secret ? encryptSecret(input.secret.trim()) : (current?.secret ?? null)) : null,
  };
  const draft = { id: current?.id ?? 'new', ...data } as SecretStore;
  forgetVaultToken(draft.id);
  await storeClient(draft).check();
  forgetVaultToken(draft.id);
  try {
    return current
      ? await prisma.secretStore.update({ where: { id: current.id }, data: { ...data, checkedAt: new Date(), checkError: null } })
      : await prisma.secretStore.create({ data: { projectId, ...data, checkedAt: new Date() } });
  } catch (error) {
    if (taken(error)) throw new EnvError('env.store.error.nameTaken');
    throw error;
  }
}

function placeOf(config: unknown): string {
  const { project, prefix, address, mount, path, namespace } = (config ?? {}) as Record<string, unknown>;
  return JSON.stringify([project, prefix, address, mount, path, namespace]);
}

export async function deleteStore(projectId: string, id: string): Promise<SecretStore> {
  const store = await prisma.secretStore.findFirst({ where: { id, projectId }, include: { _count: { select: { environments: true } } } });
  if (!store) throw new EnvError('env.store.error.missing');
  if (store._count.environments) throw new EnvError('env.store.error.used');
  const products = await storesHoldingKeys({ storeId: id });
  if (products.length) throw new EnvError('env.store.error.keys', products.join(', '));
  await prisma.$transaction([
    prisma.envVersion.updateMany({ where: { storeId: id }, data: { storeId: null, reference: null, retiredAt: new Date() } }),
    prisma.secretStore.delete({ where: { id } }),
  ]);
  return store;
}
