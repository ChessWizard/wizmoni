import { SHIPPED_SDK } from '@/core/sdk/bundled';
import type { SdkManifest } from '@/core/sdk/manifest';
import { readManifest, unknownParts } from '@/core/sdk/manifest';
import type { PublishedVersion, SdkChoice, SdkFile } from '@/core/sdk/versions';
import { SDK_ADDRESSES, SDK_LAB, SDK_MANIFEST, SDK_SCRIPT, integrityOf, readFiles, readVersions } from '@/core/sdk/versions';
import { withBasePath } from '@/shared/lib/base-path';

export type LoadCode = 'offline' | 'missing' | 'unreadable' | 'newer';

export class LoadProblem extends Error {
  constructor(
    readonly code: LoadCode,
    readonly about = '',
  ) {
    super(`sdk.load.${code}`);
    this.name = 'LoadProblem';
  }
}

export interface OpenedSdk {
  choice: SdkChoice;
  manifest: SdkManifest;
  /** Parts of this version the console does not know yet. */
  unknown: number;
  files: Record<string, SdkFile>;
  /** For the script tag of a page; null while it is not known. */
  integrity: string | null;
}

export interface SdkScripts {
  chat: string;
  lab: string;
}

const REQUEST: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer' };

/** The published versions, read by the browser. null: npm could not be asked; an empty list: nothing is published yet. */
export async function publishedVersions(): Promise<PublishedVersion[] | null> {
  try {
    const response = await fetch(SDK_ADDRESSES.list, REQUEST);
    if (response.status === 404) return [];
    return response.ok ? readVersions(await response.json()) : null;
  } catch {
    return null;
  }
}

async function publishedFiles(version: string): Promise<Record<string, SdkFile>> {
  try {
    const response = await fetch(SDK_ADDRESSES.files(version), { ...REQUEST, cache: 'force-cache' });
    return response.ok ? readFiles(await response.json()) : {};
  } catch {
    return {};
  }
}

async function textAt(address: string, init: RequestInit): Promise<string> {
  let response: Response;
  try {
    response = await fetch(address, init);
  } catch {
    throw new LoadProblem('offline', address);
  }
  if (response.status === 404) throw new LoadProblem('missing', address);
  if (!response.ok) throw new LoadProblem('offline', address);
  return response.text();
}

async function publishedText(version: string, path: string, files: Record<string, SdkFile>): Promise<string> {
  const integrity = integrityOf(files[path]);
  const init: RequestInit = { ...REQUEST, cache: 'force-cache', ...(integrity ? { integrity } : {}) };
  try {
    return await textAt(SDK_ADDRESSES.file(version, path), init);
  } catch (error) {
    if (!(error instanceof LoadProblem) || error.code !== 'offline') throw error;
    return textAt(SDK_ADDRESSES.spare(version, path), init);
  }
}

function shippedText(path: string): Promise<string> {
  const file = SHIPPED_SDK.files[path];
  if (!file) return Promise.reject(new LoadProblem('missing', path));
  return textAt(withBasePath(`${file.address}?v=${encodeURIComponent(file.hash.slice(0, 12))}`), { cache: 'force-cache' });
}

const filesOf = (choice: SdkChoice): Promise<Record<string, SdkFile>> => (choice.origin === 'published' ? publishedFiles(choice.version) : Promise.resolve(SHIPPED_SDK.files));

const textOf = (choice: SdkChoice, path: string, files: Record<string, SdkFile>): Promise<string> => (choice.origin === 'shipped' ? shippedText(path) : publishedText(choice.version, path, files));

const opened = new Map<string, Promise<OpenedSdk>>();
const scripts = new Map<string, Promise<SdkScripts>>();
const MOST = 6;

function kept<T>(memory: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const known = memory.get(key);
  if (known) return known;
  if (memory.size >= MOST) memory.delete(memory.keys().next().value as string);
  const made = load();
  memory.set(key, made);
  made.catch(() => memory.delete(key));
  return made;
}

/** What a version says about itself. Read once and kept while the console is open. */
export function openSdk(choice: SdkChoice): Promise<OpenedSdk> {
  return kept(opened, choice.key, async () => {
    const files = await filesOf(choice);
    const text = await textOf(choice, SDK_MANIFEST, files);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new LoadProblem('unreadable');
    }
    const manifest = readManifest(raw);
    if (typeof manifest === 'string') throw new LoadProblem(manifest);
    return { choice, manifest, unknown: unknownParts(raw, manifest), files, integrity: integrityOf(files[manifest.script]) };
  });
}

/** The two scripts of a version: the one sites load, and its simulator. */
export function loadScripts({ choice, manifest, files }: OpenedSdk): Promise<SdkScripts> {
  return kept(scripts, choice.key, async () => {
    const [chat, lab] = await Promise.all([manifest.script || SDK_SCRIPT, manifest.lab || SDK_LAB].map((path) => textOf(choice, path, files)));
    return { chat, lab };
  });
}

export function forgetSdk(key: string): void {
  opened.delete(key);
  scripts.delete(key);
}
