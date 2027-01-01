import { z } from 'zod';
import { AWS_REGION } from '../aws/places';
import { AZURE_ID } from '../azure/places';
import { readLeniently } from '../format/stored';
import type { BlockStatus, PlaceKind } from './blocks';
import { BLOCK_STATUSES, PLACE_KINDS, gcpAccount, gcpName } from './blocks';
import type { CloudPlaceKind } from './cloud-places';
import { CLOUD_PLACES, NETWORK_ACL, cloudPlaceName, isCloudPlace, isNsgId, isWafPolicyId, readWebAcl } from './cloud-places';

export const LIST_READERS = ['nginx', 'haproxy', 'apache', 'firewall', 'traefik', 'other'] as const;
export type ListReader = (typeof LIST_READERS)[number];

export const PLACES_MAX = 20;
export const VERIFY_MS = 5 * 60_000;
export const UNREAD_MS = 10 * 60_000;
export const FOUGHT_AFTER = 3;
export const TOLD_AFTER = 3;
const FOUGHT_WITHIN_MS = 30 * 60_000;
const RETRY_MINUTES = [1, 2, 5, 10, 20, 40, 60] as const;

const name = z.string().trim().max(80, 'security.place.error.name').default('');
const byDefault = z.boolean().default(true);
const credentialId = z.string().max(60).nullable().default(null);
const connection = z.string().min(1, 'security.place.error.credential').max(60);
const region = z.string().trim().regex(AWS_REGION, 'security.block.error.account');
const subscription = z.string().trim().regex(AZURE_ID, 'security.block.error.account');
const cloudId = (fits: (id: string) => boolean) => z.string().trim().max(500).refine(fits, 'security.block.error.cloudId');

export const placeSetupSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('proxy'), resourceId: z.string().min(1, 'security.place.error.resource').max(60) }),
  z.object({ kind: z.literal('list'), reader: z.enum(LIST_READERS).default('other') }),
  z.object({ kind: z.literal('gcp_firewall'), credentialId, account: gcpAccount, network: gcpName }),
  z.object({ kind: z.literal('cloud_armor'), credentialId, account: gcpAccount, policy: gcpName }),
  z.object({ kind: z.literal('aws_waf'), credentialId: connection, account: region, policy: cloudId((id) => readWebAcl(id) !== null) }),
  z.object({ kind: z.literal('aws_acl'), credentialId: connection, account: region, network: z.string().trim().regex(NETWORK_ACL, 'security.block.error.cloudId') }),
  z.object({ kind: z.literal('azure_waf'), credentialId: connection, account: subscription, policy: cloudId(isWafPolicyId) }),
  z.object({ kind: z.literal('azure_nsg'), credentialId: connection, account: subscription, network: cloudId(isNsgId) }),
]);
export type PlaceSetup = z.output<typeof placeSetupSchema>;

const ACCOUNTS = { gcp: gcpAccount, aws: region, azure: subscription };

export function readPlaceAccount(kind: CloudPlaceKind, value: string): string | null {
  return ACCOUNTS[CLOUD_PLACES[kind].cloud].safeParse(value).data ?? null;
}

export const placeInputSchema = z.object({ setup: placeSetupSchema, name, byDefault });
export type PlaceInput = z.input<typeof placeInputSchema>;

const configSchema = z.object({
  credentialId,
  account: z.string().default(''),
  network: z.string().default(''),
  policy: z.string().default(''),
  reader: z.enum(LIST_READERS).default('other'),
  key: z.number().int().min(1).default(1),
});
export type PlaceConfig = z.output<typeof configSchema>;

export function readPlaceConfig(value: unknown): PlaceConfig {
  return readLeniently(configSchema, value);
}

export function placeConfigOf(setup: PlaceSetup): Partial<PlaceConfig> {
  switch (setup.kind) {
    case 'list':
      return { reader: setup.reader, key: 1 };
    case 'proxy':
      return {};
    default:
      return { credentialId: setup.credentialId, account: setup.account, ...('network' in setup ? { network: setup.network } : { policy: setup.policy }) };
  }
}

const noteSchema = z.object({
  key: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  code: z.object({ lang: z.string(), file: z.string(), text: z.string() }).optional(),
});
export type PlaceNote = z.output<typeof noteSchema>;

const placeStateSchema = z.object({
  appliedAt: z.number().nullable().default(null),
  checkedAt: z.number().nullable().default(null),
  count: z.number().int().default(0),
  problem: noteSchema.nullable().default(null),
  notes: z.array(noteSchema).default([]),
  tries: z.number().int().default(0),
  nextAt: z.number().nullable().default(null),
  putBack: z.array(z.number()).default([]),
  paused: z.boolean().default(false),
  pending: z.boolean().default(false),
  read: z.object({ at: z.number(), from: z.string(), version: z.string() }).nullable().default(null),
  told: z.boolean().default(false),
});
export type PlaceState = z.output<typeof placeStateSchema>;

export function readPlaceState(value: unknown): PlaceState {
  return readLeniently(placeStateSchema, value);
}

export function isPlaceKind(value: unknown): value is PlaceKind {
  return (PLACE_KINDS as readonly unknown[]).includes(value);
}

export interface PlaceName {
  kind: PlaceKind;
  name: string;
  resourceName: string | null;
  account: string;
  network: string;
  policy: string;
}

/** What a place is called: the name it was given, or what it stands for. */
export function placeTitle(place: PlaceName, say: (key: 'security.block.method.list' | 'security.block.method.proxy') => string): string {
  if (place.name) return place.name;
  if (place.kind === 'proxy') return place.resourceName ?? say('security.block.method.proxy');
  if (place.kind === 'list') return say('security.block.method.list');
  return isCloudPlace(place.kind) ? cloudPlaceName(place.kind, place.account, place[CLOUD_PLACES[place.kind].field]) : '';
}

export function nextTry(tries: number, now: number): number {
  return now + RETRY_MINUTES[Math.min(Math.max(tries, 1), RETRY_MINUTES.length) - 1] * 60_000;
}

/** Whether something else keeps undoing what wizmoni writes, so that writing it again would only go on forever. */
export function fought(putBack: readonly number[], now: number): boolean {
  return putBack.filter((at) => at > now - FOUGHT_WITHIN_MS).length >= FOUGHT_AFTER;
}

export function recentOnes(putBack: readonly number[], now: number): number[] {
  return putBack.filter((at) => at > now - FOUGHT_WITHIN_MS).slice(-FOUGHT_AFTER * 2);
}

export const PLACE_HEALTHS = ['failing', 'paused', 'waiting', 'unread', 'silent', 'working', 'idle'] as const;
export type PlaceHealth = (typeof PLACE_HEALTHS)[number];

export function inTrouble(health: PlaceHealth | undefined): boolean {
  return health === 'failing' || health === 'paused' || health === 'unread' || health === 'silent';
}

export const BLOCK_STANDINGS = [...BLOCK_STATUSES, 'partly', 'stuck', 'unsure'] as const;
export type BlockStanding = (typeof BLOCK_STANDINGS)[number];

/** What can be said about a block: a place that does not work lets the address through, and one left alone may have lost it. */
export function blockStanding(status: BlockStatus, health: PlaceHealth | undefined): BlockStanding {
  if (status === 'WAITING' && inTrouble(health)) return 'stuck';
  return status === 'ACTIVE' && health === 'paused' ? 'unsure' : status;
}

/** What can be said about an address that is blocked in several places at once. */
export function addressStanding(standings: readonly BlockStanding[]): BlockStanding {
  const has = (standing: BlockStanding) => standings.includes(standing);
  if (has('ACTIVE') && (has('WAITING') || has('stuck'))) return 'partly';
  return (['stuck', 'WAITING', 'ACTIVE', 'unsure', 'ENDING'] as const).find(has) ?? standings[0];
}

export interface PlaceStanding {
  kind: PlaceKind;
  state: PlaceState;
  open: number;
  waiting: number;
}

export function placeHealth(place: PlaceStanding, now: number): PlaceHealth {
  const { state } = place;
  if (state.paused) return 'paused';
  if (state.problem) return 'failing';
  if (place.kind === 'list') {
    if (!state.read) return 'unread';
    if (state.read.at < now - UNREAD_MS) return 'silent';
  }
  if (place.waiting) return 'waiting';
  return place.open ? 'working' : 'idle';
}

export type PlaceNews = 'broken' | 'works';

/** What there is to tell about a place: that it no longer does what is asked of it, once that is no passing trouble, and later that it does again. */
export function placeNews(place: PlaceStanding, now: number): PlaceNews | null {
  const { state } = place;
  const health = placeHealth(place, now);
  if (state.told) return inTrouble(health) || state.pending ? null : 'works';
  if (!place.open && !place.waiting) return null;
  return health === 'paused' || health === 'silent' || (health === 'failing' && state.tries >= TOLD_AFTER) ? 'broken' : null;
}

export function placeDue(place: PlaceStanding, now: number): boolean {
  const { state } = place;
  if (place.kind === 'list' || state.paused) return false;
  if (state.nextAt !== null) return state.nextAt <= now;
  if (place.waiting || state.pending) return true;
  return place.open > 0 && (state.checkedAt ?? 0) <= now - VERIFY_MS;
}

const oldBlockingSchema = z.object({
  method: z.enum(['gcp_firewall', 'cloud_armor']),
  credentialId: z.string().nullable().default(null),
  account: z.string().min(1),
  network: z.string().default('default'),
  policy: z.string().default(''),
});

/** The one place earlier versions kept in the settings of a project, as a place of its own. */
export function placeOfOldSettings(value: unknown): PlaceSetup | null {
  const parsed = oldBlockingSchema.safeParse(value);
  if (!parsed.success) return null;
  const { method, account, network, policy } = parsed.data;
  const setup = placeSetupSchema.safeParse(method === 'gcp_firewall' ? { kind: method, credentialId: parsed.data.credentialId, account, network } : { kind: method, credentialId: parsed.data.credentialId, account, policy });
  return setup.success ? setup.data : null;
}
