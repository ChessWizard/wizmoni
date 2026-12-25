import type { Licence, ProductRelease, Severity, Upgrade } from '@prisma/client';
import { daysUntil } from '@/core/onprem/dates';
import type { CustomerMessage, MailKind } from '@/core/onprem/mail';
import type { RemoteState } from '@/core/remote/model';
import type { NotificationKind } from '@/core/notifications/types';
import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import type { InstallationWithProduct } from './installations';
import { alreadyMailed, canMail, endingMessage, licenceMessage, releaseMessage, resultMessage, sendCustomerMail } from './mails';
import { toolPlaces } from './tool';

type Params = Record<string, string | number>;

async function tell(installation: InstallationWithProduct, kind: NotificationKind, severity: Severity, titleKey: string, bodyKey: string, params: Params, tab: string): Promise<void> {
  const project = await prisma.project.findUnique({ where: { id: installation.projectId }, select: { slug: true } });
  if (!project) return;
  const names = { product: installation.product.name, customer: installation.customer, ...params };
  await notify({ projectId: installation.projectId, kind, severity, titleKey, bodyKey, params: names, link: `/p/${project.slug}/onprem?tab=${tab}` }).catch(() => undefined);
}

export async function mailQuietly(installation: InstallationWithProduct, kind: MailKind, about: string, message: CustomerMessage): Promise<void> {
  if (!installation.autoMail || !(await canMail(installation)) || (await alreadyMailed(installation.id, kind, about))) return;
  const mail = await sendCustomerMail(installation, kind, about, message, null).catch(() => null);
  if (mail) await audit('onprem.mail.sent', { kind, about, recipients: mail.recipients.length, ok: mail.error === null, automatic: true }, { projectId: installation.projectId });
}

export async function licenceIssued(installation: InstallationWithProduct, licence: Licence): Promise<void> {
  await mailQuietly(installation, 'licence', licence.serial, licenceMessage(installation, licence, await toolPlaces(installation)));
}

export async function licenceEnding(installation: InstallationWithProduct, licence: Licence, about: 'expiry' | 'updates', threshold: number, now = Date.now()): Promise<void> {
  const ends = about === 'expiry' ? licence.expiresAt : licence.updatesUntil;
  if (!ends) return;
  const days = daysUntil(ends.getTime(), now);
  const params = { days: Math.max(0, days), serial: licence.serial };
  if (about === 'expiry' && days <= 0) await tell(installation, 'licence.ended', 'CRIT', 'notif.licence.ended.title', 'notif.licence.ended.body', params, 'licence');
  else if (about === 'expiry') await tell(installation, 'licence.ending', threshold <= 7 ? 'CRIT' : 'WARN', 'notif.licence.ending.title', 'notif.licence.ending.body', params, 'licence');
  else if (days <= 0) await tell(installation, 'licence.ended', 'WARN', 'notif.updates.ended.title', 'notif.updates.ended.body', params, 'licence');
  else await tell(installation, 'licence.ending', 'INFO', 'notif.updates.ending.title', 'notif.updates.ending.body', params, 'licence');
  await mailQuietly(installation, about, `${licence.serial}:${threshold}`, endingMessage(installation, licence, about, now));
}

export async function releaseOffered(installation: InstallationWithProduct, release: ProductRelease, licence: Licence | null): Promise<void> {
  const security = release.kind === 'security';
  const params = { version: release.version, installed: installation.version ?? '—' };
  await tell(installation, 'release.available', security ? 'WARN' : 'INFO', security ? 'notif.release.security.title' : 'notif.release.available.title', 'notif.release.available.body', params, 'upgrades');
  await mailQuietly(installation, 'release', release.version, releaseMessage(installation, release, licence, await toolPlaces(installation)));
}

export async function approvalDecided(installation: InstallationWithProduct, upgrade: Upgrade, decision: 'approve' | 'decline', name: string): Promise<void> {
  const approved = decision === 'approve';
  await tell(installation, 'upgrade.approval', approved ? 'INFO' : 'WARN', approved ? 'notif.upgrade.approved.title' : 'notif.upgrade.declined.title', approved ? 'notif.upgrade.approved.body' : 'notif.upgrade.declined.body', { version: upgrade.toVersion, name }, 'upgrades');
}

export async function upgradeFinished(installation: InstallationWithProduct, upgrade: Upgrade, outcome: 'done' | 'failed' | 'rolledback' | 'missed' | 'silent'): Promise<void> {
  const params = { version: upgrade.toVersion, from: upgrade.fromVersion ?? '—' };
  if (outcome === 'done') await tell(installation, 'upgrade.done', 'INFO', 'notif.upgrade.done.title', 'notif.upgrade.done.body', params, 'upgrades');
  else await tell(installation, 'upgrade.failed', outcome === 'failed' ? 'CRIT' : 'WARN', `notif.upgrade.${outcome}.title`, `notif.upgrade.${outcome}.body`, params, 'upgrades');
  if (upgrade.mode === 'managed' && (outcome === 'done' || outcome === 'failed' || outcome === 'rolledback')) await mailQuietly(installation, 'result', upgrade.id, resultMessage(installation, upgrade));
}

export async function installationSilent(installation: InstallationWithProduct, servers: string[], hours: number): Promise<void> {
  await tell(installation, 'installation.silent', 'WARN', 'notif.installation.silent.title', 'notif.installation.silent.body', { servers: servers.join(', '), hours }, 'servers');
}

export async function machineChanged(installation: InstallationWithProduct, server: string): Promise<void> {
  await tell(installation, 'installation.machine', 'WARN', 'notif.installation.machine.title', 'notif.installation.machine.body', { server }, 'servers');
}

export async function remoteOpened(installation: InstallationWithProduct, server: string): Promise<void> {
  await tell(installation, 'remote.opened', 'WARN', 'notif.remote.opened.title', 'notif.remote.opened.body', { server }, 'remote');
}

export async function remoteClosed(installation: InstallationWithProduct, server: string): Promise<void> {
  await tell(installation, 'remote.changed', 'INFO', 'notif.remote.closed.title', 'notif.remote.closed.body', { server }, 'remote');
}

export async function remoteChanged(installation: InstallationWithProduct, server: string, before: RemoteState, state: RemoteState): Promise<void> {
  if (state.paused !== before.paused) return tell(installation, 'remote.changed', 'INFO', `notif.remote.${state.paused ? 'paused' : 'resumed'}.title`, `notif.remote.${state.paused ? 'paused' : 'resumed'}.body`, { server }, 'remote');
  if (state.ended !== before.ended && state.ended) return tell(installation, 'remote.changed', 'INFO', 'notif.remote.ended.title', 'notif.remote.ended.body', { server }, 'remote');
  await tell(installation, 'remote.changed', 'INFO', 'notif.remote.changed.title', 'notif.remote.changed.body', { server }, 'remote');
}

export async function remoteAway(installation: InstallationWithProduct, server: string, minutes: number): Promise<void> {
  await tell(installation, 'remote.away', 'WARN', 'notif.remote.away.title', 'notif.remote.away.body', { server, minutes }, 'remote');
}
