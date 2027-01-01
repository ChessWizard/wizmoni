import type { Prisma, Product } from '@prisma/client';
import { slugify } from '@/core/projects/slug';
import type { LicencePlan } from '@/core/onprem/licence';
import type { ProductInput, RegistrySettings } from '@/core/onprem/model';
import { PUBLISH_PREFIX, registryCloud, registryOf } from '@/core/onprem/model';
import type { PlaceSettings } from '@/core/onprem/tool';
import { cloudOfConnection } from '@/core/providers/registry';
import { encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { digestOf, newToken } from './crypto';
import { OnpremError } from './errors';
import { removeStoredKeys } from './keys';

async function freeSlug(name: string): Promise<string> {
  const base = slugify(name) || 'product';
  for (let index = 1; index < 1000; index += 1) {
    const candidate = index === 1 ? base : `${base.slice(0, 44)}-${index}`;
    if (!(await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } }))) return candidate;
  }
  throw new OnpremError('products.error.name');
}

export async function productOf(id: string): Promise<Product> {
  const product = await prisma.product.findUnique({ where: { id } });
  if (!product) throw new OnpremError('products.error.missing');
  return product;
}

export async function createProduct(input: ProductInput, actor: string | null): Promise<Product> {
  return prisma.product.create({ data: { slug: await freeSlug(input.name), name: input.name, description: input.description, supportedLines: input.supportedLines, createdBy: actor } });
}

export function updateProduct(id: string, input: ProductInput): Promise<Product> {
  return prisma.product.update({ where: { id }, data: { name: input.name, description: input.description, supportedLines: input.supportedLines } });
}

export function savePlace(id: string, place: PlaceSettings): Promise<Product> {
  return prisma.product.update({ where: { id }, data: { script: place.script, folder: place.folder, services: place.services } });
}

export async function deleteProduct(id: string): Promise<Product> {
  const product = await productOf(id);
  const installations = await prisma.installation.count({ where: { productId: id } });
  if (installations) throw new OnpremError('products.error.installed');
  await removeStoredKeys(product);
  return prisma.product.delete({ where: { id } });
}

export function savePlans(id: string, plans: readonly LicencePlan[]): Promise<Product> {
  return prisma.product.update({ where: { id }, data: { plans: plans as unknown as Prisma.InputJsonValue } });
}

export async function saveRegistry(id: string, input: RegistrySettings, extra: { credentialId: string | null; secret: string | null }): Promise<Product> {
  const product = await productOf(id);
  const cloud = registryCloud(input.kind);
  if (cloud) {
    const credential = extra.credentialId ? await prisma.credential.findUnique({ where: { id: extra.credentialId }, select: { kind: true } }) : null;
    if (cloudOfConnection(credential?.kind) !== cloud) throw new OnpremError('products.error.registryCredential');
  }
  const before = registryOf(product.registry);
  const keeps = input.kind === 'login' && !extra.secret && before.kind === 'login' && before.host === input.host && before.username === input.username ? product.registrySecret : null;
  const secret = input.kind === 'login' ? (extra.secret ? encryptSecret(extra.secret) : keeps) : null;
  if (input.kind === 'login' && !secret) throw new OnpremError('products.error.registrySecret');
  return prisma.product.update({ where: { id }, data: { registry: input, credentialId: cloud ? extra.credentialId : null, registrySecret: secret } });
}

export async function createPublishToken(id: string): Promise<{ token: string; product: Product }> {
  const token = newToken(PUBLISH_PREFIX);
  const product = await prisma.product.update({ where: { id }, data: { publishHash: digestOf(token), publishPrefix: token.slice(0, PUBLISH_PREFIX.length + 6), publishUsedAt: null } });
  return { token, product };
}

export function revokePublishToken(id: string): Promise<Product> {
  return prisma.product.update({ where: { id }, data: { publishHash: null, publishPrefix: null, publishUsedAt: null } });
}

export async function productForToken(token: string | null): Promise<Product | null> {
  if (!token || !token.startsWith(PUBLISH_PREFIX) || token.length > 200) return null;
  return prisma.product.findUnique({ where: { publishHash: digestOf(token) } });
}
