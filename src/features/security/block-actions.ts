'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { clientIp } from '@/core/dashboards/share';
import { describeError } from '@/core/format/errors';
import type { PlaceInput } from '@/core/security/block-places';
import type { PlaceKind } from '@/core/security/blocks';
import { PLACES_MAX, isPlaceKind, placeInputSchema, placeSetupSchema, placeTitle, readPlaceAccount } from '@/core/security/block-places';
import { BLOCK_ADDRESSES_MAX, BLOCK_HOURS_MAX, blockingSchema } from '@/core/security/blocks';
import { isCloudPlace } from '@/core/security/cloud-places';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { revalidatePath } from '@/services/panel/revalidate';
import type { ListAccess, PlacePreview, PlaceRow } from '@/services/security/block-places';
import { BlockError, addPlace, blockPlace, cloudChoices, editPlace, listAccess, previewPlace, removePlace, renewListKey, syncPlace } from '@/services/security/block-places';
import type { BlockProblem } from '@/services/security/blocks';
import { blockAddresses, extendBlocks, liftBlocks } from '@/services/security/blocks';
import type { PlaceChoice } from '@/services/security/places/choices';
import { PlaceError } from '@/services/security/places/model';
import { patchSecuritySettings } from '@/services/security/scan';
import { translateDynamic } from '@/shared/i18n/translate';
import type { ScanActionResult } from './scan-actions';

type Failure = { error: string; params?: Record<string, string | number> };

export type BlockActionResult = (Failure & { refused?: BlockProblem[] }) | { ok: string; params: Record<string, string | number>; refused: BlockProblem[]; places: PlaceRow[] };
export type PlaceActionResult = Failure | { ok: string; place: PlaceRow };
export type PreviewActionResult = Failure | { preview: PlacePreview };
export type ListActionResult = Failure | { access: ListAccess };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function failure(error: unknown): Failure {
  if (error instanceof BlockError) return { error: error.key, params: error.params };
  if (error instanceof PlaceError) return { error: error.problem.key, params: error.problem.params };
  if (error instanceof z.ZodError) return { error: error.issues[0]?.message ?? 'form.error.invalid' };
  return { error: describeError(error) };
}

const inEnglish = (place: PlaceRow) => placeTitle(place, (key) => translateDynamic('en', key, undefined, key));

const addressList = z.array(z.string().trim().min(2).max(60)).min(1, 'security.block.refusal.invalid').max(BLOCK_ADDRESSES_MAX, 'security.block.error.many');
const hoursField = z.number().int().min(0).max(BLOCK_HOURS_MAX);
const blockInputSchema = z.object({ addresses: addressList, hours: hoursField, reason: z.string().trim().max(500), attackId: z.string().max(60).nullable(), placeIds: z.array(z.string().max(60)).max(PLACES_MAX).nullable().default(null) });

export async function blockAction(projectId: string, input: unknown): Promise<BlockActionResult> {
  const user = await requireFeature('security.attacks.block', projectId);
  const parsed = blockInputSchema.safeParse(input);
  if (!parsed.success) return failure(parsed.error);
  const { addresses, hours, reason, attackId, placeIds } = parsed.data;
  try {
    const outcome = await blockAddresses(projectId, { addresses, hours, reason, attackId, placeIds, origin: 'user', by: user.name || user.email, own: clientIp(await headers()) });
    const done = [...outcome.added, ...outcome.extended];
    if (done.length) await audit('security.block.add', { addresses: done, hours, reason, attack: attackId, places: outcome.places.map(inEnglish) }, { projectId, userId: user.id });
    refresh();
    const [first] = outcome.refused;
    if (!done.length && first) return { error: first.key, params: first.params, refused: outcome.refused };
    return { ok: 'security.block.done', params: { count: done.length }, refused: outcome.refused, places: outcome.places };
  } catch (error) {
    return failure(error);
  }
}

const liftInputSchema = z.union([z.object({ addresses: z.array(z.string().max(60)).min(1).max(200) }), z.object({ ids: z.array(z.string().max(60)).min(1).max(500) })]);

export async function liftBlocksAction(projectId: string, input: z.input<typeof liftInputSchema>): Promise<ScanActionResult> {
  const user = await requireFeature('security.attacks.block', projectId);
  const parsed = liftInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    const outcome = await liftBlocks(projectId, parsed.data, user.name || user.email);
    if (!outcome.lifted.length) return { error: 'security.error.missing' };
    await audit('security.block.remove', { addresses: outcome.lifted, waiting: outcome.left.map((item) => item.address) }, { projectId, userId: user.id });
    refresh();
    return { ok: outcome.left.length ? 'security.block.lifting' : 'security.block.lifted' };
  } catch (error) {
    return failure(error);
  }
}

export async function extendBlocksAction(projectId: string, addresses: string[], hours: number): Promise<ScanActionResult> {
  const user = await requireFeature('security.attacks.block', projectId);
  const parsed = z.object({ addresses: addressList, hours: hoursField }).safeParse({ addresses, hours });
  if (!parsed.success) return failure(parsed.error);
  const changed = await extendBlocks(projectId, parsed.data.addresses, parsed.data.hours);
  if (!changed.length) return { error: 'security.error.missing' };
  await audit('security.block.extend', { addresses: changed, hours: parsed.data.hours }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.block.extended' };
}

/** Puts everything in place again at once, whatever stopped it before. */
export async function applyPlaceAction(projectId: string, placeId: string): Promise<PlaceActionResult> {
  const user = await requireFeature('security.attacks.block', projectId);
  if (!(await blockPlace(projectId, placeId))) return { error: 'security.error.missing' };
  try {
    await syncPlace(placeId, { force: true });
  } catch (error) {
    return failure(error);
  }
  const place = await blockPlace(projectId, placeId);
  if (!place) return { error: 'security.error.missing' };
  await audit('security.place.apply', { place: inEnglish(place), kind: place.kind, working: place.state.problem === null }, { projectId, userId: user.id });
  refresh();
  if (place.state.problem) return { error: place.state.problem.key, params: place.state.problem.params };
  return { ok: place.state.pending ? 'security.place.applying' : 'security.place.applied', place };
}

export async function previewPlaceAction(projectId: string, setup: unknown): Promise<PreviewActionResult> {
  await requireFeature('security.settings', projectId);
  const parsed = placeSetupSchema.safeParse(setup);
  if (!parsed.success) return failure(parsed.error);
  try {
    return { preview: await previewPlace(projectId, parsed.data) };
  } catch (error) {
    return failure(error);
  }
}

export async function placeChoicesAction(projectId: string, input: { kind: PlaceKind; credentialId: string | null; account: string }): Promise<Failure | { choices: PlaceChoice[] }> {
  await requireFeature('security.settings', projectId);
  if (!isPlaceKind(input.kind) || !isCloudPlace(input.kind)) return { error: 'form.error.invalid' };
  const account = readPlaceAccount(input.kind, input.account);
  if (!account) return { error: 'security.block.error.account' };
  try {
    return { choices: await cloudChoices(projectId, input.kind, typeof input.credentialId === 'string' ? input.credentialId : null, account) };
  } catch (error) {
    return failure(error);
  }
}

const savePlaceSchema = placeInputSchema.extend({ alsoNow: z.boolean().default(false) });

export async function savePlaceAction(projectId: string, placeId: string | null, input: PlaceInput & { alsoNow?: boolean }): Promise<PlaceActionResult> {
  const user = await requireFeature('security.settings', projectId);
  const parsed = savePlaceSchema.safeParse(input);
  if (!parsed.success) return failure(parsed.error);
  try {
    const place = placeId ? await editPlace(projectId, placeId, parsed.data) : await addPlace(projectId, parsed.data, user.name || user.email);
    if (!place) return { error: 'security.error.missing' };
    await audit(placeId ? 'security.place.edit' : 'security.place.add', { place: inEnglish(place), kind: place.kind, byDefault: place.byDefault, blockedNow: parsed.data.alsoNow }, { projectId, userId: user.id });
    refresh();
    return { ok: placeId ? 'security.settings.saved' : 'security.place.added', place };
  } catch (error) {
    return failure(error);
  }
}

export async function removePlaceAction(projectId: string, placeId: string, anyway: boolean): Promise<ScanActionResult> {
  const user = await requireFeature('security.settings', projectId);
  const place = await blockPlace(projectId, placeId);
  if (!place) return { error: 'security.error.missing' };
  try {
    const removed = await removePlace(projectId, placeId, user.name || user.email, { anyway });
    if (!removed) return { error: 'security.error.missing' };
    await audit('security.place.remove', { place: inEnglish(place), kind: place.kind, cleared: removed.cleared }, { projectId, userId: user.id });
    refresh();
    return { ok: place.kind === 'list' ? 'security.place.unlisted' : removed.cleared ? 'security.place.removed' : 'security.place.forgotten' };
  } catch (error) {
    return failure(error);
  }
}

export async function listAccessAction(projectId: string, placeId: string): Promise<ListActionResult> {
  await requireFeature('security.settings', projectId);
  const access = await listAccess(projectId, placeId);
  return access ? { access } : { error: 'security.error.missing' };
}

export async function renewListKeyAction(projectId: string, placeId: string): Promise<ListActionResult> {
  const user = await requireFeature('security.settings', projectId);
  const place = await blockPlace(projectId, placeId);
  if (!place || !(await renewListKey(projectId, placeId))) return { error: 'security.error.missing' };
  await audit('security.place.key', { place: inEnglish(place) }, { projectId, userId: user.id });
  refresh();
  return listAccessAction(projectId, placeId);
}

export async function saveBlockingAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.settings', projectId);
  const parsed = blockingSchema.safeParse(input);
  if (!parsed.success) return failure(parsed.error);
  await patchSecuritySettings(projectId, { blocking: parsed.data });
  await audit('security.blocking.settings', parsed.data, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.settings.saved' };
}
