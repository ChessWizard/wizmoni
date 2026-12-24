import type { Product, ProductKey } from '@prisma/client';
import type { KeyPurpose, KeyState } from '@/core/onprem/model';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { storeClient } from '@/services/environments/stores';
import type { TrustedKey } from './crypto';
import { kidOf, newKeyPair, readPublicKey } from './crypto';
import { OnpremError } from './errors';
import { lockProduct } from './locks';

const VERIFYING: Record<KeyPurpose, readonly KeyState[]> = { licence: ['next', 'active', 'accepted'], release: ['active'] };

const folderOf = (product: Pick<Product, 'slug'>) => `product-${product.slug}`;
const secretOf = (kid: string) => `licence-${kid}`;

export async function trustedKeys(productId: string, purpose: KeyPurpose): Promise<TrustedKey[]> {
  return prisma.productKey.findMany({ where: { productId, purpose, state: { in: [...VERIFYING[purpose]] } }, orderBy: { createdAt: 'asc' }, select: { kid: true, publicKey: true } });
}

export async function createLicenceKey(product: Pick<Product, 'id' | 'slug'>, storeId: string | null, actor: string | null): Promise<ProductKey> {
  const pair = newKeyPair();
  const kid = kidOf(pair.publicKey, 'licence');
  const store = storeId ? await prisma.secretStore.findUnique({ where: { id: storeId } }) : null;
  if (storeId && !store) throw new OnpremError('env.store.error.missing');
  let reference: string | null = null;
  if (store) {
    const written = await storeClient(store).write(folderOf(product), [{ key: secretOf(kid), value: pair.privateKey }]);
    reference = written.get(secretOf(kid)) ?? null;
    if (!reference) throw new OnpremError('products.error.keyStore');
  }
  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, product.id);
    const signing = await tx.productKey.count({ where: { productId: product.id, purpose: 'licence', state: 'active' } });
    return tx.productKey.create({
      data: {
        productId: product.id,
        purpose: 'licence',
        kid,
        publicKey: pair.publicKey,
        secret: store ? null : encryptSecret(pair.privateKey),
        storeId: store?.id ?? null,
        reference,
        place: store?.name ?? '',
        state: signing ? 'next' : 'active',
        activatedAt: signing ? null : new Date(),
        createdBy: actor,
      },
    });
  });
}

export async function activateLicenceKey(productId: string, id: string): Promise<ProductKey> {
  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const key = await tx.productKey.findFirst({ where: { id, productId, purpose: 'licence', state: 'next' } });
    if (!key) throw new OnpremError('products.error.keyMissing');
    await tx.productKey.updateMany({ where: { productId, purpose: 'licence', state: 'active' }, data: { state: 'accepted' } });
    return tx.productKey.update({ where: { id }, data: { state: 'active', activatedAt: new Date() } });
  });
}

export async function licencesSignedBy(productId: string, kid: string): Promise<number> {
  return prisma.licence.count({ where: { keyId: kid, state: 'active', installation: { productId } } });
}

export async function retireKey(product: Pick<Product, 'id' | 'slug'>, id: string): Promise<ProductKey> {
  const key = await prisma.productKey.findFirst({ where: { id, productId: product.id }, include: { store: true } });
  if (!key || key.state === 'retired') throw new OnpremError('products.error.keyMissing');
  if (key.purpose === 'licence') {
    if (key.state === 'active') throw new OnpremError('products.error.keyActive');
    if (await licencesSignedBy(product.id, key.kid)) throw new OnpremError('products.error.keyInUse');
    if (key.store) await storeClient(key.store).remove(folderOf(product), [secretOf(key.kid)]);
  }
  return prisma.productKey.update({ where: { id }, data: { state: 'retired', retiredAt: new Date(), secret: null, storeId: null, reference: null } });
}

export async function removeStoredKeys(product: Pick<Product, 'id' | 'slug'>): Promise<void> {
  const keys = await prisma.productKey.findMany({ where: { productId: product.id, purpose: 'licence', reference: { not: null } }, include: { store: true } });
  for (const key of keys) {
    if (key.store) await storeClient(key.store).remove(folderOf(product), [secretOf(key.kid)]);
    await prisma.productKey.update({ where: { id: key.id }, data: { state: 'retired', retiredAt: new Date(), storeId: null, reference: null } });
  }
}

export async function addReleaseKey(productId: string, text: string, actor: string | null): Promise<ProductKey> {
  const publicKey = readPublicKey(text);
  const kid = kidOf(publicKey, 'release');
  const existing = await prisma.productKey.findUnique({ where: { productId_kid: { productId, kid } } });
  if (existing && existing.state !== 'retired') throw new OnpremError('products.error.keyTwice');
  const data = { state: 'active', activatedAt: new Date(), retiredAt: null };
  return existing ? prisma.productKey.update({ where: { id: existing.id }, data }) : prisma.productKey.create({ data: { productId, purpose: 'release', kid, publicKey, createdBy: actor, ...data } });
}

export async function signingKey(productId: string): Promise<{ kid: string; privateKey: string }> {
  const key = await prisma.productKey.findFirst({ where: { productId, purpose: 'licence', state: 'active' }, include: { store: true } });
  if (!key) throw new OnpremError('products.error.noSigningKey');
  if (key.reference) {
    if (!key.store) throw new OnpremError('products.error.keyStoreGone', key.place || null);
    const value = await storeClient(key.store).readAt(key.reference, secretOf(key.kid));
    if (!value) throw new OnpremError('products.error.keyUnreadable', key.place || null);
    return { kid: key.kid, privateKey: value };
  }
  const value = decryptSecret(key.secret);
  if (!value) throw new OnpremError('products.error.keyUnreadable');
  return { kid: key.kid, privateKey: value };
}

export async function storesHoldingKeys(where: { storeId: string } | { projectId: string }): Promise<string[]> {
  const rows = await prisma.productKey.findMany({
    where: { state: { not: 'retired' }, store: 'storeId' in where ? { id: where.storeId } : { projectId: where.projectId } },
    select: { product: { select: { name: true } } },
  });
  return [...new Set(rows.map((row) => row.product.name))];
}
