import type { Licence, Prisma } from '@prisma/client';
import { SILENT_AFTER_MS } from '@/core/onprem/attention';
import { can } from '@/core/onprem/access';
import { reminderDue } from '@/core/onprem/licence';
import { prisma } from '@/services/db/client';
import type { InstallationWithProduct } from './installations';
import type { ToldDays } from './licences';
import { toldOf } from './licences';
import { noticeAway } from '@/services/remote/links';
import { installationSilent, licenceEnding, upgradeFinished } from './notices';
import { closeOverdue } from './upgrades';

const WITH_PRODUCT = { installation: { include: { product: true } } } as const;

async function claim(licence: Licence, told: ToldDays): Promise<boolean> {
  const moved = await prisma.licence.updateMany({
    where: { id: licence.id, state: 'active', told: { equals: licence.told as Prisma.InputJsonValue } },
    data: { told: told as unknown as Prisma.InputJsonValue },
  });
  return moved.count === 1;
}

export async function remindLicences(now = Date.now()): Promise<number> {
  const licences = await prisma.licence.findMany({ where: { state: 'active', startsAt: { lte: new Date(now) }, OR: [{ expiresAt: { not: null } }, { updatesUntil: { not: null } }] }, include: WITH_PRODUCT });
  let sent = 0;
  for (const licence of licences) {
    const told = toldOf(licence.told);
    const expires = licence.expiresAt?.getTime() ?? null;
    const updates = licence.updatesUntil?.getTime() ?? null;
    const expiry = reminderDue(expires, told.expiry, now);
    const ends = updates !== null && updates !== expires && (expires === null || updates < expires) ? reminderDue(updates, told.updates, now) : null;
    if (expiry === null && ends === null) continue;
    if (!(await claim(licence, { expiry: expiry ?? told.expiry, updates: ends ?? told.updates }))) continue;
    if (expiry !== null) await licenceEnding(licence.installation, licence, 'expiry', expiry, now);
    if (ends !== null) await licenceEnding(licence.installation, licence, 'updates', ends, now);
    sent += 1;
  }
  return sent;
}

export async function noticeSilence(now = Date.now()): Promise<{ silent: string[]; back: string[] }> {
  const edge = new Date(now - SILENT_AFTER_MS);
  const installations: (InstallationWithProduct & { servers: { name: string; lastSeenAt: Date | null }[] })[] = await prisma.installation.findMany({
    where: { servers: { some: { connectedAt: { not: null } } } },
    include: { product: true, servers: { where: { connectedAt: { not: null } }, select: { name: true, lastSeenAt: true }, orderBy: { position: 'asc' } } },
  });
  const silent: string[] = [];
  const back: string[] = [];
  for (const installation of installations) {
    const late = can(installation.access, 'reports') ? installation.servers.filter((server) => server.lastSeenAt && server.lastSeenAt < edge) : [];
    if (late.length && !installation.silentAt) {
      const moved = await prisma.installation.updateMany({ where: { id: installation.id, silentAt: null }, data: { silentAt: new Date(now) } });
      if (moved.count !== 1) continue;
      silent.push(installation.id);
      await installationSilent(installation, late.map((server) => server.name), Math.round(SILENT_AFTER_MS / 3_600_000));
    } else if (!late.length && installation.silentAt) {
      await prisma.installation.updateMany({ where: { id: installation.id }, data: { silentAt: null } });
      back.push(installation.id);
    }
  }
  return { silent, back };
}

export async function closeUpgrades(now = Date.now()): Promise<number> {
  const { missed, lost } = await closeOverdue(now);
  const all = [...missed.map((upgrade) => ({ upgrade, outcome: 'missed' as const })), ...lost.map((upgrade) => ({ upgrade, outcome: 'silent' as const }))];
  if (!all.length) return 0;
  const installations = new Map((await prisma.installation.findMany({ where: { id: { in: all.map((item) => item.upgrade.installationId) } }, include: { product: true } })).map((row) => [row.id, row]));
  for (const { upgrade, outcome } of all) {
    const installation = installations.get(upgrade.installationId);
    if (installation) await upgradeFinished(installation, upgrade, outcome);
  }
  return all.length;
}

export async function onpremTick(now = Date.now()): Promise<void> {
  await closeUpgrades(now);
  await noticeSilence(now);
  await noticeAway(now);
  await remindLicences(now);
}
