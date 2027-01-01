'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { allows } from '@/core/auth/claims';
import { plansSchema } from '@/core/onprem/licence';
import type { PlaceInput } from '@/core/onprem/model';
import { looksPrivate, placeSchema, productSchema, registryCloud, registrySchema } from '@/core/onprem/model';
import type { ReleaseState } from '@/core/onprem/release';
import { RELEASE_STATES, releaseInputSchema } from '@/core/onprem/release';
import { audit } from '@/services/audit/log';
import { projectAccesses } from '@/services/auth/claims';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { saveServerAddress } from '@/services/onprem/address';
import { onpremFailure } from '@/services/onprem/errors';
import { activateLicenceKey, addReleaseKey, createLicenceKey, retireKey } from '@/services/onprem/keys';
import { currentLicence } from '@/services/onprem/licences';
import { releaseMessage, sendCustomerMail } from '@/services/onprem/mails';
import { createProduct, createPublishToken, deleteProduct, productOf, revokePublishToken, savePlace, savePlans, saveRegistry, updateProduct } from '@/services/onprem/products';
import { registryLogin } from '@/services/onprem/registry';
import { deleteRelease, moveRelease, releaseOf, saveRelease } from '@/services/onprem/releases';
import { announce } from '@/services/onprem/rollout';
import { toolPlaces } from '@/services/onprem/tool';
import type { FormResult } from '@/features/settings/actions';

type Failure = { error: string; detail?: string };

function issue(error: z.ZodError): Failure {
  const message = error.issues[0]?.message ?? '';
  return { error: message.startsWith('products.') || message.startsWith('onprem.') ? message : 'form.error.invalid' };
}

function refresh(): void {
  revalidatePath('/products', 'layout');
  revalidatePath('/p', 'layout');
}

export async function saveProductAction(id: string | null, input: z.input<typeof productSchema>): Promise<Failure | { ok: string; id: string }> {
  const user = await requireFeature('products.manage');
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    if (id) await productOf(id);
    const product = id ? await updateProduct(id, parsed.data) : await createProduct(parsed.data, user.name);
    await audit(id ? 'product.updated' : 'product.created', { product: product.name, supportedLines: product.supportedLines }, { userId: user.id });
    refresh();
    return { ok: id ? 'form.saved' : 'products.saved.created', id: product.id };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function savePlaceAction(id: string, input: PlaceInput): Promise<FormResult> {
  const user = await requireFeature('products.manage');
  const parsed = placeSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const { name } = await productOf(id);
    await savePlace(id, parsed.data);
    await audit('product.place', { product: name, ...parsed.data }, { userId: user.id });
    refresh();
    return { ok: 'form.saved' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function deleteProductAction(id: string, name: string): Promise<FormResult> {
  const user = await requireFeature('products.manage');
  try {
    const product = await productOf(id);
    if (name.trim() !== product.name) return { error: 'products.error.confirmName' };
    await deleteProduct(id);
    await audit('product.deleted', { product: product.name }, { userId: user.id });
    refresh();
    return { ok: 'products.saved.deleted' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function savePlansAction(id: string, input: z.input<typeof plansSchema>): Promise<FormResult> {
  const user = await requireFeature('products.plans');
  const parsed = plansSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const product = await productOf(id);
    await savePlans(id, parsed.data);
    await audit('product.plans', { product: product.name, plans: parsed.data.map((plan) => plan.key) }, { userId: user.id });
    refresh();
    return { ok: 'form.saved' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

const extraSchema = z.object({ credentialId: z.string().max(40).nullable().default(null), secret: z.string().max(10_000).nullable().default(null) });

export async function saveRegistryAction(id: string, input: z.input<typeof registrySchema>, extra: z.input<typeof extraSchema>): Promise<Failure | { ok: string; refused: Failure | null }> {
  const user = await requireFeature('products.registry');
  const parsed = registrySchema.safeParse(input);
  const more = extraSchema.safeParse(extra);
  if (!parsed.success) return issue(parsed.error);
  if (!more.success) return { error: 'form.error.invalid' };
  try {
    if (registryCloud(parsed.data.kind) && more.data.credentialId) {
      const product = await productOf(id);
      const credential = await prisma.credential.findUnique({ where: { id: more.data.credentialId }, select: { projectId: true } });
      const access = credential ? (await projectAccesses(user)).get(credential.projectId) : undefined;
      if (product.credentialId !== more.data.credentialId && !(access && allows(access, 'settings.credentials'))) return { error: 'products.error.registryCredential' };
    }
    const product = await saveRegistry(id, parsed.data, more.data);
    await audit('product.registry', { product: product.name, kind: parsed.data.kind, host: parsed.data.host }, { userId: user.id });
    refresh();
    const refused = registryCloud(parsed.data.kind) ? await registryLogin(product).then(() => null, (error: unknown) => onpremFailure(error, 'products.error.registryToken')) : null;
    return { ok: 'form.saved', refused };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function createPublishTokenAction(id: string): Promise<Failure | { token: string }> {
  const user = await requireFeature('products.registry');
  try {
    await productOf(id);
    const { token, product } = await createPublishToken(id);
    await audit('product.token.created', { product: product.name, prefix: product.publishPrefix }, { userId: user.id });
    refresh();
    return { token };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function revokePublishTokenAction(id: string): Promise<FormResult> {
  const user = await requireFeature('products.registry');
  try {
    const before = await productOf(id);
    await revokePublishToken(id);
    await audit('product.token.revoked', { product: before.name, prefix: before.publishPrefix }, { userId: user.id });
    refresh();
    return { ok: 'products.saved.tokenRevoked' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function createLicenceKeyAction(id: string, storeId: string | null): Promise<FormResult> {
  const user = await requireFeature('products.keys');
  try {
    const product = await productOf(id);
    if (storeId) {
      const store = await prisma.secretStore.findUnique({ where: { id: storeId }, select: { projectId: true } });
      const access = store ? (await projectAccesses(user)).get(store.projectId) : undefined;
      if (!access || !allows(access, 'secrets.stores')) return { error: 'env.error.forbidden' };
    }
    const key = await createLicenceKey(product, storeId, user.name);
    await audit('product.key.created', { product: product.name, purpose: 'licence', key: key.kid, state: key.state, store: key.place || null }, { userId: user.id });
    refresh();
    return { ok: key.state === 'active' ? 'products.saved.keyActive' : 'products.saved.keyNext' };
  } catch (error) {
    return onpremFailure(error, 'products.error.keyStore');
  }
}

export async function activateKeyAction(id: string, keyId: string): Promise<FormResult> {
  const user = await requireFeature('products.keys');
  try {
    const product = await productOf(id);
    const key = await activateLicenceKey(id, keyId);
    await audit('product.key.activated', { product: product.name, key: key.kid }, { userId: user.id });
    refresh();
    return { ok: 'products.saved.keyActivated' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function retireKeyAction(id: string, keyId: string): Promise<FormResult> {
  const user = await requireFeature('products.keys');
  try {
    const product = await productOf(id);
    const key = await retireKey(product, keyId);
    await audit('product.key.retired', { product: product.name, purpose: key.purpose, key: key.kid }, { userId: user.id });
    refresh();
    return { ok: 'products.saved.keyRetired' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function addReleaseKeyAction(id: string, text: string): Promise<FormResult> {
  const user = await requireFeature('products.keys');
  if (typeof text !== 'string' || text.length > 10_000) return { error: 'products.error.publicKey' };
  if (looksPrivate(text)) return { error: 'products.error.privateKey' };
  try {
    const product = await productOf(id);
    const key = await addReleaseKey(id, text, user.name);
    await audit('product.key.added', { product: product.name, purpose: 'release', key: key.kid }, { userId: user.id });
    refresh();
    return { ok: 'products.saved.releaseKey' };
  } catch (error) {
    return onpremFailure(error, 'products.error.publicKey');
  }
}

export async function saveReleaseAction(productId: string, releaseId: string | null, input: z.input<typeof releaseInputSchema>): Promise<Failure | { ok: string; id: string }> {
  const user = await requireFeature('products.releases');
  const parsed = releaseInputSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const product = await productOf(productId);
    const release = await saveRelease(product, releaseId, parsed.data, user.name);
    await audit(releaseId ? 'product.release.updated' : 'product.release.created', { product: product.name, version: release.version, signed: release.keyId !== null }, { userId: user.id });
    refresh();
    return { ok: releaseId ? 'form.saved' : 'products.saved.release', id: release.id };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function moveReleaseAction(productId: string, releaseId: string, to: ReleaseState, reason: string): Promise<FormResult> {
  const user = await requireFeature('products.releases');
  if (!(RELEASE_STATES as readonly string[]).includes(to) || typeof reason !== 'string') return { error: 'form.error.invalid' };
  try {
    const product = await productOf(productId);
    const { release, from } = await moveRelease(productId, releaseId, to, reason);
    await audit('product.release.moved', { product: product.name, version: release.version, from, to, ...(release.withdrawnFor && to === 'withdrawn' ? { reason: release.withdrawnFor } : {}) }, { userId: user.id });
    if (to === 'pilot' || to === 'stable') after(() => announce(release, from).catch((error: unknown) => console.error('[wizmoni] release announcement:', error)));
    refresh();
    return { ok: `products.saved.${to}` };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export async function deleteReleaseAction(productId: string, releaseId: string): Promise<FormResult> {
  const user = await requireFeature('products.releases');
  try {
    const product = await productOf(productId);
    const release = await deleteRelease(productId, releaseId);
    await audit('product.release.deleted', { product: product.name, version: release.version }, { userId: user.id });
    refresh();
    return { ok: 'products.saved.releaseDeleted' };
  } catch (error) {
    return onpremFailure(error, 'products.error.save');
  }
}

export interface TellOutcome {
  sent: string[];
  failed: { customer: string; error: string }[];
}

export async function tellCustomersAction(productId: string, releaseId: string, installationIds: string[]): Promise<Failure | TellOutcome> {
  const user = await requireFeature('products.releases.tell');
  const ids = z.array(z.string().max(40)).min(1).max(200).safeParse(installationIds);
  if (!ids.success) return { error: 'form.error.invalid' };
  try {
    const release = await releaseOf(productId, releaseId);
    if (release.state === 'draft' || release.state === 'withdrawn') return { error: 'products.error.releaseMissing' };
    const accesses = await projectAccesses(user);
    const rows = await prisma.installation.findMany({ where: { id: { in: ids.data }, productId }, include: { product: true }, orderBy: { customer: 'asc' } });
    const outcome: TellOutcome = { sent: [], failed: [] };
    for (const installation of rows) {
      const access = accesses.get(installation.projectId);
      if (!access || !allows(access, 'onprem.mail')) continue;
      try {
        const mail = await sendCustomerMail(installation, 'release', release.version, releaseMessage(installation, release, await currentLicence(installation.id), await toolPlaces(installation)), user.name);
        await audit('onprem.mail.sent', { kind: 'release', about: release.version, recipients: mail.recipients.length, ok: mail.error === null }, { projectId: installation.projectId, userId: user.id });
        if (mail.error) outcome.failed.push({ customer: installation.customer, error: mail.error });
        else outcome.sent.push(installation.customer);
      } catch (error) {
        const failure = onpremFailure(error, 'onprem.error.mail');
        outcome.failed.push({ customer: installation.customer, error: failure.error });
      }
    }
    refresh();
    return outcome;
  } catch (error) {
    return onpremFailure(error, 'onprem.error.mail');
  }
}

export async function saveServerAddressAction(address: string): Promise<FormResult> {
  const user = await requireFeature('products.manage');
  if (typeof address !== 'string' || address.length > 300) return { error: 'products.error.address' };
  try {
    const saved = await saveServerAddress(address);
    await audit('onprem.address', { address: saved }, { userId: user.id });
    refresh();
    return { ok: 'form.saved' };
  } catch (error) {
    return onpremFailure(error, 'products.error.address');
  }
}
