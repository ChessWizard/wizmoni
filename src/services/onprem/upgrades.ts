import type { Installation, Prisma, ProductRelease, Upgrade, UpgradeServer } from '@prisma/client';
import { can } from '@/core/onprem/access';
import type { Offer, ReleaseFacts, ReleaseState } from '@/core/onprem/release';
import { coversRelease, offerFor, offeredTo, upgradePath } from '@/core/onprem/release';
import { storedFacts } from '@/core/onprem/report';
import type { PlanInput, Progress, StepRecord, UpgradeKind, UpgradeState } from '@/core/onprem/upgrade';
import { OPEN_UPGRADES, STUCK_AFTER_MS, canMove, isOpenUpgrade, outcomeOf, turnOf, windowState, withStep } from '@/core/onprem/upgrade';
import { compareVersions, isNewer } from '@/core/onprem/version';
import { prisma } from '@/services/db/client';
import { digestOf, newToken } from './crypto';
import { OnpremError } from './errors';
import type { ConnectedServer, InstallationWithProduct } from './installations';
import { installationOf } from './installations';
import { currentLicence, entitlementFor } from './licences';
import { lockInstallation } from './locks';
import { factsOfRelease } from './releases';

export type UpgradeRow = Upgrade & { servers: UpgradeServer[] };

export function openUpgrade(installationId: string): Promise<UpgradeRow | null> {
  return prisma.upgrade.findFirst({ where: { installationId, state: { in: [...OPEN_UPGRADES] } }, orderBy: { createdAt: 'desc' }, include: { servers: true } });
}

export interface Standing {
  releases: ProductRelease[];
  facts: ReleaseFacts[];
  offer: Offer;
}

export async function standingOf(installation: Installation, version: string | null = installation.version, now = Date.now()): Promise<Standing> {
  const [releases, licence] = await Promise.all([prisma.productRelease.findMany({ where: { productId: installation.productId }, omit: { manifest: true, signature: true } }) as Promise<ProductRelease[]>, currentLicence(installation.id)]);
  const facts = releases.map(factsOfRelease);
  return { releases, facts, offer: offerFor(version, installation.channel, entitlementFor(licence, now), facts) };
}

async function targetFor(installation: InstallationWithProduct, from: string | null, version: string): Promise<ProductRelease> {
  const [release, rows, licence] = await Promise.all([
    prisma.productRelease.findUnique({ where: { productId_version: { productId: installation.productId, version } } }),
    prisma.productRelease.findMany({ where: { productId: installation.productId }, omit: { manifest: true, signature: true } }) as Promise<ProductRelease[]>,
    currentLicence(installation.id),
  ]);
  const facts = rows.map(factsOfRelease).filter((item) => offeredTo(installation.channel, item.state));
  if (!release || !facts.some((item) => item.version === version)) throw new OnpremError('onprem.error.versionOffered', version);
  if (!release.keyId) throw new OnpremError('onprem.error.versionUnsigned', version);
  const entitlement = entitlementFor(licence);
  if (!coversRelease(entitlement, release.releasedAt.getTime())) throw new OnpremError('onprem.error.versionLicence', version);
  if (from) {
    if (!isNewer(version, from)) throw new OnpremError('onprem.error.versionOlder', version);
    const path = upgradePath(from, version, facts, (item) => coversRelease(entitlement, item.releasedAt));
    if (!path) throw new OnpremError('onprem.error.versionPath', version);
    if (path.length > 1) throw new OnpremError('onprem.error.versionStop', path[0]);
  }
  return release;
}

export async function canGoBack(installation: InstallationWithProduct): Promise<string | null> {
  if (!installation.version) return null;
  const [release, servers] = await Promise.all([
    prisma.productRelease.findUnique({ where: { productId_version: { productId: installation.productId, version: installation.version } }, select: { reversible: true } }),
    prisma.installationServer.findMany({ where: { installationId: installation.id, revokedAt: null, lastSeenAt: { not: null } }, select: { connectedAt: true, facts: true } }),
  ]);
  if (!release?.reversible) return null;
  const connected = servers.filter((server) => server.connectedAt);
  const previous = new Set((connected.length ? connected : servers).map((server) => storedFacts(server.facts).previous));
  const [version] = [...previous];
  return previous.size === 1 && version && isNewer(installation.version, version) ? version : null;
}

export async function planUpgrade(projectId: string, kind: UpgradeKind, input: PlanInput, actor: string | null): Promise<{ upgrade: UpgradeRow; token: string | null; installation: InstallationWithProduct }> {
  const installation = await installationOf(projectId);
  if (!can(installation.access, 'managed') || installation.mode !== 'managed') throw new OnpremError('onprem.error.notManaged');
  if (input.startsAt + input.hours * 3_600_000 <= Date.now()) throw new OnpremError('onprem.error.windowPast');
  let releaseId: string | null = null;
  if (kind === 'rollback') {
    if ((await canGoBack(installation)) !== input.version) throw new OnpremError('onprem.error.noWayBack');
  } else {
    releaseId = (await targetFor(installation, installation.version, input.version)).id;
  }
  const servers = await prisma.installationServer.findMany({ where: { installationId: installation.id, connectedAt: { not: null } }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
  if (!servers.length) throw new OnpremError('onprem.error.noServers');
  const closed = servers.filter((server) => !server.managed);
  if (closed.length) throw new OnpremError('onprem.error.serverNotManaged', closed.map((server) => server.name).join(', '));
  const token = input.ask ? newToken('') : null;
  const now = new Date();
  const upgrade = await prisma.$transaction(async (tx) => {
    await lockInstallation(tx, installation.id);
    if (await tx.upgrade.count({ where: { installationId: installation.id, state: { in: [...OPEN_UPGRADES] } } })) throw new OnpremError('onprem.error.upgradeOpen');
    return tx.upgrade.create({
      data: {
        installationId: installation.id,
        releaseId,
        kind,
        mode: 'managed',
        fromVersion: installation.version,
        toVersion: input.version,
        state: input.ask ? 'planned' : 'approved',
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.startsAt + input.hours * 3_600_000),
        note: input.note,
        approvalHash: token ? digestOf(token) : null,
        askedAt: token ? now : null,
        approvedBy: input.ask ? null : input.approvedBy,
        approvedAt: input.ask ? null : now,
        createdBy: actor,
        servers: { create: servers.map((server, index) => ({ serverId: server.id, name: server.name, position: index })) },
      },
      include: { servers: true },
    });
  });
  return { upgrade, token, installation };
}

async function move(upgrade: Pick<Upgrade, 'id' | 'state'>, to: UpgradeState, data: Prisma.UpgradeUpdateManyMutationInput = {}): Promise<boolean> {
  if (!canMove(upgrade.state, to)) return false;
  const moved = await prisma.upgrade.updateMany({ where: { id: upgrade.id, state: upgrade.state }, data: { ...data, state: to } });
  return moved.count === 1;
}

export async function cancelUpgrade(projectId: string, id: string): Promise<Upgrade> {
  const installation = await installationOf(projectId);
  const upgrade = await prisma.upgrade.findFirst({ where: { id, installationId: installation.id } });
  if (!upgrade || !(await move(upgrade, 'cancelled', { endedAt: new Date() }))) throw new OnpremError('onprem.error.upgradeClosed');
  return upgrade;
}

export async function recordApproval(projectId: string, id: string, approvedBy: string): Promise<Upgrade> {
  const installation = await installationOf(projectId);
  const upgrade = await prisma.upgrade.findFirst({ where: { id, installationId: installation.id } });
  if (!approvedBy.trim()) throw new OnpremError('onprem.error.approvedBy');
  if (!upgrade || !(await move(upgrade, 'approved', { approvedBy: approvedBy.trim().slice(0, 120), approvedAt: new Date() }))) throw new OnpremError('onprem.error.upgradeClosed');
  return upgrade;
}

export async function renewApproval(projectId: string, id: string): Promise<{ upgrade: Upgrade & { release: ProductRelease | null }; token: string; installation: InstallationWithProduct }> {
  const installation = await installationOf(projectId);
  const token = newToken('');
  const moved = await prisma.upgrade.updateMany({ where: { id, installationId: installation.id, state: 'planned' }, data: { approvalHash: digestOf(token), askedAt: new Date() } });
  if (moved.count !== 1) throw new OnpremError('onprem.error.upgradeClosed');
  const upgrade = await prisma.upgrade.findUniqueOrThrow({ where: { id }, include: { release: true } });
  return { upgrade, token, installation };
}

export type Approval = Upgrade & { installation: InstallationWithProduct; release: ProductRelease | null };

export async function approvalFor(token: string): Promise<Approval | null> {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null;
  return prisma.upgrade.findUnique({ where: { approvalHash: digestOf(token) }, include: { installation: { include: { product: true } }, release: true } });
}

export async function decideApproval(approval: Approval, decision: 'approve' | 'decline', name: string, now = new Date()): Promise<boolean> {
  if (approval.endsAt && approval.endsAt <= now) return false;
  const by = name.trim().slice(0, 120);
  if (decision === 'approve') return move(approval, 'approved', { approvedBy: by, approvedAt: now });
  return move(approval, 'declined', { approvedBy: by, approvedAt: now, endedAt: now });
}

export interface Task {
  id: string;
  kind: UpgradeKind;
  version: string;
}

export async function taskFor(server: ConnectedServer, now = Date.now()): Promise<Task | null> {
  if (!server.managed || !can(server.installation.access, 'managed')) return null;
  const upgrade = await openUpgrade(server.installationId);
  if (!upgrade || upgrade.mode !== 'managed' || upgrade.state === 'planned') return null;
  const window = windowState({ startsAt: upgrade.startsAt?.getTime() ?? null, endsAt: upgrade.endsAt?.getTime() ?? null }, now);
  if (window === 'early' || (window === 'over' && upgrade.state !== 'running')) return null;
  if (upgrade.kind === 'upgrade') {
    const release = upgrade.releaseId ? await prisma.productRelease.findUnique({ where: { id: upgrade.releaseId }, select: { state: true } }) : null;
    if (!release || !offeredTo(server.installation.channel, release.state as ReleaseState)) return null;
  }
  const turn = turnOf(upgrade.servers);
  return turn?.serverId === server.id && turn.state === 'waiting' ? { id: upgrade.id, kind: upgrade.kind as UpgradeKind, version: upgrade.toVersion } : null;
}

export interface PlannedWindow {
  version: string;
  kind: UpgradeKind;
  startsAt: string;
  endsAt: string | null;
  approved: boolean;
}

export async function plannedFor(installationId: string): Promise<PlannedWindow | null> {
  const upgrade = await openUpgrade(installationId);
  if (!upgrade || upgrade.mode !== 'managed' || upgrade.state === 'running' || !upgrade.startsAt) return null;
  return { version: upgrade.toVersion, kind: upgrade.kind as UpgradeKind, startsAt: upgrade.startsAt.toISOString(), endsAt: upgrade.endsAt?.toISOString() ?? null, approved: upgrade.state === 'approved' };
}

export interface OpenRun {
  id: string | null;
  turn: boolean;
  waitFor: string | null;
  before: string[];
}

async function placeOf(upgrade: UpgradeRow, serverId: string): Promise<OpenRun> {
  const turn = turnOf(upgrade.servers);
  const mine = turn?.serverId === serverId;
  const own = upgrade.servers.find((server) => server.serverId === serverId);
  const earlier = upgrade.servers.filter((server) => own && server.serverId && server.position < own.position).map((server) => server.serverId as string);
  const rows = earlier.length ? await prisma.installationServer.findMany({ where: { id: { in: earlier } }, select: { role: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }) : [];
  return { id: upgrade.id, turn: mine, waitFor: mine ? null : (turn?.name ?? null), before: rows.map((row) => row.role) };
}

export async function openRun(server: ConnectedServer, kind: UpgradeKind, version: string): Promise<OpenRun> {
  const { installation } = server;
  const open = await openUpgrade(installation.id);
  if (open) {
    if (open.toVersion !== version || open.kind !== kind) throw new OnpremError('onprem.error.upgradeOpen', open.toVersion);
    if (open.state === 'planned') await move(open, 'approved', { approvedBy: server.name, approvedAt: new Date() });
    return placeOf(open, server.id);
  }
  const from = server.version;
  const release = kind === 'upgrade' ? await targetFor(installation, from, version) : await prisma.productRelease.findUnique({ where: { productId_version: { productId: installation.productId, version } } });
  const servers = await prisma.installationServer.findMany({ where: { installationId: installation.id, connectedAt: { not: null } }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
  const first = servers.find((item) => item.version !== version);
  if (first && first.id !== server.id) return { id: null, turn: false, waitFor: first.name, before: [] };
  const now = new Date();
  const upgrade = await prisma.$transaction(async (tx) => {
    await lockInstallation(tx, installation.id);
    if (await tx.upgrade.count({ where: { installationId: installation.id, state: { in: [...OPEN_UPGRADES] } } })) throw new OnpremError('onprem.error.upgradeOpen');
    return tx.upgrade.create({
      data: {
        installationId: installation.id,
        releaseId: release?.id ?? null,
        kind,
        mode: 'customer',
        fromVersion: from,
        toVersion: version,
        state: 'running',
        approvedBy: server.name,
        approvedAt: now,
        startedAt: now,
        touchedAt: now,
        servers: { create: servers.map((item, index) => ({ serverId: item.id, name: item.name, position: index, state: item.version === version ? 'done' : 'waiting' })) },
      },
      include: { servers: true },
    });
  });
  return placeOf(upgrade, server.id);
}

export type Finished = { upgrade: Upgrade; outcome: 'done' | 'failed' | 'rolledback' };

export async function recordProgress(server: ConnectedServer, id: string, progress: Progress, now = new Date()): Promise<{ finished: Finished | null }> {
  return prisma.$transaction(async (tx) => {
    await lockInstallation(tx, server.installationId);
    const upgrade = await tx.upgrade.findFirst({ where: { id, installationId: server.installationId }, include: { servers: true } });
    const lost = upgrade?.state === 'failed' && upgrade.error === 'silent';
    if (!upgrade || (!lost && (!isOpenUpgrade(upgrade.state) || upgrade.state === 'planned'))) throw new OnpremError('onprem.error.upgradeClosed');
    const row = upgrade.servers.find((item) => item.serverId === server.id);
    const turn = turnOf(upgrade.servers);
    if (!row || (row.state !== 'running' && turn?.serverId !== server.id)) throw new OnpremError('onprem.error.notYourTurn', turn?.name ?? null);
    const over = progress.state !== 'running';
    const steps = withStep((Array.isArray(row.steps) ? row.steps : []) as unknown as StepRecord[], progress, now.getTime());
    const changed = await tx.upgradeServer.update({
      where: { id: row.id },
      data: { state: progress.state, steps: steps as unknown as Prisma.InputJsonValue, startedAt: row.startedAt ?? now, endedAt: over ? now : null, error: over && progress.state !== 'done' ? (progress.reason ?? 'step') : null },
    });
    if (progress.state === 'done') await tx.installationServer.update({ where: { id: server.id }, data: { version: upgrade.toVersion, lastSeenAt: now } });
    const outcome = over ? outcomeOf(upgrade.servers.map((item) => (item.id === row.id ? changed : item))) : null;
    const saved = await tx.upgrade.update({
      where: { id: upgrade.id },
      data: { state: outcome ?? 'running', startedAt: upgrade.startedAt ?? now, touchedAt: now, endedAt: outcome ? now : null, error: outcome && outcome !== 'done' ? changed.error : null },
    });
    if (outcome === 'done') await tx.installation.update({ where: { id: server.installationId }, data: { version: upgrade.toVersion, versionAt: now, versionFrom: 'server' } });
    return { finished: outcome ? { upgrade: saved, outcome } : null };
  });
}

export async function closeOverdue(now = Date.now()): Promise<{ missed: Upgrade[]; lost: Upgrade[] }> {
  const [late, stuck] = await Promise.all([
    prisma.upgrade.findMany({ where: { state: { in: ['planned', 'approved'] }, endsAt: { lt: new Date(now) } }, take: 100 }),
    prisma.upgrade.findMany({ where: { state: 'running', touchedAt: { lt: new Date(now - STUCK_AFTER_MS) } }, take: 100 }),
  ]);
  const missed: Upgrade[] = [];
  const lost: Upgrade[] = [];
  for (const upgrade of late) if (await move(upgrade, 'missed', { endedAt: new Date(now) })) missed.push(upgrade);
  for (const upgrade of stuck) if (await move(upgrade, 'failed', { endedAt: new Date(now), error: 'silent' })) lost.push(upgrade);
  return { missed, lost };
}

export function historyOf(installationId: string, take = 30): Promise<UpgradeRow[]> {
  return prisma.upgrade.findMany({ where: { installationId }, orderBy: { createdAt: 'desc' }, take, include: { servers: { orderBy: { position: 'asc' } } } });
}

export function newestFirst<T extends { version: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => compareVersions(b.version, a.version));
}
