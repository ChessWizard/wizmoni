import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Prisma, SecurityBlock, SecurityBlockPlace } from '@prisma/client';
import { codedParam } from '@/core/format/coded';
import type { BlockNote } from '@/core/proxies/blocking/model';
import type { ProxyConfig, ProxyEngine, ResourceKind } from '@/core/resources/kinds';
import { effectiveKind } from '@/core/resources/kinds';
import type { ListFormat } from '@/core/security/block-lists';
import { HAPROXY_LINE, LIST_MEDIA, hasProgram, listTag, listVersion, readTag, readerRemoval, readerSetup, renderList, traefikProvider } from '@/core/security/block-lists';
import type { ListReader, PlaceHealth, PlaceInput, PlaceName, PlaceNews, PlaceSetup, PlaceState } from '@/core/security/block-places';
import { PLACES_MAX, fought, isPlaceKind, nextTry, placeConfigOf, placeDue, placeHealth, placeInputSchema, placeNews, placeOfOldSettings, placeTitle, readPlaceConfig, readPlaceState, recentOnes } from '@/core/security/block-places';
import type { BlockStatus, PlaceKind } from '@/core/security/blocks';
import { OPEN_STATUSES, WANTED_STATUSES, isWanted, readTarget } from '@/core/security/blocks';
import { cloudOfConnection } from '@/core/providers/registry';
import type { CloudPlaceKind } from '@/core/security/cloud-places';
import { CLOUD_PLACES } from '@/core/security/cloud-places';
import { audit } from '@/services/audit/log';
import { serverSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { publicUrl } from '@/services/paths';
import { inBatches } from '@/services/webapps/read';
import type { PlaceChoice } from './places/choices';
import { placeChoices } from './places/choices';
import { driverOf } from './places/driver';
import type { PlaceDriver, PlaceLook } from './places/model';
import { PlaceError, problemOf } from './places/model';
import { patchSecuritySettings, securitySettings } from './scan';

const SAMPLES = ['203.0.113.7', '2001:db8::7'];
const READ_NOTED_MS = 60_000;
const AT_ONCE = 4;
const SAID_MAX = 2_000;
const TOLD_MAX = 300;
const SILENT: BlockNote = { key: 'security.place.healthHint.silent' };
const NEWS = {
  broken: { kind: 'blocking.failed', titleKey: 'notif.blocking.failed.title', bodyKey: 'notif.blocking.failed.body' },
  stuck: { kind: 'blocking.failed', titleKey: 'notif.blocking.failed.title', bodyKey: 'notif.blocking.failed.stuck' },
  works: { kind: 'blocking.restored', titleKey: 'notif.blocking.restored.title', bodyKey: 'notif.blocking.restored.body' },
} as const;

export class BlockError extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
    this.name = 'BlockError';
  }
}

export interface PlaceRow extends PlaceName {
  id: string;
  resourceId: string | null;
  engine: ProxyEngine | null;
  credentialId: string | null;
  reader: ListReader;
  byDefault: boolean;
  state: PlaceState;
  health: PlaceHealth;
  open: number;
  waiting: number;
  blocked: number;
  createdBy: string | null;
  createdAt: number;
}

const WITH_RESOURCE = { resource: { select: { name: true, kind: true, config: true } } } as const;
type PlaceRecord = Prisma.SecurityBlockPlaceGetPayload<{ include: typeof WITH_RESOURCE }>;

const memory = globalThis as typeof globalThis & { __wizmoniBlocks?: Map<string, Promise<unknown>> };
const queue = memory.__wizmoniBlocks ?? new Map<string, Promise<unknown>>();
memory.__wizmoniBlocks = queue;

function inTurn<T>(lane: string, work: () => Promise<T>): Promise<T> {
  const before = queue.get(lane) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(work);
  const settled = next.catch(() => undefined);
  queue.set(lane, settled);
  void settled.then(() => {
    if (queue.get(lane) === settled) queue.delete(lane);
  });
  return next;
}

interface Counts {
  open: number;
  waiting: number;
  blocked: number;
}

const NO_BLOCKS: Counts = { open: 0, waiting: 0, blocked: 0 };

async function countsOf(where: Prisma.SecurityBlockWhereInput): Promise<Map<string, Counts>> {
  const groups = await prisma.securityBlock.groupBy({ by: ['placeId', 'status'], where: { ...where, placeId: { not: null }, status: { in: [...OPEN_STATUSES] } }, _count: { _all: true } });
  const counts = new Map<string, Counts>();
  for (const group of groups) {
    const status = group.status as BlockStatus;
    const known = counts.get(group.placeId!) ?? NO_BLOCKS;
    const some = (matches: boolean) => (matches ? group._count._all : 0);
    counts.set(group.placeId!, { open: known.open + some(isWanted(status)), waiting: known.waiting + some(status !== 'ACTIVE'), blocked: known.blocked + some(status !== 'WAITING') });
  }
  return counts;
}

function placeRow(row: PlaceRecord, counts: Counts, now: number): PlaceRow {
  const kind: PlaceKind = isPlaceKind(row.kind) ? row.kind : 'proxy';
  const config = readPlaceConfig(row.config);
  const state = readPlaceState(row.state);
  return {
    id: row.id,
    kind,
    name: row.name,
    resourceId: row.resourceId,
    resourceName: row.resource?.name ?? null,
    engine: kind === 'proxy' ? ((row.resource?.config as Partial<ProxyConfig> | undefined)?.engine ?? null) : null,
    account: config.account,
    network: config.network,
    policy: config.policy,
    credentialId: config.credentialId,
    reader: config.reader,
    byDefault: row.byDefault,
    state,
    health: placeHealth({ kind, state, ...counts }, now),
    ...counts,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
  };
}

function oldPlaceId(projectId: string, setup: PlaceSetup): string {
  const parts = setup.kind === 'gcp_firewall' ? [setup.account, setup.network] : setup.kind === 'cloud_armor' ? [setup.account, setup.policy] : [];
  return `pl${createHash('sha256').update([projectId, setup.kind, ...parts].join('|')).digest('hex').slice(0, 23)}`;
}

/** Earlier versions kept one place in the settings and the rule on each block; both become places of their own, once. */
export async function adoptOldPlaces(projectId: string): Promise<void> {
  const [project, rows] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { securitySettings: true } }),
    prisma.securityBlock.findMany({ where: { projectId, placeId: null, status: 'ACTIVE', method: { in: ['gcp_firewall', 'cloud_armor'] } }, select: { id: true, method: true, target: true } }),
  ]);
  const stored = (project?.securitySettings as { blocking?: { method?: string } } | null)?.blocking;
  const chosen = placeOfOldSettings(stored);
  if (!chosen && !rows.length && stored?.method === undefined) return;
  const places = new Map<string, { setup: PlaceSetup; byDefault: boolean; blocks: string[] }>();
  if (chosen) places.set(oldPlaceId(projectId, chosen), { setup: chosen, byDefault: true, blocks: [] });
  for (const row of rows) {
    const setup = placeOfOldSettings({ method: row.method, ...readTarget(row.target) });
    if (!setup) continue;
    const id = oldPlaceId(projectId, setup);
    const place = places.get(id) ?? { setup, byDefault: false, blocks: [] };
    place.blocks.push(row.id);
    places.set(id, place);
  }
  for (const [id, { setup, byDefault, blocks }] of places) {
    const { target } = await driverOf({ id, kind: setup.kind, resourceId: null, config: placeConfigOf(setup) as Prisma.JsonObject });
    await prisma.securityBlockPlace.createMany({ data: [{ id, projectId, kind: setup.kind, config: placeConfigOf(setup) as Prisma.InputJsonObject, target, byDefault }], skipDuplicates: true });
    await prisma.securityBlock.updateMany({ where: { id: { in: blocks }, placeId: null }, data: { placeId: id } });
  }
  if (stored?.method !== undefined) await patchSecuritySettings(projectId, { blocking: (await securitySettings(projectId)).blocking });
}

export async function blockPlaces(projectId: string, now = Date.now()): Promise<PlaceRow[]> {
  await adoptOldPlaces(projectId);
  const [rows, counts] = await Promise.all([prisma.securityBlockPlace.findMany({ where: { projectId }, include: WITH_RESOURCE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), countsOf({ projectId })]);
  return rows.map((row) => placeRow(row, counts.get(row.id) ?? NO_BLOCKS, now));
}

export async function blockPlace(projectId: string, id: string, now = Date.now()): Promise<PlaceRow | null> {
  const row = await prisma.securityBlockPlace.findFirst({ where: { id, projectId }, include: WITH_RESOURCE });
  if (!row) return null;
  return placeRow(row, (await countsOf({ placeId: id })).get(id) ?? NO_BLOCKS, now);
}

type OpenBlock = Pick<SecurityBlock, 'id' | 'address' | 'status' | 'expiresAt' | 'removedBy' | 'placeId'>;

const OPEN_FIELDS = { id: true, address: true, status: true, expiresAt: true, removedBy: true, placeId: true } as const;

function sorted(rows: readonly OpenBlock[]): { wanted: string[]; gone: string[]; waiting: OpenBlock[]; ending: OpenBlock[] } {
  const wanted = [...new Set(rows.filter((row) => isWanted(row.status as BlockStatus)).map((row) => row.address))];
  const ending = rows.filter((row) => row.status === 'ENDING');
  return { wanted, gone: [...new Set(ending.map((row) => row.address))].filter((address) => !wanted.includes(address)), waiting: rows.filter((row) => row.status === 'WAITING'), ending };
}

async function settle(waiting: readonly OpenBlock[], ending: readonly OpenBlock[], now: number): Promise<void> {
  if (waiting.length) await prisma.securityBlock.updateMany({ where: { id: { in: waiting.map((row) => row.id) }, status: 'WAITING' }, data: { status: 'ACTIVE', appliedAt: new Date(now), error: null } });
  for (const [status, rows] of [
    ['REMOVED', ending.filter((row) => row.removedBy !== null)],
    ['EXPIRED', ending.filter((row) => row.removedBy === null)],
  ] as const) {
    if (rows.length) await prisma.securityBlock.updateMany({ where: { id: { in: rows.map((row) => row.id) }, status: 'ENDING' }, data: { status, removedAt: new Date(now), error: null } });
  }
}

async function saveState(id: string, state: PlaceState): Promise<void> {
  await prisma.securityBlockPlace.updateMany({ where: { id }, data: { state: state as unknown as Prisma.InputJsonObject } });
}

/** Saves only if nobody else has written in the meantime, which a server that reads its list may do at any moment. */
async function swapState(place: SecurityBlockPlace, state: PlaceState): Promise<boolean> {
  const { count } = await prisma.securityBlockPlace.updateMany({ where: { id: place.id, updatedAt: place.updatedAt }, data: { state: state as unknown as Prisma.InputJsonObject } });
  return count > 0;
}

function short(problem: BlockNote, most = SAID_MAX): BlockNote {
  return problem.params ? { ...problem, params: Object.fromEntries(Object.entries(problem.params).map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, most) : value])) } : problem;
}

async function announce(id: string, state: PlaceState, news: PlaceNews, open: number): Promise<void> {
  const place = await prisma.securityBlockPlace.findUnique({ where: { id }, include: { ...WITH_RESOURCE, project: { select: { slug: true } } } });
  if (!place || !isPlaceKind(place.kind)) return;
  const { account, network, policy } = readPlaceConfig(place.config);
  const { key, params } = short(state.problem ?? SILENT, TOLD_MAX);
  await notify({
    ...NEWS[news === 'works' || open ? news : 'stuck'],
    projectId: place.projectId,
    severity: 'WARN',
    params: {
      place: placeTitle({ kind: place.kind, name: place.name, resourceName: place.resource?.name ?? null, account, network, policy }, (method) => `msg:${method}`),
      count: open,
      ...(place.resource ? { resource: place.resource.name } : {}),
      ...(news === 'broken' ? { problem: codedParam(key, params) } : {}),
    },
    link: `/p/${place.project.slug}/security?tab=settings`,
    alert: `blocking-${id}`,
  });
}

/** Tells the people of the project that a place stopped or resumed its work, without holding up the blocking. */
function tell(id: string, state: PlaceState, news: PlaceNews, open: number): void {
  void announce(id, state, news, open).catch(() => undefined);
}

async function keepState(place: SecurityBlockPlace, state: PlaceState, rows: readonly OpenBlock[], now: number): Promise<PlaceState> {
  const own = rows.filter((row) => row.placeId === place.id);
  const open = own.filter((row) => isWanted(row.status as BlockStatus)).length;
  const news = isPlaceKind(place.kind) ? placeNews({ kind: place.kind, state, open, waiting: own.filter((row) => row.status !== 'ACTIVE').length }, now) : null;
  const next = news ? { ...state, told: news === 'broken' } : state;
  await saveState(place.id, next);
  if (news) tell(place.id, next, news, open);
  return next;
}

async function driverFor(place: SecurityBlockPlace): Promise<PlaceDriver> {
  const driver = await driverOf(place);
  if (driver.target && driver.target !== place.target) await prisma.securityBlockPlace.updateMany({ where: { id: place.id }, data: { target: driver.target } });
  return driver;
}

/** Brings a place in line with what is to be blocked there, looks whether it took, and notes how it went. */
export async function syncPlace(id: string, input: { force?: boolean; now?: number } = {}): Promise<PlaceState | null> {
  const place = await prisma.securityBlockPlace.findUnique({ where: { id } });
  if (!place) return null;
  if (place.kind === 'list') return readPlaceState(place.state);
  const driver = await driverFor(place);
  return inTurn(driver.target || id, async () => {
    const now = input.now ?? Date.now();
    const current = await prisma.securityBlockPlace.findUnique({ where: { id } });
    if (!current) return null;
    const state = readPlaceState(current.state);
    if (state.paused && !input.force) return state;
    const rows = await prisma.securityBlock.findMany({ where: { status: { in: [...OPEN_STATUSES] }, ...(driver.target ? { place: { target: driver.target } } : { placeId: id }) }, select: OPEN_FIELDS });
    const { wanted, gone, waiting, ending } = sorted(rows);
    try {
      if (wanted.length > driver.most) throw new PlaceError({ key: 'security.place.problem.full', params: { count: driver.most } });
      const applied = await driver.apply({ wanted, gone, force: input.force === true, now });
      if (applied.settled) await settle(waiting, ending, now);
      const undone = applied.changed && !input.force && !waiting.length && !ending.length && state.appliedAt !== null && state.problem === null && !state.pending;
      const putBack = input.force ? [] : recentOnes(undone ? [...state.putBack, now] : state.putBack, now);
      const paused = undone && fought(putBack, now);
      if (undone) await audit('security.block.restored', { place: current.name || id, kind: current.kind, addresses: wanted.length, paused }, { projectId: current.projectId });
      const next: PlaceState = {
        ...state,
        appliedAt: applied.settled ? now : state.appliedAt,
        checkedAt: now,
        count: wanted.length,
        problem: paused ? { key: 'security.place.problem.fought' } : null,
        notes: applied.notes,
        tries: 0,
        nextAt: null,
        pending: !applied.settled,
        putBack,
        paused,
      };
      return await keepState(current, next, rows, now);
    } catch (error) {
      const tries = state.tries + 1;
      const paused = error instanceof PlaceError && error.final;
      return keepState(current, { ...state, checkedAt: now, problem: short(problemOf(error)), tries, nextAt: paused ? null : nextTry(tries, now), pending: false, paused }, rows, now);
    }
  });
}

/** Ends what has run out: at once where nothing has to be taken away, and through its place everywhere else. */
async function expire(now: number): Promise<void> {
  const due = { status: { in: [...WANTED_STATUSES] }, expiresAt: { lte: new Date(now) } } satisfies Prisma.SecurityBlockWhereInput;
  await prisma.securityBlock.updateMany({ where: { ...due, placeId: null }, data: { status: 'EXPIRED', removedAt: new Date(now), error: null } });
  await prisma.securityBlock.updateMany({ where: { ...due, placeId: { not: null } }, data: { status: 'ENDING', removedBy: null } });
}

/** A list that no server reads any more blocks nobody new, and nothing here would fail because of it. */
async function noticeSilence(place: SecurityBlockPlace, counts: Counts, now: number): Promise<void> {
  const state = readPlaceState(place.state);
  if (placeNews({ kind: 'list', state, ...counts }, now) !== 'broken') return;
  if (await swapState(place, { ...state, told: true })) tell(place.id, state, 'broken', counts.open);
}

export async function blockTick(now = Date.now()): Promise<void> {
  const old = await prisma.securityBlock.findMany({ where: { placeId: null, status: 'ACTIVE', method: { in: ['gcp_firewall', 'cloud_armor'] } }, select: { projectId: true }, distinct: ['projectId'], take: 100 });
  for (const { projectId } of old) await adoptOldPlaces(projectId).catch(() => undefined);
  await expire(now);
  const [places, counts] = await Promise.all([prisma.securityBlockPlace.findMany(), countsOf({})]);
  for (const place of places) if (place.kind === 'list') await noticeSilence(place, counts.get(place.id) ?? NO_BLOCKS, now).catch(() => undefined);
  const due = places.filter((place) => isPlaceKind(place.kind) && placeDue({ kind: place.kind, state: readPlaceState(place.state), ...(counts.get(place.id) ?? NO_BLOCKS) }, now));
  await inBatches(due, AT_ONCE, (place) => syncPlace(place.id, { now }).catch(() => null));
}

async function checkedSetup(projectId: string, setup: PlaceSetup): Promise<void> {
  if (setup.kind === 'proxy') {
    const resource = await prisma.resource.findFirst({ where: { id: setup.resourceId, projectId }, select: { kind: true, config: true } });
    if (!resource || effectiveKind(resource.kind as ResourceKind, (resource.config as { memberKind?: string } | null)?.memberKind) !== 'proxy') throw new BlockError('security.place.error.resource');
  }
  if (setup.kind !== 'proxy' && setup.kind !== 'list') await checkedConnection(projectId, setup.kind, setup.credentialId);
}

async function checkedConnection(projectId: string, kind: CloudPlaceKind, credentialId: string | null): Promise<void> {
  if (!credentialId && CLOUD_PLACES[kind].cloud === 'gcp') return;
  const connection = credentialId ? await prisma.credential.findFirst({ where: { id: credentialId, projectId }, select: { kind: true } }) : null;
  if (!connection || cloudOfConnection(connection.kind) !== CLOUD_PLACES[kind].cloud) throw new BlockError('security.place.error.credential');
}

/** The networks, lists and policies an account of the project holds, for choosing one to block in. */
export async function cloudChoices(projectId: string, kind: CloudPlaceKind, credentialId: string | null, account: string): Promise<PlaceChoice[]> {
  await checkedConnection(projectId, kind, credentialId);
  return placeChoices(kind, credentialId, account);
}

async function openAddresses(projectId: string): Promise<SecurityBlock[]> {
  const rows = await prisma.securityBlock.findMany({ where: { projectId, status: { in: [...WANTED_STATUSES] } }, orderBy: { createdAt: 'desc' } });
  return [...new Map(rows.map((row) => [row.address, row])).values()];
}

export interface ProxyOption {
  id: string;
  name: string;
  engine: ProxyEngine;
}

/** The proxies of a project, for choosing one to block in. */
export async function proxyOptions(projectId: string): Promise<ProxyOption[]> {
  const rows = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, config: true }, orderBy: { name: 'asc' } });
  return rows
    .filter((row) => effectiveKind(row.kind as ResourceKind, (row.config as { memberKind?: string } | null)?.memberKind) === 'proxy')
    .map((row) => ({ id: row.id, name: row.name, engine: (row.config as Partial<ProxyConfig> | null)?.engine ?? 'other' }));
}

export interface PlacePreview {
  look: PlaceLook;
  sample: boolean;
  addresses: number;
  twice: string | null;
}

/** What a place would look like with the addresses blocked now, or with two made-up ones while there are none; nothing is changed. */
export async function previewPlace(projectId: string, setup: PlaceSetup): Promise<PlacePreview> {
  await checkedSetup(projectId, setup);
  const known = (await openAddresses(projectId)).map((row) => row.address);
  const driver = await driverOf({ id: '', kind: setup.kind, resourceId: setup.kind === 'proxy' ? setup.resourceId : null, config: placeConfigOf(setup) as Prisma.JsonObject });
  const twice = setup.kind === 'list' ? null : await prisma.securityBlockPlace.findFirst({ where: { projectId, target: driver.target }, select: { id: true } });
  let look: PlaceLook;
  try {
    look = await driver.look(known.length ? known : SAMPLES);
  } catch (error) {
    look = { where: [], problem: short(problemOf(error)), notes: [], changes: [], test: null, reload: null };
  }
  return { look, sample: !known.length, addresses: known.length, twice: twice?.id ?? null };
}

/** Blocks somewhere else too what is blocked already, with the same reason and the same end. */
async function copyOpen(projectId: string, placeId: string, kind: PlaceKind, by: string | null, now: number): Promise<number> {
  const rows = await openAddresses(projectId);
  if (!rows.length) return 0;
  const { count } = await prisma.securityBlock.createMany({
    data: rows.map((row) => ({ projectId, address: row.address, method: kind, target: {}, status: 'WAITING', reason: row.reason, attackId: row.attackId, origin: row.origin, createdBy: row.createdBy ?? by, createdAt: new Date(now), expiresAt: row.expiresAt, placeId })),
  });
  return count;
}

export async function addPlace(projectId: string, input: PlaceInput & { alsoNow?: boolean }, by: string | null, now = Date.now()): Promise<PlaceRow> {
  const { setup, name, byDefault } = placeInputSchema.parse(input);
  await checkedSetup(projectId, setup);
  if ((await prisma.securityBlockPlace.count({ where: { projectId } })) >= PLACES_MAX) throw new BlockError('security.place.error.most', { count: PLACES_MAX });
  const resourceId = setup.kind === 'proxy' ? setup.resourceId : null;
  const config = placeConfigOf(setup) as Prisma.InputJsonObject;
  const { target } = await driverOf({ id: '', kind: setup.kind, resourceId, config: config as Prisma.JsonObject });
  if (setup.kind !== 'list' && (await prisma.securityBlockPlace.findFirst({ where: { projectId, target }, select: { id: true } }))) throw new BlockError('security.place.error.twice');
  const row = await prisma.securityBlockPlace.create({ data: { projectId, kind: setup.kind, name, resourceId, config, target, byDefault, createdBy: by, createdAt: new Date(now) } });
  if (setup.kind === 'list') await prisma.securityBlockPlace.update({ where: { id: row.id }, data: { target: `list|${row.id}` } });
  if (input.alsoNow && (await copyOpen(projectId, row.id, setup.kind, by, now))) await syncPlace(row.id, { now });
  return (await blockPlace(projectId, row.id, now))!;
}

/** Changes what a place is called, whether it is chosen by itself, and how it is reached; another proxy, network or policy is a place of its own. */
export async function editPlace(projectId: string, id: string, input: PlaceInput): Promise<PlaceRow | null> {
  const { setup, name, byDefault } = placeInputSchema.parse(input);
  const place = await prisma.securityBlockPlace.findFirst({ where: { id, projectId } });
  if (!place) return null;
  await checkedSetup(projectId, setup);
  const resourceId = setup.kind === 'proxy' ? setup.resourceId : null;
  const before = readPlaceConfig(place.config);
  const config = { ...before, ...placeConfigOf(setup), key: before.key };
  if (setup.kind !== place.kind || resourceId !== place.resourceId || config.account !== before.account || config.network !== before.network || config.policy !== before.policy) throw new BlockError('security.place.error.other');
  await prisma.securityBlockPlace.update({ where: { id }, data: { name, byDefault, config: config as Prisma.InputJsonObject } });
  return blockPlace(projectId, id);
}

/** Takes the addresses out of a place and forgets it; `anyway` forgets it even when it cannot be reached, and says so. */
export async function removePlace(projectId: string, id: string, by: string | null, input: { anyway?: boolean; now?: number } = {}): Promise<{ cleared: boolean } | null> {
  const place = await prisma.securityBlockPlace.findFirst({ where: { id, projectId } });
  if (!place) return null;
  const now = input.now ?? Date.now();
  const driver = await driverFor(place);
  return inTurn(driver.target || id, async () => {
    const [own, others] = await Promise.all([
      prisma.securityBlock.findMany({ where: { placeId: id, status: { in: [...OPEN_STATUSES] } }, select: OPEN_FIELDS }),
      driver.target ? prisma.securityBlock.findMany({ where: { placeId: { not: id }, status: { in: [...WANTED_STATUSES] }, place: { target: driver.target } }, select: OPEN_FIELDS }) : Promise.resolve([]),
    ]);
    const { wanted } = sorted(others);
    const gone = [...new Set(own.map((row) => row.address))].filter((address) => !wanted.includes(address));
    let cleared = true;
    try {
      if (wanted.length) await driver.apply({ wanted, gone, force: false, now });
      else await driver.clear(gone, now);
    } catch (error) {
      if (!input.anyway) throw error instanceof PlaceError ? error : new PlaceError(problemOf(error));
      cleared = false;
    }
    await prisma.securityBlock.updateMany({ where: { placeId: id, status: { in: [...OPEN_STATUSES] } }, data: { status: 'REMOVED', removedAt: new Date(now), removedBy: by } });
    await prisma.securityBlockPlace.deleteMany({ where: { id, projectId } });
    return { cleared };
  });
}

/** Before a resource or a project goes, its proxies get their own lines back as far as they can be reached. */
export async function leavePlaces(where: { resourceId: string } | { projectId: string }, by: string | null): Promise<{ left: number }> {
  const places = await prisma.securityBlockPlace.findMany({ where, select: { id: true, projectId: true } });
  let left = 0;
  await inBatches(places, AT_ONCE, async (place) => {
    const removed = await removePlace(place.projectId, place.id, by, { anyway: true }).catch(() => null);
    if (!removed?.cleared) left += 1;
  });
  return { left };
}

function listKey(id: string, turn: number): string {
  return createHmac('sha256', serverSecret()).update(`security-block-list:${id}:${turn}`).digest('base64url');
}

function sameKey(expected: string, given: string): boolean {
  const [a, b] = [Buffer.from(expected), Buffer.from(given)];
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface ListAccess {
  reader: ListReader;
  url: string | null;
  setup: { lang: string; file: string; text: string }[];
  removal: string | null;
  read: PlaceState['read'];
}

/** The address a server reads the list from, and how it is set up there; whoever knows the address can read the list. */
export async function listAccess(projectId: string, id: string): Promise<ListAccess | null> {
  const place = await prisma.securityBlockPlace.findFirst({ where: { id, projectId, kind: 'list' } });
  if (!place) return null;
  const { reader, key } = readPlaceConfig(place.config);
  const at = (format: ListFormat, more = '') => {
    const url = publicUrl(`/api/security/blocked/${id}?key=${listKey(id, key)}&format=${format}${more}`);
    return url ? new URL(url).toString() : null;
  };
  const url = at(reader === 'traefik' ? 'traefik' : 'text');
  const setup: ListAccess['setup'] = [];
  if (url && hasProgram(reader)) {
    setup.push({ lang: 'bash', file: 'setup.sh', text: readerSetup(reader, at('text', '&confirm=1')!) });
    if (reader === 'haproxy') setup.push({ lang: 'haproxy', file: '/etc/haproxy/haproxy.cfg', text: `${HAPROXY_LINE}\n` });
  }
  if (url && reader === 'traefik') setup.push({ lang: 'yaml', file: 'traefik.yml', text: traefikProvider(url) });
  return { reader, url, setup, removal: hasProgram(reader) ? readerRemoval(reader) : null, read: readPlaceState(place.state).read };
}

export async function renewListKey(projectId: string, id: string): Promise<boolean> {
  const place = await prisma.securityBlockPlace.findFirst({ where: { id, projectId, kind: 'list' } });
  if (!place) return false;
  const config = readPlaceConfig(place.config);
  await prisma.securityBlockPlace.update({ where: { id }, data: { config: { ...config, key: config.key + 1 } as Prisma.InputJsonObject, state: { ...readPlaceState(place.state), read: null } as unknown as Prisma.InputJsonObject } });
  return true;
}

export interface ListAnswer {
  status: 200 | 304;
  tag: string;
  type: string;
  body: string;
}

/** Answers a server that asks for the list. What it holds counts as in place there: with `confirm` once it says that it has this very list, without it when it was given out. */
export async function readBlockedList(id: string, input: { key: string; format: ListFormat; confirm: boolean; seen: string | null; from: string | null }, now = Date.now()): Promise<ListAnswer | null> {
  const place = await prisma.securityBlockPlace.findFirst({ where: { id, kind: 'list' } });
  if (!place || !sameKey(listKey(id, readPlaceConfig(place.config).key), input.key)) return null;
  const rows = await prisma.securityBlock.findMany({ where: { placeId: id, status: { in: [...OPEN_STATUSES] } }, select: OPEN_FIELDS });
  const over = (row: OpenBlock) => row.status === 'ENDING' || (row.expiresAt !== null && row.expiresAt.getTime() <= now);
  const wanted = rows.filter((row) => !over(row));
  const addresses = [...new Set(wanted.map((row) => row.address))];
  const version = listVersion(addresses);
  const held = readTag(input.seen);
  if (!input.confirm || held === version) await settle(wanted.filter((row) => row.status === 'WAITING'), rows.filter((row) => row.status === 'ENDING'), now);
  const state = readPlaceState(place.state);
  const read = { at: now, from: input.from ?? '', version: input.confirm ? (held ?? '') : version };
  const known = state.read;
  const next: PlaceState = { ...state, read, checkedAt: now, count: addresses.length, appliedAt: read.version === version ? now : state.appliedAt, told: false };
  if (state.told) {
    if (await swapState(place, next)) tell(id, next, 'works', addresses.length);
  } else if (!known || known.from !== read.from || known.version !== read.version || known.at <= now - READ_NOTED_MS) await saveState(id, next);
  return { status: held === version ? 304 : 200, tag: listTag(input.format, version), type: LIST_MEDIA[input.format], body: held === version ? '' : renderList(input.format, addresses) };
}
