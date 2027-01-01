import { z } from 'zod';
import { compareVersions } from '../onprem/version';
import type { SdkProduct } from './manifest';

export const SDK_PACKAGE = '@wizmoni/sdk';
export const SDK_SCRIPT = 'dist/cdn/chat.js';
export const SDK_LAB = 'dist/cdn/lab.js';
export const SDK_MANIFEST = 'dist/manifest.json';

/** Where the published versions are read, by the browser of whoever opens the SDK section. */
export const SDK_ADDRESSES = {
  list: `https://data.jsdelivr.com/v1/packages/npm/${SDK_PACKAGE}`,
  files: (version: string) => `https://data.jsdelivr.com/v1/packages/npm/${SDK_PACKAGE}@${version}?structure=flat`,
  file: (version: string, path: string) => `https://cdn.jsdelivr.net/npm/${SDK_PACKAGE}@${version}/${path}`,
  spare: (version: string, path: string) => `https://unpkg.com/${SDK_PACKAGE}@${version}/${path}`,
  page: (version: string) => `https://www.npmjs.com/package/${SDK_PACKAGE}/v/${version}`,
  guide: (name: string, locale: string) => `https://github.com/ChessWizard/wizmoni-sdk/blob/main/docs/${locale}/${name}.md`,
} as const;

export interface SdkFile {
  size: number;
  /** The SHA-256 of the file in base64, as an integrity attribute writes it. */
  hash: string;
}

export type SdkSection = Pick<SdkProduct, 'id' | 'name' | 'icon'>;

export interface ShippedSdk {
  version: string;
  sections: readonly SdkSection[];
  files: Record<string, SdkFile & { address: string }>;
}

export interface PublishedVersion {
  version: string;
  tags: string[];
}

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export const isVersion = (value: unknown): value is string => typeof value === 'string' && value.length <= 60 && VERSION.test(value);

const listSchema = z.object({ tags: z.record(z.string(), z.unknown()).catch({}), versions: z.array(z.union([z.string(), z.object({ version: z.string() }).transform((row) => row.version)])) });

/** The published versions, the newest first. */
export function readVersions(value: unknown): PublishedVersion[] | null {
  const parsed = listSchema.safeParse(value);
  if (!parsed.success) return null;
  const { tags, versions } = parsed.data;
  return [...new Set(versions.filter(isVersion))].sort((left, right) => compareVersions(right, left)).map((version) => ({ version, tags: Object.keys(tags).filter((tag) => tags[tag] === version) }));
}

const filesSchema = z.object({ files: z.array(z.object({ name: z.string(), hash: z.string(), size: z.number() })) });

export function readFiles(value: unknown): Record<string, SdkFile> {
  const parsed = filesSchema.safeParse(value);
  if (!parsed.success) return {};
  return Object.fromEntries(parsed.data.files.map(({ name, hash, size }) => [name.replace(/^\//, ''), { hash, size }]));
}

export const integrityOf = (file: SdkFile | undefined): string | null => (file && /^[A-Za-z0-9+/]{43}=$/.test(file.hash) ? `sha256-${file.hash}` : null);

export type SdkOrigin = 'published' | 'shipped';

export interface SdkChoice {
  key: string;
  version: string;
  origin: SdkOrigin;
  tags: string[];
}

/** Everything there is to choose from. A published version takes the place of the same one shipped with wizmoni. */
export function choicesOf(published: readonly PublishedVersion[], shipped: string): SdkChoice[] {
  const rows: SdkChoice[] = published.map(({ version, tags }) => ({ key: version, version, origin: 'published', tags }));
  if (!rows.some((row) => row.version === shipped)) rows.push({ key: shipped, version: shipped, origin: 'shipped', tags: [] });
  return rows.sort((left, right) => compareVersions(right.version, left.version));
}

/** What a page opens when nobody chose: the version npm installs, and before the first release the one shipped with wizmoni. */
export function usualChoice(choices: readonly SdkChoice[], shipped: string): SdkChoice | null {
  const published = choices.filter((choice) => choice.origin === 'published');
  return published.find((choice) => choice.tags.includes('latest')) ?? published.find((choice) => !choice.version.includes('-')) ?? choices.find((choice) => choice.key === shipped) ?? published[0] ?? choices[0] ?? null;
}

export function choiceOf(choices: readonly SdkChoice[], key: string | null | undefined, shipped: string): SdkChoice | null {
  return choices.find((choice) => choice.key === key) ?? usualChoice(choices, shipped);
}

export const isPreview = (version: string): boolean => version.includes('-');
