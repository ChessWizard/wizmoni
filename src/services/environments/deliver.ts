import type { EnvBinding, EnvEntry } from '@prisma/client';
import type { EntryKind, EntryType, TargetKind } from '@/core/environments/model';
import { gitlabMaskable, nameProblem, pendingChanges, placementNotes, planOptions, planTarget, restartsRuntime } from '@/core/environments/plan';
import type { DeliveredFact, NameProblem, Placement, PlannedChange, TargetPlan, WantedValue } from '@/core/environments/plan';
import { guessType } from '@/core/environments/classify';
import { prisma } from '@/services/db/client';
import { EnvError, envFailure } from './errors';
import { adapterFor } from './targets';
import type { OutValue, RemoteState, TargetRow } from './targets';
import type { HeldValue } from './values';
import { currentValues, writeValues } from './values';

const BUSY_MS = 5 * 60_000;

const TARGET_INCLUDE = {
  environment: { include: { store: true, project: { select: { slug: true } } } },
  repository: { include: { credential: true } },
  resource: true,
} as const;

export async function targetRow(id: string): Promise<TargetRow> {
  const row = await prisma.envTarget.findUnique({ where: { id }, include: TARGET_INCLUDE });
  if (!row) throw new EnvError('env.error.targetMissing');
  return row;
}

export function takes(target: { takesAll: boolean; picked: string[]; secrets: boolean }, entry: { key: string; kind: string; version: number }): boolean {
  if (entry.version === 0 || (entry.kind === 'secret' && !target.secrets)) return false;
  return target.takesAll || target.picked.includes(entry.key);
}

export function wantedOf(entry: Pick<EnvEntry, 'id' | 'key' | 'kind' | 'version' | 'print'>): WantedValue {
  return { name: entry.key, entryId: entry.id, kind: entry.kind as EntryKind, version: entry.version, print: entry.print };
}

export function deliveredOf(binding: Pick<EnvBinding, 'name' | 'kind' | 'print' | 'version' | 'at' | 'reference'>): DeliveredFact {
  return { name: binding.name, kind: binding.kind as EntryKind, print: binding.print, version: binding.version, at: binding.at?.getTime() ?? null, reference: binding.reference };
}

export interface PlanNote {
  name: string;
  notes: (Placement | NameProblem)[];
  blocked: boolean;
}

export interface TargetPreview extends TargetPlan {
  exists: boolean;
  warnings: string[];
  shadowed: string[];
  notes: PlanNote[];
  restarts: boolean;
}

interface Prepared {
  row: TargetRow;
  held: HeldValue[];
  remote: RemoteState;
  preview: TargetPreview;
}

function notesFor(row: TargetRow, held: readonly HeldValue[]): PlanNote[] {
  const config = (row.config ?? {}) as { secretMode?: string; format?: string };
  return held.flatMap(({ entry, value }) => {
    const problem = nameProblem(entry.key, row.kind as TargetKind);
    const notes = placementNotes({ type: entry.type as EntryType, kind: entry.kind as EntryKind, multiline: /[\r\n]/.test(value), maskable: gitlabMaskable(value) }, { kind: row.kind as TargetKind, plainSecrets: config.secretMode === 'plain', format: config.format });
    if (!problem && !notes.length) return [];
    return [{ name: entry.key, notes: problem ? [problem, ...notes] : notes, blocked: problem !== null || notes.includes('fileMultiline') }];
  });
}

async function prepare(row: TargetRow): Promise<Prepared> {
  const [entries, bindings, remote] = await Promise.all([
    prisma.envEntry.findMany({ where: { environmentId: row.environmentId }, orderBy: { key: 'asc' } }),
    prisma.envBinding.findMany({ where: { targetId: row.id } }),
    adapterFor(row.kind).read(row),
  ]);
  const held = await currentValues(row.environment, entries.filter((entry) => takes(row, entry)));
  const plan = planTarget(held.map((item) => wantedOf(item.entry)), remote.values, bindings.map(deliveredOf), planOptions({ kind: row.kind as TargetKind, prune: row.prune }));
  const notes = notesFor(row, held);
  return {
    row,
    held,
    remote,
    preview: { ...plan, exists: remote.exists, warnings: remote.warnings, shadowed: remote.shadowed ?? [], notes, restarts: restartsRuntime(row.kind as TargetKind) && pendingChanges(plan).length > 0 },
  };
}

function driftOf(plan: TargetPlan): { name: string; action: string; reason: string | null }[] {
  return plan.changes.filter((change) => change.reason === 'outside' || (change.action === 'add' && change.from !== null)).map((change) => ({ name: change.name, action: change.action, reason: change.reason }));
}

export async function checkTarget(id: string): Promise<TargetPreview> {
  const row = await targetRow(id);
  try {
    const { preview } = await prepare(row);
    await prisma.envTarget.update({ where: { id }, data: { checkedAt: new Date(), drift: driftOf(preview), error: null, ...(row.status === 'failed' ? { status: 'ready' } : {}) } });
    return preview;
  } catch (error) {
    const failure = envFailure(error, 'env.error.read');
    await prisma.envTarget.update({ where: { id }, data: { checkedAt: new Date(), error: failure.detail ? `${failure.key}|${failure.detail}` : failure.key, status: 'failed' } }).catch(() => undefined);
    throw new EnvError(failure.key, failure.detail);
  }
}

function outputs(held: readonly HeldValue[], changes: readonly PlannedChange[]): OutValue[] {
  const wanted = new Set(changes.filter((change) => change.action === 'add' || change.action === 'change').map((change) => change.entryId));
  return held.filter(({ entry }) => wanted.has(entry.id)).map(({ entry, value, reference }) => ({ name: entry.key, kind: entry.kind as EntryKind, type: entry.type as EntryType, value, reference }));
}

export interface DeliveryResult {
  id: string | null;
  changes: { name: string; kind: EntryKind; action: string; version: number | null }[];
  warnings: string[];
  detail: Record<string, unknown>;
}

async function claim(id: string, now: Date): Promise<void> {
  const taken = await prisma.envTarget.updateMany({ where: { id, OR: [{ busyUntil: null }, { busyUntil: { lt: now } }] }, data: { busyUntil: new Date(now.getTime() + BUSY_MS) } });
  if (!taken.count) throw new EnvError('env.error.busy');
}

export async function validateDelivery(id: string): Promise<{ preview: TargetPreview; warnings: string[]; detail: Record<string, unknown> }> {
  const { row, held, preview } = await prepare(await targetRow(id));
  const pending = pendingChanges(preview);
  const blocked = new Set(preview.notes.filter((note) => note.blocked).map((note) => note.name));
  if (!pending.length || pending.some((change) => blocked.has(change.name))) return { preview, warnings: [], detail: {} };
  const outcome = await adapterFor(row.kind).apply(row, { set: outputs(held, pending), remove: pending.filter((change) => change.action === 'remove').map((change) => ({ name: change.name, kind: change.kind })), dryRun: true });
  return { preview, warnings: outcome.warnings, detail: outcome.detail };
}

export async function deliverTarget(id: string, actor: string | null): Promise<DeliveryResult> {
  const now = new Date();
  await claim(id, now);
  let deliveryId: string | null = null;
  try {
    const { row, held, preview } = await prepare(await targetRow(id));
    const pending = pendingChanges(preview);
    const blocked = preview.notes.filter((note) => note.blocked && pending.some((change) => change.name === note.name));
    if (blocked.length) throw new EnvError('env.error.names', blocked.map((note) => note.name).join(', '));
    const listed = pending.map((change) => ({ name: change.name, kind: change.kind, action: change.action, version: change.version }));
    const same = preview.changes.filter((change) => change.action === 'same');
    if (!pending.length) {
      await settle(row.id, held, same, [], new Map(), now);
      return { id: null, changes: [], warnings: preview.warnings, detail: {} };
    }
    const delivery = await prisma.envDelivery.create({ data: { projectId: row.projectId, environmentId: row.environmentId, targetId: row.id, status: 'RUNNING', changes: listed, actor, startedAt: now } });
    deliveryId = delivery.id;
    const outcome = await adapterFor(row.kind).apply(row, { set: outputs(held, pending), remove: pending.filter((change) => change.action === 'remove').map((change) => ({ name: change.name, kind: change.kind })), dryRun: false });
    const at = new Date();
    await settle(row.id, held, [...same, ...pending.filter((change) => change.action !== 'remove')], pending.filter((change) => change.action === 'remove').map((change) => change.name), outcome.references ?? new Map(), at);
    await prisma.envDelivery.update({ where: { id: delivery.id }, data: { status: 'SUCCEEDED', detail: outcome.detail as object, endedAt: at } });
    return { id: delivery.id, changes: listed, warnings: [...preview.warnings, ...outcome.warnings], detail: outcome.detail };
  } catch (error) {
    const failure = envFailure(error, 'env.error.deliver');
    const text = failure.detail ? `${failure.key}|${failure.detail}` : failure.key;
    if (deliveryId) await prisma.envDelivery.update({ where: { id: deliveryId }, data: { status: 'FAILED', error: text, endedAt: new Date() } }).catch(() => undefined);
    await prisma.envTarget.updateMany({ where: { id }, data: { status: 'failed', error: text } });
    throw new EnvError(failure.key, failure.detail);
  } finally {
    await prisma.envTarget.updateMany({ where: { id }, data: { busyUntil: null } });
  }
}

async function settle(targetId: string, held: readonly HeldValue[], kept: readonly PlannedChange[], removed: readonly string[], references: ReadonlyMap<string, string>, at: Date): Promise<void> {
  const byEntry = new Map(held.map((item) => [item.entry.id, item.entry]));
  await prisma.$transaction(async (tx) => {
    if (removed.length) await tx.envBinding.deleteMany({ where: { targetId, name: { in: [...removed] } } });
    for (const change of kept) {
      const entry = change.entryId ? byEntry.get(change.entryId) : undefined;
      if (!entry) continue;
      const reference = references.get(change.name);
      const data = { entryId: entry.id, kind: entry.kind, version: entry.version, print: entry.print, at, ...(reference ? { reference } : change.action === 'same' ? {} : { reference: null }) };
      await tx.envBinding.upsert({ where: { targetId_name: { targetId, name: change.name } }, create: { targetId, name: change.name, ...data }, update: data });
    }
    await tx.envTarget.update({ where: { id: targetId }, data: { status: 'ready', error: null, drift: [], checkedAt: at, deliveredAt: at } });
  });
}

export interface FoundValue {
  name: string;
  kind: EntryKind;
  type: EntryType;
  readable: boolean;
  known: boolean;
}

export async function foundValues(id: string): Promise<FoundValue[]> {
  const row = await targetRow(id);
  const [remote, entries] = await Promise.all([adapterFor(row.kind).read(row), prisma.envEntry.findMany({ where: { environmentId: row.environmentId }, select: { key: true } })]);
  const known = new Set(entries.map((entry) => entry.key));
  return remote.values.map((item) => {
    const type = item.value === null ? 'token' : guessType(item.name, item.value);
    return { name: item.name, kind: type === 'config' ? 'variable' : 'secret', type, readable: item.value !== null, known: known.has(item.name) };
  });
}

export async function adoptValues(id: string, picks: readonly { name: string; type: EntryType }[], actor: string | null): Promise<string[]> {
  const row = await targetRow(id);
  const remote = await adapterFor(row.kind).read(row);
  const byName = new Map(remote.values.map((item) => [item.name, item]));
  const usable = picks.filter((pick) => typeof byName.get(pick.name)?.value === 'string' && nameProblem(pick.name, 'env_file') === null);
  const taken = new Set((await prisma.envEntry.findMany({ where: { environmentId: row.environmentId, key: { in: usable.map((pick) => pick.name) } }, select: { key: true } })).map((entry) => entry.key));
  const fresh = usable.filter((pick) => !taken.has(pick.name) && (row.secrets || pick.type === 'config'));
  if (!fresh.length) return [];
  const entries = await prisma.$transaction(fresh.map((pick) => prisma.envEntry.create({ data: { projectId: row.projectId, environmentId: row.environmentId, key: pick.name, kind: pick.type === 'config' ? 'variable' : 'secret', type: pick.type } })));
  const written = await writeValues(row.environment, entries.map((entry) => ({ entry, value: byName.get(entry.key)?.value ?? '' })), actor);
  const at = new Date();
  await prisma.$transaction(async (tx) => {
    for (const entry of written) {
      const data = { entryId: entry.id, kind: entry.kind, version: entry.version, print: entry.print, at };
      await tx.envBinding.upsert({ where: { targetId_name: { targetId: id, name: entry.key } }, create: { targetId: id, name: entry.key, ...data }, update: data });
    }
    await tx.envTarget.update({ where: { id }, data: { deliveredAt: row.deliveredAt ?? at, checkedAt: at, ...(row.takesAll ? {} : { picked: [...new Set([...row.picked, ...written.map((entry) => entry.key)])] }) } });
  });
  return written.map((entry) => entry.key);
}
