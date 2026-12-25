import type { Installation, Licence, ProductRelease } from '@prisma/client';
import { can } from '@/core/onprem/access';
import { dayOf } from '@/core/onprem/dates';
import type { ServerReport } from '@/core/onprem/report';
import { coversRelease } from '@/core/onprem/release';
import { prisma } from '@/services/db/client';
import { spkiOf } from './crypto';
import { OnpremError } from './errors';
import type { ConnectedServer } from './installations';
import { redeemCode, takeReport } from './installations';
import { trustedKeys } from './keys';
import { currentLicence, entitlementFor, markDelivered } from './licences';
import { machineChanged } from './notices';
import type { RegistryLogin } from './registry';
import { registryLogin } from './registry';
import type { ReleaseFile } from './releases';
import { noteFor, releaseFile } from './releases';
import { placeFor } from './tool';
import type { PlannedWindow, Task } from './upgrades';
import { plannedFor, standingOf, taskFor } from './upgrades';

export const CHECK_EVERY_SECONDS = 300;

export interface WireKey {
  kid: string;
  spki: string;
}

export interface WireOffer {
  version: string | null;
  fresh: string | null;
  target: string | null;
  newest: string | null;
  blocked: string | null;
  kind: string | null;
  security: string | null;
  deadline: string | null;
  downtime: number | null;
  notes: string;
}

export interface CheckReply {
  installation: { id: string; customer: string; product: string; name: string; language: string; tool: string };
  server: { id: string; name: string; role: string; version: string | null };
  licence: { serial: string; token: string } | null;
  withdrawn: boolean;
  keys: { licence: WireKey[] };
  offer: WireOffer;
  task: Task | null;
  planned: PlannedWindow | null;
  status: string;
  every: number;
}

async function wireKeys(productId: string, purpose: 'licence' | 'release'): Promise<WireKey[]> {
  return (await trustedKeys(productId, purpose)).map((key) => ({ kid: key.kid, spki: spkiOf(key.publicKey) }));
}

async function offerFrom(installation: Installation, version: string | null): Promise<WireOffer> {
  const { offer, releases } = await standingOf(installation, version);
  const running = version ? undefined : releases.find((release) => release.version === installation.version && release.keyId);
  const fresh = running?.version ?? offer.fresh;
  const shown = releases.find((release) => release.version === (offer.next ?? fresh ?? offer.newest));
  return {
    version: offer.next,
    fresh,
    target: offer.target,
    newest: offer.newest,
    blocked: offer.blocked,
    kind: shown?.kind ?? null,
    security: offer.security,
    deadline: offer.deadline === null ? null : dayOf(offer.deadline),
    downtime: shown?.downtimeMin ?? null,
    notes: shown ? noteFor(shown.notes, installation.language) : '',
  };
}

function statusText(server: ConnectedServer, licence: Licence | null, offer: WireOffer, planned: PlannedWindow | null, now: Date): string {
  return JSON.stringify({
    version: server.version ?? server.installation.version,
    checkedAt: now.toISOString(),
    licence: licence ? { serial: licence.serial, expires: licence.expiresAt?.toISOString() ?? null, updatesUntil: licence.updatesUntil?.toISOString() ?? null, withdrawn: licence.state === 'withdrawn' } : null,
    release: offer.newest ? { version: offer.version, newest: offer.newest, kind: offer.kind, security: offer.security, deadline: offer.deadline, downtime: offer.downtime, blocked: offer.blocked, notes: offer.notes } : null,
    maintenance: planned,
  });
}

export async function replyTo(server: ConnectedServer, held: string | null, now = new Date()): Promise<CheckReply> {
  const { installation } = server;
  const [licence, keys, offer, task, planned, gone] = await Promise.all([
    currentLicence(installation.id),
    wireKeys(installation.productId, 'licence'),
    offerFrom(installation, server.version),
    taskFor(server),
    plannedFor(installation.id),
    held ? prisma.licence.findFirst({ where: { installationId: installation.id, serial: held, state: 'withdrawn' } }) : Promise.resolve(null),
  ]);
  const fresh = licence && licence.serial !== held ? licence : null;
  if (fresh) await markDelivered(fresh);
  return {
    installation: { id: installation.id, customer: installation.customer, product: installation.product.slug, name: installation.product.name, language: installation.language, tool: placeFor(installation).script },
    server: { id: server.id, name: server.name, role: server.role, version: server.version },
    licence: fresh ? { serial: fresh.serial, token: fresh.token } : null,
    withdrawn: !licence && gone !== null,
    keys: { licence: keys },
    offer,
    task,
    planned,
    status: statusText(server, licence ?? gone, offer, planned, now),
    every: CHECK_EVERY_SECONDS,
  };
}

export async function enrolServer(code: string, report: ServerReport, address: string | null, installationId: string | null = null): Promise<{ server: ConnectedServer; reply: CheckReply & { token: string; keys: { licence: WireKey[]; release: WireKey[] } } } | null> {
  const redeemed = await redeemCode(code, report, address, installationId);
  if (!redeemed) return null;
  const server = await reload(redeemed.server.id);
  const reply = await replyTo(server, null);
  return { server, reply: { ...reply, token: redeemed.token, keys: { licence: reply.keys.licence, release: await wireKeys(server.installation.productId, 'release') } } };
}

async function reload(id: string): Promise<ConnectedServer> {
  return prisma.installationServer.findUniqueOrThrow({ where: { id }, include: { installation: { include: { product: true } } } });
}

export async function checkIn(server: ConnectedServer, report: ServerReport, address: string | null): Promise<CheckReply> {
  if (!can(server.installation.access, 'reports')) throw new OnpremError('onprem.error.accessClosed');
  const moved = Boolean(report.machine && server.machine && report.machine !== server.machine);
  await takeReport(server, report, address);
  const fresh = await reload(server.id);
  if (moved) await machineChanged(fresh.installation, fresh.name);
  return replyTo(fresh, report.licence);
}

export async function releaseForServer(server: ConnectedServer, version: string): Promise<ProductRelease> {
  const { installation } = server;
  if (!can(installation.access, 'releases')) throw new OnpremError('onprem.error.accessClosed');
  const release = await prisma.productRelease.findUnique({ where: { productId_version: { productId: installation.productId, version } } });
  const offered = release && (release.state === 'stable' || (release.state === 'pilot' && installation.channel === 'pilot'));
  if (!release || !offered) throw new OnpremError('onprem.error.versionOffered', version);
  const licence = await currentLicence(installation.id);
  if (!coversRelease(entitlementFor(licence), release.releasedAt.getTime())) throw new OnpremError('onprem.error.versionLicence', version);
  return release;
}

export async function fileForServer(server: ConnectedServer, version: string, name: ReleaseFile): Promise<Uint8Array<ArrayBuffer> | null> {
  return releaseFile(await releaseForServer(server, version), name);
}

export async function loginForServer(server: ConnectedServer): Promise<RegistryLogin | null> {
  const { installation } = server;
  if (!can(installation.access, 'images')) throw new OnpremError('onprem.error.accessClosed');
  if (!entitlementFor(await currentLicence(installation.id)).valid) throw new OnpremError('onprem.error.licenceNeeded');
  return registryLogin(installation.product);
}

export async function licenceForServer(server: ConnectedServer): Promise<{ serial: string; token: string }> {
  if (!can(server.installation.access, 'licence')) throw new OnpremError('onprem.error.accessClosed');
  const licence = await currentLicence(server.installationId);
  if (!licence) throw new OnpremError('onprem.error.licenceMissing');
  await markDelivered(licence);
  return { serial: licence.serial, token: licence.token };
}
