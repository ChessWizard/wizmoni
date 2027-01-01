import { cp, mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { TargetKind, TargetSecret } from '@/core/backups/types';
import { localTargetSchema, sftpTargetSchema } from '@/core/backups/types';
import { resolveTargetPath } from '@/services/paths';
import { sha256File } from './crypto';
import type { BackupManifest } from './package';
import { MANIFEST, setFiles } from './package';
import { listLong, mkdirAll, parseListing, putTree, removeTree, renamePath, sftpBatch } from './sftp';
import type { ObjectStore } from './stores';
import { storeOf } from './stores';

/**
 * Where a backup set lands, and how to check and remove it later. A set is written under a
 * `.partial` name and only takes its final name, or for a bucket its manifest, once every file
 * is there, so a half-written backup never looks complete.
 */
export interface TargetRecord {
  id: string;
  kind: TargetKind;
  name: string;
  config: unknown;
  credentialId: string | null;
  secret: TargetSecret;
}

export interface Destination {
  targetId: string;
  kind: TargetKind;
  name: string;
  location: string;
  files: string[];
  verified: boolean;
  verifyNote: string | null;
}

function joinRemote(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .join('/')
    .replace(/\/{2,}/g, '/');
}

async function verifyLocal(root: string, manifest: BackupManifest, deep: boolean): Promise<string | null> {
  for (const file of manifest.files) {
    const full = join(root, file.path);
    const info = await stat(full).catch(() => null);
    if (!info) return `${file.path} is missing`;
    if (info.size !== file.bytes) return `${file.path} has ${info.size} bytes, expected ${file.bytes}`;
    if (deep && (await sha256File(full)) !== file.sha256) return `${file.path} does not match its checksum`;
  }
  return null;
}

async function verifySftp(target: TargetRecord, location: string, manifest: BackupManifest): Promise<string | null> {
  const config = sftpTargetSchema.parse(target.config);
  const dirs = [...new Set(manifest.files.map((file) => dirname(file.path)))];
  const output = await sftpBatch(config, target.secret, dirs.flatMap((dir) => listLong(joinRemote(location, dir === '.' ? '' : dir))), 120_000);
  const sizes = parseListing(output);
  for (const file of manifest.files) {
    const size = sizes.get(file.path.split('/').pop() as string);
    if (size === undefined) return `${file.path} is missing on the server`;
    if (size !== file.bytes) return `${file.path} has ${size} bytes on the server, expected ${file.bytes}`;
  }
  return null;
}

async function verifyStore(store: ObjectStore, prefix: string, manifest: BackupManifest): Promise<string | null> {
  const objects = new Map((await store.list(`${prefix}/`)).map((object) => [object.name.slice(prefix.length + 1), object.size]));
  for (const file of manifest.files) {
    const size = objects.get(file.path);
    if (size === undefined) return `${file.path} is missing in the bucket`;
    if (size !== file.bytes) return `${file.path} has ${size} bytes in the bucket, expected ${file.bytes}`;
  }
  return objects.has(MANIFEST) ? null : 'manifest.json is missing in the bucket';
}

const prefixIn = (store: ObjectStore, location: string): string => location.replace(`${store.root}/`, '');

/** Copies a packaged set from `staging` to a target under `relative` (project/resource/timestamp), then checks what arrived. */
export async function deliver(target: TargetRecord, staging: string, relative: string, manifest: BackupManifest): Promise<Destination> {
  const files = setFiles(manifest);
  const base = { targetId: target.id, kind: target.kind, name: target.name, files };
  if (target.kind === 'local') {
    const config = localTargetSchema.parse(target.config);
    const final = join(resolveTargetPath(config.path), relative);
    const partial = `${final}.partial`;
    await mkdir(dirname(final), { recursive: true });
    await rm(partial, { recursive: true, force: true });
    await cp(staging, partial, { recursive: true });
    await rename(partial, final);
    const problem = await verifyLocal(final, manifest, true);
    return { ...base, location: final, verified: problem === null, verifyNote: problem };
  }
  const store = await storeOf(target);
  if (store) {
    const prefix = joinRemote(store.prefix, relative);
    for (const file of files.filter((name) => name !== MANIFEST)) await store.upload(`${prefix}/${file}`, join(staging, file));
    await store.upload(`${prefix}/${MANIFEST}`, join(staging, MANIFEST));
    const problem = await verifyStore(store, prefix, manifest);
    return { ...base, location: `${store.root}/${prefix}`, verified: problem === null, verifyNote: problem };
  }
  const config = sftpTargetSchema.parse(target.config);
  const final = joinRemote(config.path, relative);
  const partial = `${final}.partial`;
  await sftpBatch(config, target.secret, [...mkdirAll(dirname(final)), ...putTree(staging, partial), ...renamePath(partial, final)]);
  const problem = await verifySftp(target, final, manifest);
  return { ...base, location: `sftp://${config.username}@${config.host}:${config.port}/${final.replace(/^\//, '')}`, verified: problem === null, verifyNote: problem };
}

function sftpPath(location: string): string {
  return decodeURIComponent(new URL(location).pathname).replace(/^\//, '');
}

/** Checks a delivered set again: every file present at its recorded size, and for a local folder its checksum too. */
export async function verifyDestination(target: TargetRecord, destination: Destination, manifest: BackupManifest): Promise<string | null> {
  if (target.kind === 'local') return verifyLocal(destination.location, manifest, true);
  const store = await storeOf(target);
  if (store) return verifyStore(store, prefixIn(store, destination.location), manifest);
  const path = sftpPath(destination.location);
  return verifySftp(target, sftpTargetSchema.parse(target.config).path.startsWith('/') ? `/${path}` : path, manifest);
}

export async function removeDestination(target: TargetRecord, destination: Destination): Promise<void> {
  if (target.kind === 'local') {
    await rm(destination.location, { recursive: true, force: true });
    return;
  }
  const store = await storeOf(target);
  if (store) {
    for (const object of await store.list(`${prefixIn(store, destination.location)}/`)) await store.remove(object.name);
    return;
  }
  const config = sftpTargetSchema.parse(target.config);
  const path = sftpPath(destination.location);
  await sftpBatch(config, target.secret, removeTree(config.path.startsWith('/') ? `/${path}` : path, destination.files), 10 * 60_000);
}

/**
 * Checks a set the provider wrote itself (a Memorystore export), which has no manifest: every
 * file is still in the bucket and not empty. Only buckets hold sets that were written this way.
 */
export async function verifyProviderFiles(target: TargetRecord, destination: Destination): Promise<string | null> {
  const store = await storeOf(target);
  if (!store) return 'a set without a manifest can only be checked in a bucket';
  const prefix = prefixIn(store, destination.location);
  const objects = new Map((await store.list(`${prefix}/`)).map((object) => [object.name.slice(prefix.length + 1), object.size]));
  for (const file of destination.files) {
    if (!objects.get(file)) return `${file} is missing or empty in the bucket`;
  }
  return null;
}
