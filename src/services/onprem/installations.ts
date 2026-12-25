import type { Installation, InstallationServer, Product, Project } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { can, modeFor } from '@/core/onprem/access';
import type { InstallationInput, ServerInput } from '@/core/onprem/model';
import { CODE_LENGTH, SERVER_PREFIX, normaliseCode, versionOrNull } from '@/core/onprem/model';
import type { ServerReport } from '@/core/onprem/report';
import { factsOf, parseReportFile, storedFacts } from '@/core/onprem/report';
import type { PlaceSettings } from '@/core/onprem/tool';
import type { UpgradeOrigin } from '@/core/onprem/upgrade';
import { OPEN_UPGRADES } from '@/core/onprem/upgrade';
import { isNewer, lowestVersion } from '@/core/onprem/version';
import { projectHas } from '@/core/projects/traits';
import { prisma } from '@/services/db/client';
import { closeInstallation, endLink } from '@/services/remote/links';
import { digestOf, newCode, newToken } from './crypto';
import { OnpremError } from './errors';
import { markInstalled } from './licences';

export type InstallationWithProduct = Installation & { product: Product };

export async function installationOf(projectId: string): Promise<InstallationWithProduct> {
  const row = await prisma.installation.findUnique({ where: { projectId }, include: { product: true } });
  if (!row) throw new OnpremError('onprem.error.missing');
  return row;
}

async function serverOf(installationId: string, id: string): Promise<InstallationServer> {
  const row = await prisma.installationServer.findFirst({ where: { id, installationId } });
  if (!row) throw new OnpremError('onprem.error.serverMissing');
  return row;
}

function fields(input: InstallationInput) {
  return {
    customer: input.customer,
    contacts: input.contacts as unknown as Prisma.InputJsonValue,
    language: input.language,
    access: input.access,
    mode: modeFor(input.access, input.mode),
    channel: input.channel,
    autoMail: input.autoMail,
    notes: input.notes,
  };
}

export async function setUpInstallation(project: Pick<Project, 'id' | 'environment'>, input: InstallationInput, actor: string | null): Promise<Installation> {
  if (!projectHas(project.environment, 'installation')) throw new OnpremError('onprem.error.projectType');
  const [product, existing] = await Promise.all([
    prisma.product.findUnique({ where: { id: input.productId }, select: { id: true } }),
    prisma.installation.findUnique({ where: { projectId: project.id }, select: { id: true } }),
  ]);
  if (!product) throw new OnpremError('onprem.error.product');
  if (existing) throw new OnpremError('onprem.error.exists');
  const version = versionOrNull(input.version);
  return prisma.installation.create({ data: { projectId: project.id, productId: product.id, ...fields(input), version, versionAt: version ? new Date() : null, versionFrom: version ? 'typed' : null, createdBy: actor } });
}

export async function updateInstallation(projectId: string, input: InstallationInput): Promise<Installation> {
  const row = await installationOf(projectId);
  if (row.productId !== input.productId) {
    const licences = await prisma.licence.count({ where: { installationId: row.id } });
    if (licences) throw new OnpremError('onprem.error.productFixed');
    if (!(await prisma.product.findUnique({ where: { id: input.productId }, select: { id: true } }))) throw new OnpremError('onprem.error.product');
  }
  const saved = await prisma.installation.update({ where: { id: row.id }, data: { ...fields(input), productId: input.productId } });
  if (!can(saved.access, 'remote')) await closeInstallation(row.id);
  return saved;
}

export async function saveOwnPlace(projectId: string, place: PlaceSettings | null): Promise<Installation> {
  const row = await installationOf(projectId);
  return prisma.installation.update({ where: { id: row.id }, data: { place: place ? { ...place } : Prisma.DbNull } });
}

export async function removeInstallation(projectId: string): Promise<Installation> {
  const row = await installationOf(projectId);
  await closeInstallation(row.id);
  return prisma.installation.delete({ where: { id: row.id } });
}

export async function recordVersion(installation: Pick<Installation, 'id' | 'version' | 'productId'>, version: string, origin: Extract<UpgradeOrigin, 'typed' | 'reported' | 'bundle'>, actor: string | null, at = new Date()): Promise<boolean> {
  if (installation.version === version) return false;
  const release = await prisma.productRelease.findUnique({ where: { productId_version: { productId: installation.productId, version } }, select: { id: true } });
  await prisma.$transaction([
    prisma.installation.update({ where: { id: installation.id }, data: { version, versionAt: at, versionFrom: origin === 'reported' ? 'server' : origin } }),
    prisma.upgrade.create({
      data: {
        installationId: installation.id,
        releaseId: release?.id ?? null,
        kind: installation.version && isNewer(installation.version, version) ? 'rollback' : 'upgrade',
        mode: origin,
        fromVersion: installation.version,
        toVersion: version,
        state: 'done',
        createdBy: actor,
        createdAt: at,
        startedAt: at,
        endedAt: at,
      },
    }),
  ]);
  return true;
}

export async function syncVersion(installationId: string, origin: 'typed' | 'reported' | 'bundle' = 'reported', actor: string | null = null): Promise<string | null> {
  const installation = await prisma.installation.findUnique({ where: { id: installationId }, include: { servers: { select: { version: true } } } });
  if (!installation) return null;
  const lowest = lowestVersion(installation.servers.flatMap((server) => (server.version ? [server.version] : [])));
  if (!lowest || lowest === installation.version) return installation.version;
  const open = await prisma.upgrade.count({ where: { installationId, state: { in: [...OPEN_UPGRADES] }, startedAt: { not: null } } });
  if (open) return installation.version;
  await recordVersion(installation, lowest, origin, actor);
  return lowest;
}

export async function addServer(projectId: string, input: ServerInput, actor: string | null = null): Promise<InstallationServer> {
  const installation = await installationOf(projectId);
  if (await prisma.installationServer.findFirst({ where: { installationId: installation.id, name: input.name }, select: { id: true } })) throw new OnpremError('onprem.error.serverTwice');
  const server = await prisma.installationServer.create({ data: { installationId: installation.id, name: input.name, role: input.role, position: input.position, version: versionOrNull(input.version) } });
  await syncVersion(installation.id, 'typed', actor);
  return server;
}

export async function updateServer(projectId: string, id: string, input: ServerInput, actor: string | null = null): Promise<InstallationServer> {
  const installation = await installationOf(projectId);
  const server = await serverOf(installation.id, id);
  if (await prisma.installationServer.findFirst({ where: { installationId: installation.id, name: input.name, id: { not: id } }, select: { id: true } })) throw new OnpremError('onprem.error.serverTwice');
  const version = server.connectedAt ? server.version : versionOrNull(input.version);
  const facts = version === server.version ? {} : { facts: { ...storedFacts(server.facts), previous: null } as unknown as Prisma.InputJsonValue };
  const saved = await prisma.installationServer.update({ where: { id }, data: { name: input.name, role: input.role, position: input.position, version, ...facts } });
  await syncVersion(installation.id, 'typed', actor);
  return saved;
}

export async function removeServer(projectId: string, id: string): Promise<InstallationServer> {
  const installation = await installationOf(projectId);
  await serverOf(installation.id, id);
  await endLink(id, null);
  return prisma.installationServer.delete({ where: { id } });
}

export async function openConnection(projectId: string, id: string, hours: number): Promise<{ code: string; server: InstallationServer; expiresAt: Date }> {
  const installation = await installationOf(projectId);
  await serverOf(installation.id, id);
  const code = newCode();
  const expiresAt = new Date(Date.now() + hours * 3_600_000);
  const server = await prisma.installationServer.update({ where: { id }, data: { codeHash: digestOf(code), codeExpiresAt: expiresAt } });
  return { code, server, expiresAt };
}

export async function closeConnection(projectId: string, id: string): Promise<InstallationServer> {
  const installation = await installationOf(projectId);
  await serverOf(installation.id, id);
  await endLink(id, null);
  return prisma.installationServer.update({ where: { id }, data: { tokenHash: null, prefix: null, codeHash: null, codeExpiresAt: null, connectedAt: null, revokedAt: new Date(), managed: false } });
}

export type ConnectedServer = InstallationServer & { installation: InstallationWithProduct };

export async function redeemCode(input: string, report: ServerReport, address: string | null, installationId: string | null = null, now = new Date()): Promise<{ server: ConnectedServer; token: string } | null> {
  const code = normaliseCode(input);
  if (code.length !== CODE_LENGTH) return null;
  const valid = { codeHash: digestOf(code), codeExpiresAt: { gt: now } };
  if (installationId && (await prisma.installationServer.count({ where: { ...valid, installationId: { not: installationId } } }))) throw new OnpremError('onprem.error.codeOther');
  const token = newToken(SERVER_PREFIX);
  const claimed = await prisma.installationServer.updateMany({
    where: valid,
    data: { codeHash: null, codeExpiresAt: null, tokenHash: digestOf(token), prefix: token.slice(0, SERVER_PREFIX.length + 6), connectedAt: now, revokedAt: null },
  });
  if (claimed.count !== 1) return null;
  const server = await prisma.installationServer.findUniqueOrThrow({ where: { tokenHash: digestOf(token) }, include: { installation: { include: { product: true } } } });
  const known = report.services.length ? (server.version ?? server.installation.version) : null;
  await takeReport(server, { ...report, version: report.version ?? known }, address, now);
  return { server, token };
}

export async function serverForToken(token: string | null): Promise<ConnectedServer | null> {
  if (!token || !token.startsWith(SERVER_PREFIX) || token.length > 200) return null;
  const server = await prisma.installationServer.findUnique({ where: { tokenHash: digestOf(token) }, include: { installation: { include: { product: true } } } });
  return server && !server.revokedAt ? server : null;
}

export async function takeReport(server: InstallationServer, report: ServerReport, address: string | null, now = new Date()): Promise<InstallationServer> {
  const moved = Boolean(report.machine && server.machine && report.machine !== server.machine);
  const saved = await prisma.installationServer.update({
    where: { id: server.id },
    data: {
      facts: factsOf(report) as unknown as Prisma.InputJsonValue,
      managed: report.managed,
      licence: report.licence,
      ...(report.version ? { version: report.version } : {}),
      ...(report.machine ? { machine: report.machine } : {}),
      ...(moved ? { machineBefore: server.machine, machineAt: now } : {}),
      lastSeenAt: now,
      ...(address ? { lastSeenFrom: address } : {}),
    },
  });
  await markInstalled(server.installationId, report.licence);
  await syncVersion(server.installationId);
  return saved;
}

export async function acceptMachine(projectId: string, id: string): Promise<InstallationServer> {
  const installation = await installationOf(projectId);
  await serverOf(installation.id, id);
  return prisma.installationServer.update({ where: { id }, data: { machineBefore: null, machineAt: null } });
}

export async function importReport(projectId: string, text: string, serverId: string | null, actor: string | null): Promise<InstallationServer> {
  const installation = await installationOf(projectId);
  const report = parseReportFile(text);
  if (!report) throw new OnpremError('onprem.error.reportFile');
  if (report.installation !== installation.id) throw new OnpremError('onprem.error.reportOther');
  const at = new Date(report.at);
  if (at.getTime() > Date.now() + 86_400_000) throw new OnpremError('onprem.error.reportFuture');
  const found = await prisma.installationServer.findFirst({ where: { installationId: installation.id, id: serverId ?? (report.server || '-') } });
  if (!found) throw new OnpremError('onprem.error.serverMissing');
  if (found.lastSeenAt && found.lastSeenAt > at) throw new OnpremError('onprem.error.reportOld');
  const moved = Boolean(report.machine && found.machine && report.machine !== found.machine);
  const saved = await prisma.installationServer.update({
    where: { id: found.id },
    data: {
      facts: factsOf(report) as unknown as Prisma.InputJsonValue,
      licence: report.licence,
      ...(report.version ? { version: report.version } : {}),
      ...(report.machine ? { machine: report.machine } : {}),
      ...(moved ? { machineBefore: found.machine, machineAt: at } : {}),
      lastSeenAt: at,
    },
  });
  await markInstalled(installation.id, report.licence);
  await syncVersion(installation.id, 'bundle', actor);
  return saved;
}
