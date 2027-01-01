import type { Prisma, SecurityBlock } from '@prisma/client';
import type { BlockMethod, BlockOrigin, BlockStatus, BlockingSettings } from '@/core/security/blocks';
import { OPEN_STATUSES, WANTED_STATUSES, isOpen } from '@/core/security/blocks';
import { blockRefusal, plainAddress } from '@/core/security/block-refusal';
import type { SecuritySettings } from '@/core/security/settings';
import { prisma } from '@/services/db/client';
import type { PlaceRow } from './block-places';
import { BlockError, blockPlaces, syncPlace } from './block-places';
import { securitySettings } from './scan';

const HOUR = 3_600_000;

export interface BlockRow {
  id: string;
  address: string;
  method: BlockMethod;
  placeId: string | null;
  status: BlockStatus;
  reason: string;
  attackId: string | null;
  origin: BlockOrigin;
  createdBy: string | null;
  createdAt: number;
  appliedAt: number | null;
  expiresAt: number | null;
  removedAt: number | null;
  removedBy: string | null;
  error: string | null;
}

export function blockRow(row: SecurityBlock): BlockRow {
  return {
    id: row.id,
    address: row.address,
    method: row.method as BlockMethod,
    placeId: row.placeId,
    status: row.status as BlockStatus,
    reason: row.reason,
    attackId: row.attackId,
    origin: row.origin as BlockOrigin,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    appliedAt: row.appliedAt?.getTime() ?? null,
    expiresAt: row.expiresAt?.getTime() ?? null,
    removedAt: row.removedAt?.getTime() ?? null,
    removedBy: row.removedBy,
    error: row.error,
  };
}

export interface BlockProblem {
  address: string;
  key: string;
  params: Record<string, string | number>;
}

export interface PlannedBlock {
  address: string;
  refusal: BlockProblem | null;
  known: BlockRow[];
}

export interface BlockPlan {
  settings: BlockingSettings;
  places: PlaceRow[];
  blocks: PlannedBlock[];
}

/** Where addresses go: the places named, or without any named those chosen for everything. */
function chosenPlaces(places: readonly PlaceRow[], ids: readonly string[] | null | undefined): PlaceRow[] {
  return ids ? places.filter((place) => ids.includes(place.id)) : places.filter((place) => place.byDefault);
}

interface Ground {
  settings: SecuritySettings;
  places: PlaceRow[];
}

async function groundOf(projectId: string, placeIds: readonly string[] | null | undefined): Promise<Ground> {
  const [settings, places] = await Promise.all([securitySettings(projectId), blockPlaces(projectId)]);
  return { settings, places: chosenPlaces(places, placeIds) };
}

function plannedBlocks({ settings, places }: Ground, addresses: readonly string[], open: readonly SecurityBlock[], own: string | null | undefined): PlannedBlock[] {
  const seen = new Set<string>();
  const blocks: PlannedBlock[] = [];
  for (const given of addresses) {
    const { refusal, front } = blockRefusal(given, { allow: settings.watch.allow, own });
    const address = plainAddress(given);
    if (seen.has(address)) continue;
    seen.add(address);
    const known = open.filter((row) => row.address === address).map(blockRow);
    const everywhere = places.length ? places.every((place) => known.some((row) => row.placeId === place.id)) : known.some((row) => row.placeId === null);
    const key = refusal ?? (everywhere ? 'already' : null);
    blocks.push({ address, known, refusal: key ? { address, key: `security.block.refusal.${key}`, params: { address, ...(front ? { front } : {}) } } : null });
  }
  return blocks;
}

function wantedRows(db: Prisma.TransactionClient, projectId: string): Promise<SecurityBlock[]> {
  return db.securityBlock.findMany({ where: { projectId, status: { in: [...WANTED_STATUSES] } } });
}

/** What blocking addresses would come to: where they go, which of them must not be blocked and which are already. */
export async function planBlocks(projectId: string, addresses: readonly string[], input: { placeIds?: readonly string[] | null; own?: string | null } = {}): Promise<BlockPlan> {
  const ground = await groundOf(projectId, input.placeIds);
  return { settings: ground.settings.blocking, places: ground.places, blocks: plannedBlocks(ground, addresses, await wantedRows(prisma, projectId), input.own) };
}

export interface BlockRequest {
  addresses: readonly string[];
  hours?: number | null;
  reason: string;
  attackId?: string | null;
  origin: BlockOrigin;
  by: string | null;
  placeIds?: readonly string[] | null;
  own?: string | null;
  about?: (address: string) => { reason: string; attackId: string | null } | undefined;
}

export interface BlockOutcome {
  blocks: BlockRow[];
  added: string[];
  extended: string[];
  refused: BlockProblem[];
  places: PlaceRow[];
}

function endOf(hours: number, now: number): Date | null {
  return hours > 0 ? new Date(now + hours * HOUR) : null;
}

function later(a: Date | null, b: number | null): boolean {
  return b !== null && (a === null || a.getTime() > b);
}

type Recorded = Pick<BlockOutcome, 'added' | 'extended' | 'refused'>;

/** Decides about every address and writes it down in one go, one request of a project after another, so that nothing is blocked twice and no limit is passed. */
async function record(db: Prisma.TransactionClient, projectId: string, input: BlockRequest, ground: Ground, now: number): Promise<Recorded> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`security-blocks:${projectId}`}))`;
  const { settings, places } = ground;
  const blocks = plannedBlocks(ground, input.addresses, await wantedRows(db, projectId), input.own);
  const expiresAt = endOf(input.hours ?? settings.blocking.hours, now);
  const recent = input.origin === 'user' ? [] : await db.securityBlock.findMany({ where: { projectId, origin: { not: 'user' }, createdAt: { gte: new Date(now - HOUR) } }, select: { address: true }, distinct: ['address'] });
  let room = input.origin === 'user' ? Number.POSITIVE_INFINITY : settings.blocking.perHour - recent.length;
  const out: Recorded = { added: [], extended: [], refused: [] };
  const fresh: PlannedBlock[] = [];
  for (const block of blocks) {
    if (block.refusal && !block.refusal.key.endsWith('.already')) out.refused.push(block.refusal);
    else if (block.refusal) {
      const standing = block.known.filter((row) => (places.length ? places.some((place) => place.id === row.placeId) : row.placeId === null));
      const longer = standing.filter((row) => later(expiresAt, row.expiresAt)).map((row) => row.id);
      if (longer.length) {
        await db.securityBlock.updateMany({ where: { id: { in: longer } }, data: { expiresAt } });
        out.extended.push(block.address);
      } else out.refused.push(block.refusal);
    } else if (room <= 0) out.refused.push({ address: block.address, key: 'security.block.refusal.tooMany', params: { address: block.address, count: settings.blocking.perHour } });
    else {
      room -= 1;
      fresh.push(block);
      out.added.push(block.address);
    }
  }
  if (!fresh.length) return out;
  const why = new Map(fresh.map(({ address }) => [address, input.about?.(address) ?? { reason: input.reason, attackId: input.attackId ?? null }]));
  const named = [...new Set([...why.values()].flatMap((item) => item.attackId ?? []))];
  const attacks = new Set(named.length ? (await db.securityAttack.findMany({ where: { id: { in: named }, projectId }, select: { id: true } })).map((attack) => attack.id) : []);
  const rows = fresh.flatMap(({ address, known }): Prisma.SecurityBlockCreateManyInput[] => {
    const { reason, attackId } = why.get(address)!;
    const row = { projectId, address, target: {}, reason: reason.slice(0, 500), attackId: attackId && attacks.has(attackId) ? attackId : null, origin: input.origin, createdBy: input.by, createdAt: new Date(now), expiresAt };
    if (!places.length) return [{ ...row, method: 'manual', status: 'ACTIVE', appliedAt: new Date(now) }];
    return places.filter((place) => !known.some((item) => item.placeId === place.id)).map((place) => ({ ...row, method: place.kind, status: 'WAITING', placeId: place.id }));
  });
  await db.securityBlock.createMany({ data: rows });
  return out;
}

/** Blocks addresses in every chosen place at once and comes back when the places have taken them, or have said why not. */
export async function blockAddresses(projectId: string, input: BlockRequest, now = Date.now()): Promise<BlockOutcome> {
  const ground = await groundOf(projectId, input.placeIds);
  if (input.placeIds?.length && !ground.places.length) throw new BlockError('security.block.error.place');
  const { added, extended, refused } = await prisma.$transaction((tx) => record(tx, projectId, input, ground, now), { timeout: 20_000, maxWait: 10_000 });
  if (added.length) await Promise.all(ground.places.map((place) => syncPlace(place.id, { now }).catch(() => null)));
  const touched = [...added, ...extended];
  const [blocks, places] = await Promise.all([
    touched.length ? prisma.securityBlock.findMany({ where: { projectId, address: { in: touched }, status: { in: [...OPEN_STATUSES] } }, orderBy: { createdAt: 'desc' } }) : Promise.resolve([]),
    blockPlaces(projectId, now),
  ]);
  const ids = new Set(ground.places.map((place) => place.id));
  return { blocks: blocks.map(blockRow), added, extended, refused, places: places.filter((place) => ids.has(place.id)) };
}

export interface LiftOutcome {
  lifted: string[];
  left: { address: string; placeId: string }[];
}

/** Lets addresses through again, everywhere or in one place; where a place cannot be reached the block is taken out as soon as it can be. */
export async function liftBlocks(projectId: string, input: { addresses?: readonly string[]; ids?: readonly string[] }, by: string | null, now = Date.now()): Promise<LiftOutcome> {
  const which = input.ids ? { id: { in: [...input.ids] } } : { address: { in: [...(input.addresses ?? [])] } };
  const rows = await prisma.securityBlock.findMany({ where: { projectId, ...which, status: { in: [...OPEN_STATUSES] } }, select: { id: true, address: true, placeId: true } });
  if (!rows.length) return { lifted: [], left: [] };
  const who = by ?? '';
  const ids = rows.map((row) => row.id);
  await prisma.securityBlock.updateMany({ where: { id: { in: ids }, placeId: null, status: { in: [...OPEN_STATUSES] } }, data: { status: 'REMOVED', removedAt: new Date(now), removedBy: who, error: null } });
  await prisma.securityBlock.updateMany({ where: { id: { in: ids }, placeId: { not: null }, status: { in: [...OPEN_STATUSES] } }, data: { status: 'ENDING', removedBy: who } });
  const places = [...new Set(rows.flatMap((row) => (row.placeId ? [row.placeId] : [])))];
  await Promise.all(places.map((place) => syncPlace(place, { now }).catch(() => null)));
  const still = await prisma.securityBlock.findMany({ where: { id: { in: ids }, status: 'ENDING', placeId: { not: null } }, select: { address: true, placeId: true } });
  return { lifted: [...new Set(rows.map((row) => row.address))], left: still.map((row) => ({ address: row.address, placeId: row.placeId! })) };
}

/** Moves the end of blocks to that many hours from now, or takes the end away. */
export async function extendBlocks(projectId: string, addresses: readonly string[], hours: number, now = Date.now()): Promise<string[]> {
  const where = { projectId, address: { in: [...addresses] }, status: { in: [...WANTED_STATUSES] } };
  const rows = await prisma.securityBlock.findMany({ where, select: { address: true } });
  if (rows.length) await prisma.securityBlock.updateMany({ where, data: { expiresAt: endOf(hours, now) } });
  return [...new Set(rows.map((row) => row.address))];
}

export async function listBlocks(projectId: string, input: { attackId?: string; addresses?: readonly string[]; limit?: number } = {}): Promise<BlockRow[]> {
  const which = [...(input.attackId ? [{ attackId: input.attackId }] : []), ...(input.addresses?.length ? [{ address: { in: [...input.addresses] }, status: { in: [...OPEN_STATUSES] } }] : [])];
  const rows = await prisma.securityBlock.findMany({ where: { projectId, ...(which.length ? { OR: which } : {}) }, orderBy: [{ createdAt: 'desc' }], take: input.limit ?? 200 });
  return rows.map(blockRow).sort((a, b) => Number(isOpen(b.status)) - Number(isOpen(a.status)) || b.createdAt - a.createdAt);
}

/** How many addresses are blocked or about to be, each counted once however many places hold it. */
export async function blockedCount(projectId: string): Promise<number> {
  const rows = await prisma.securityBlock.findMany({ where: { projectId, status: { in: [...WANTED_STATUSES] } }, select: { address: true }, distinct: ['address'] });
  return rows.length;
}
