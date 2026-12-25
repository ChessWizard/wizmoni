import type { Prisma, Product, ProductRelease } from '@prisma/client';
import type { ReleaseContent, ReleaseFacts, ReleaseInput, ReleaseManifest, ReleaseState, ReleaseWarning } from '@/core/onprem/release';
import { contentOf, manifestFromInput, manifestText, parseManifest, releaseMoves, releaseWarnings, releasedMs } from '@/core/onprem/release';
import { dayEnd } from '@/core/onprem/dates';
import { prisma } from '@/services/db/client';
import { sha256Hex, signerOf } from './crypto';
import { OnpremError } from './errors';
import { trustedKeys } from './keys';

export const MANIFEST_MAX = 256 * 1024;
export const BUNDLE_MAX = 16 * 1024 * 1024;

export type ReleaseRow = Omit<ProductRelease, 'manifest' | 'signature'> & { manifest?: string | null; signature?: string | null };

export function factsOfRelease(row: Pick<ProductRelease, 'version' | 'state' | 'kind' | 'releasedAt' | 'minFrom' | 'requiredStop' | 'reversible' | 'keyId' | 'deadline'>): ReleaseFacts {
  return {
    version: row.version,
    state: row.state as ReleaseFacts['state'],
    kind: row.kind as ReleaseFacts['kind'],
    releasedAt: row.releasedAt.getTime(),
    minFrom: row.minFrom,
    requiredStop: row.requiredStop,
    reversible: row.reversible,
    signed: row.keyId !== null,
    deadline: row.deadline?.getTime() ?? null,
  };
}

export const RELEASE_FACTS = { version: true, state: true, kind: true, releasedAt: true, minFrom: true, requiredStop: true, reversible: true, keyId: true, deadline: true } as const satisfies Prisma.ProductReleaseSelect;

export async function releaseFacts(productId: string): Promise<ReleaseFacts[]> {
  return (await prisma.productRelease.findMany({ where: { productId }, select: RELEASE_FACTS })).map(factsOfRelease);
}

export async function releaseOf(productId: string, id: string): Promise<ProductRelease> {
  const row = await prisma.productRelease.findFirst({ where: { id, productId } });
  if (!row) throw new OnpremError('products.error.releaseMissing');
  return row;
}

function columns(manifest: ReleaseManifest) {
  return {
    version: manifest.version,
    kind: manifest.kind,
    releasedAt: new Date(releasedMs(manifest.released)),
    minFrom: manifest.from ?? null,
    requiredStop: manifest.stop,
    reversible: manifest.reversible,
    downtimeMin: manifest.downtime ?? null,
    notes: manifest.notes as Prisma.InputJsonValue,
    content: contentOf(manifest) as unknown as Prisma.InputJsonValue,
  };
}

export async function saveRelease(product: Pick<Product, 'id' | 'slug'>, id: string | null, input: ReleaseInput, actor: string | null): Promise<ProductRelease> {
  const made = manifestFromInput(product.slug, input);
  if ('error' in made) throw new OnpremError(made.error, made.detail);
  const deadline = input.deadline ? new Date(dayEnd(input.deadline)) : null;
  const taken = await prisma.productRelease.findUnique({ where: { productId_version: { productId: product.id, version: made.manifest.version } }, select: { id: true } });
  if (taken && taken.id !== id) throw new OnpremError('products.error.versionTaken');
  if (!id) return prisma.productRelease.create({ data: { productId: product.id, ...columns(made.manifest), deadline, manifest: manifestText(made.manifest), source: 'form', createdBy: actor } });
  const row = await releaseOf(product.id, id);
  if (row.keyId) return prisma.productRelease.update({ where: { id }, data: { deadline, notes: made.manifest.notes as Prisma.InputJsonValue } });
  if (row.version !== made.manifest.version && row.state !== 'draft') throw new OnpremError('products.error.versionFixed');
  return prisma.productRelease.update({ where: { id }, data: { ...columns(made.manifest), deadline, manifest: manifestText(made.manifest) } });
}

export interface ReleaseFiles {
  manifest: string;
  signature: string;
  bundle: Uint8Array | null;
}

export async function importRelease(product: Pick<Product, 'id' | 'slug'>, files: ReleaseFiles, source: 'upload' | 'ci', actor: string | null): Promise<{ release: ProductRelease; warnings: ReleaseWarning[]; repeated: boolean }> {
  if (files.manifest.length > MANIFEST_MAX) throw new OnpremError('products.error.manifestSize');
  const parsed = parseManifest(files.manifest);
  if ('problem' in parsed) throw new OnpremError('products.error.manifest', parsed.problem);
  const { manifest } = parsed;
  if (manifest.product !== product.slug) throw new OnpremError('products.error.manifestProduct', manifest.product);
  const keys = await trustedKeys(product.id, 'release');
  if (!keys.length) throw new OnpremError('products.error.noReleaseKey');
  const keyId = signerOf(files.manifest, files.signature, keys);
  if (!keyId) throw new OnpremError('products.error.signature');

  const row = await prisma.productRelease.findUnique({ where: { productId_version: { productId: product.id, version: manifest.version } }, include: { bundle: { select: { sha256: true } } } });
  const same = row?.keyId && row.manifest === files.manifest;
  if (row?.keyId && !same) throw new OnpremError('products.error.versionSigned', manifest.version);
  if (manifest.bundle) {
    const have = same && row.bundle?.sha256 === manifest.bundle.sha256;
    if (!files.bundle && !have) throw new OnpremError('products.error.bundleMissing');
    if (files.bundle && files.bundle.byteLength > BUNDLE_MAX) throw new OnpremError('products.error.bundleSize');
    if (files.bundle && sha256Hex(files.bundle) !== manifest.bundle.sha256) throw new OnpremError('products.error.bundleHash');
  }
  const warnings = releaseWarnings(manifest, (await releaseFacts(product.id)).filter((release) => release.version !== manifest.version));
  if (row && same && (!manifest.bundle || row.bundle)) return { release: row, warnings, repeated: true };

  const data = { ...columns(manifest), manifest: files.manifest, signature: files.signature.trim(), keyId, source };
  const release = await prisma.$transaction(async (tx) => {
    const saved = row ? await tx.productRelease.update({ where: { id: row.id }, data }) : await tx.productRelease.create({ data: { productId: product.id, createdBy: actor, ...data } });
    if (manifest.bundle && files.bundle) {
      const content = { data: new Uint8Array(files.bundle), size: files.bundle.byteLength, sha256: manifest.bundle.sha256 };
      await tx.releaseBundle.upsert({ where: { releaseId: saved.id }, create: { releaseId: saved.id, ...content }, update: content });
    }
    return saved;
  });
  return { release, warnings, repeated: false };
}

export async function moveRelease(productId: string, id: string, to: ReleaseState, reason = ''): Promise<{ release: ProductRelease; from: ReleaseState }> {
  const row = await releaseOf(productId, id);
  const from = row.state as ReleaseState;
  if (!releaseMoves(from).includes(to)) throw new OnpremError('products.error.releaseMove');
  if (to === 'withdrawn' && !reason.trim()) throw new OnpremError('products.error.withdrawReason');
  const now = new Date();
  const release = await prisma.productRelease.update({
    where: { id },
    data: {
      state: to,
      ...(to === 'pilot' ? { pilotAt: now, withdrawnAt: null, withdrawnFor: null } : {}),
      ...(to === 'stable' ? { stableAt: now, withdrawnAt: null, withdrawnFor: null } : {}),
      ...(to === 'withdrawn' ? { withdrawnAt: now, withdrawnFor: reason.trim().slice(0, 500) } : {}),
    },
  });
  return { release, from };
}

export async function deleteRelease(productId: string, id: string): Promise<ProductRelease> {
  const row = await releaseOf(productId, id);
  if (row.state !== 'draft') throw new OnpremError('products.error.releaseDelete');
  return prisma.productRelease.delete({ where: { id } });
}

export function readContent(value: unknown): ReleaseContent {
  const content = (value ?? {}) as Partial<ReleaseContent>;
  return { images: content.images ?? [], steps: content.steps ?? [], start: content.start ?? null, env: content.env ?? {}, health: content.health ?? { seconds: 180 }, diskMb: content.diskMb ?? null, bundle: content.bundle ?? false };
}

export function stepNamesOf(contents: readonly unknown[]): Record<string, Record<string, string>> {
  return Object.fromEntries(contents.flatMap((content) => readContent(content).steps.flatMap((step) => (step.names ? [[step.name, step.names]] : []))));
}

export function readNotes(value: unknown): { en: string; tr: string } {
  const notes = (value ?? {}) as { en?: string; tr?: string };
  return { en: notes.en ?? '', tr: notes.tr ?? '' };
}

export function noteFor(value: unknown, language: string): string {
  const notes = readNotes(value);
  return language === 'tr' ? notes.tr || notes.en : notes.en || notes.tr;
}

export type ReleaseFile = 'release.json' | 'release.json.sig' | 'bundle.tar.gz';
export const RELEASE_FILES: readonly ReleaseFile[] = ['release.json', 'release.json.sig', 'bundle.tar.gz'];

export async function releaseFile(release: Pick<ProductRelease, 'id' | 'manifest' | 'signature' | 'keyId'>, name: ReleaseFile): Promise<Uint8Array<ArrayBuffer> | null> {
  if (name === 'bundle.tar.gz') {
    const bundle = await prisma.releaseBundle.findUnique({ where: { releaseId: release.id }, select: { data: true } });
    return bundle ? new Uint8Array(bundle.data) : null;
  }
  const text = name === 'release.json' ? release.manifest : release.keyId ? release.signature : null;
  return text ? new Uint8Array(Buffer.from(text, 'utf8')) : null;
}
