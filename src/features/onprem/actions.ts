'use server';

import type { Upgrade } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { can } from '@/core/onprem/access';
import { licenceInputSchema } from '@/core/onprem/licence';
import type { CustomerMessage, MailKind } from '@/core/onprem/mail';
import type { PlaceInput } from '@/core/onprem/model';
import { CODE_HOURS, formatCode, installationSchema, placeSchema, registryOf, serverSchema } from '@/core/onprem/model';
import { UPGRADE_KINDS, planInputSchema } from '@/core/onprem/upgrade';
import { audit } from '@/services/audit/log';
import { requireAccess } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverAddress } from '@/services/onprem/address';
import { OnpremError, onpremFailure } from '@/services/onprem/errors';
import type { InstallationWithProduct } from '@/services/onprem/installations';
import { acceptMachine, addServer, closeConnection, importReport, installationOf, openConnection, removeInstallation, removeServer, saveOwnPlace, setUpInstallation, updateInstallation, updateServer } from '@/services/onprem/installations';
import { currentLicence, issueLicence, withdrawLicence } from '@/services/onprem/licences';
import { approvalMessage, endingMessage, licenceForMail, licenceMessage, recipientsOf, releaseMessage, sendCustomerMail } from '@/services/onprem/mails';
import { licenceIssued } from '@/services/onprem/notices';
import { registryLogin } from '@/services/onprem/registry';
import type { ScriptText } from '@/services/onprem/tool';
import { scriptText, toolPlaces } from '@/services/onprem/tool';
import { cancelUpgrade, planUpgrade, recordApproval, renewApproval } from '@/services/onprem/upgrades';
import { projectById } from '@/services/projects/repo';
import type { FormResult } from '@/features/settings/actions';

type Failure = { error: string; detail?: string };

const PREFIXES = ['onprem.', 'products.'];

function issue(error: z.ZodError): Failure {
  const message = error.issues[0]?.message ?? '';
  return { error: PREFIXES.some((prefix) => message.startsWith(prefix)) ? message : 'form.error.invalid' };
}

function refresh(): void {
  revalidatePath('/p', 'layout');
  revalidatePath('/products', 'layout');
}

export async function setUpInstallationAction(projectId: string, input: z.input<typeof installationSchema>): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  const parsed = installationSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  const project = await projectById(projectId);
  if (!project) return { error: 'onprem.error.missing' };
  try {
    const installation = await setUpInstallation(project, parsed.data, user.name);
    await audit('onprem.installation.created', { customer: installation.customer, access: installation.access, mode: installation.mode }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.created' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function updateInstallationAction(projectId: string, input: z.input<typeof installationSchema>): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  const parsed = installationSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const installation = await updateInstallation(projectId, parsed.data);
    await audit('onprem.installation.updated', { customer: installation.customer, access: installation.access, mode: installation.mode, channel: installation.channel, contacts: recipientsOf(installation.contacts).length, autoMail: installation.autoMail }, { projectId, userId: user.id });
    refresh();
    return { ok: 'form.saved' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function saveOwnPlaceAction(projectId: string, input: PlaceInput | null): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  const parsed = placeSchema.nullable().safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const installation = await saveOwnPlace(projectId, parsed.data);
    await audit('onprem.installation.place', { customer: installation.customer, own: parsed.data !== null, ...parsed.data }, { projectId, userId: user.id });
    refresh();
    return { ok: 'form.saved' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function scriptTextAction(projectId: string): Promise<Failure | ScriptText> {
  await requireAccess('onprem', 'view', projectId);
  return (await scriptText()) ?? { error: 'onprem.error.toolMissing' };
}

export async function removeInstallationAction(projectId: string, customer: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  try {
    const installation = await installationOf(projectId);
    if (customer.trim() !== installation.customer) return { error: 'onprem.error.confirmName' };
    await removeInstallation(projectId);
    await audit('onprem.installation.deleted', { customer: installation.customer, version: installation.version }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.removed' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function saveServerAction(projectId: string, id: string | null, input: z.input<typeof serverSchema>): Promise<Failure | { ok: string; id: string }> {
  const user = await requireAccess('onprem', 'operate', projectId);
  const parsed = serverSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const server = id ? await updateServer(projectId, id, parsed.data, user.name) : await addServer(projectId, parsed.data, user.name);
    await audit(id ? 'onprem.server.updated' : 'onprem.server.added', { server: server.name, role: server.role, position: server.position }, { projectId, userId: user.id });
    refresh();
    return { ok: 'form.saved', id: server.id };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function removeServerAction(projectId: string, id: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  try {
    const server = await removeServer(projectId, id);
    await audit('onprem.server.removed', { server: server.name }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.serverRemoved' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function connectServerAction(projectId: string, id: string, hours: number): Promise<Failure | { code: string; expiresAt: number }> {
  const user = await requireAccess('onprem', 'operate', projectId);
  if (!(CODE_HOURS as readonly number[]).includes(hours)) return { error: 'form.error.invalid' };
  try {
    const { code, server, expiresAt } = await openConnection(projectId, id, hours);
    await audit('onprem.server.code', { server: server.name, hours }, { projectId, userId: user.id });
    refresh();
    return { code: formatCode(code), expiresAt: expiresAt.getTime() };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function disconnectServerAction(projectId: string, id: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  try {
    const server = await closeConnection(projectId, id);
    await audit('onprem.server.disconnected', { server: server.name }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.disconnected' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function acceptMachineAction(projectId: string, id: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  try {
    const server = await acceptMachine(projectId, id);
    await audit('onprem.server.machine', { server: server.name, machine: server.machine?.slice(0, 12) ?? null }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.machine' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function importReportAction(projectId: string, text: string, serverId: string | null): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  if (typeof text !== 'string' || text.length > 200_000) return { error: 'onprem.error.reportFile' };
  try {
    const server = await importReport(projectId, text, serverId, user.name);
    await audit('onprem.report.imported', { server: server.name, version: server.version }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.report', detail: server.name };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.reportFile');
  }
}

export async function issueLicenceAction(projectId: string, input: z.input<typeof licenceInputSchema>): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  const parsed = licenceInputSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const installation = await installationOf(projectId);
    const { licence, replaced } = await issueLicence(installation, parsed.data, user.name);
    await audit(replaced ? 'onprem.licence.renewed' : 'onprem.licence.issued', { customer: installation.customer, serial: licence.serial, plan: licence.plan, expires: licence.expiresAt?.toISOString() ?? null, updatesUntil: licence.updatesUntil?.toISOString() ?? null, servers: licence.servers, key: licence.keyId, replaces: replaced?.serial ?? null }, { projectId, userId: user.id });
    await licenceIssued(installation, licence);
    refresh();
    return { ok: replaced ? 'onprem.saved.renewed' : 'onprem.saved.licence' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.licenceCreate');
  }
}

export async function withdrawLicenceAction(projectId: string, id: string, reason: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  try {
    const installation = await installationOf(projectId);
    const licence = await withdrawLicence(installation.id, id, reason);
    await audit('onprem.licence.withdrawn', { customer: installation.customer, serial: licence.serial, reason: licence.reason }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.withdrawn' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

const mailSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('licence') }), z.object({ kind: z.literal('expiry') }), z.object({ kind: z.literal('updates') }), z.object({ kind: z.literal('release'), releaseId: z.string().max(60) })]);
export type MailRequest = z.infer<typeof mailSchema>;

async function composed(installation: InstallationWithProduct, request: MailRequest): Promise<{ kind: MailKind; about: string; message: CustomerMessage }> {
  if (request.kind === 'release') {
    const release = await prisma.productRelease.findFirst({ where: { id: request.releaseId, productId: installation.productId } });
    if (!release || release.state === 'draft' || release.state === 'withdrawn') throw new OnpremError('products.error.releaseMissing');
    return { kind: 'release', about: release.version, message: releaseMessage(installation, release, await currentLicence(installation.id), await toolPlaces(installation)) };
  }
  const licence = await licenceForMail(installation);
  if (request.kind === 'licence') return { kind: 'licence', about: licence.serial, message: licenceMessage(installation, licence, await toolPlaces(installation)) };
  return { kind: request.kind, about: `${licence.serial}:manual`, message: endingMessage(installation, licence, request.kind) };
}

export async function previewMailAction(projectId: string, input: MailRequest): Promise<Failure | { message: CustomerMessage; recipients: string[] }> {
  await requireAccess('onprem', 'operate', projectId);
  const parsed = mailSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    const installation = await installationOf(projectId);
    const { message } = await composed(installation, parsed.data);
    return { message, recipients: recipientsOf(installation.contacts) };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.mail');
  }
}

async function deliver(installation: InstallationWithProduct, mail: { kind: MailKind; about: string; message: CustomerMessage }, user: { id: string; name: string }): Promise<Failure | null> {
  const sent = await sendCustomerMail(installation, mail.kind, mail.about, mail.message, user.name);
  await audit('onprem.mail.sent', { kind: mail.kind, about: mail.about, recipients: sent.recipients.length, ok: sent.error === null }, { projectId: installation.projectId, userId: user.id });
  return sent.error ? { error: 'onprem.error.mail', detail: sent.error } : null;
}

export async function sendMailAction(projectId: string, input: MailRequest): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  const parsed = mailSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    const installation = await installationOf(projectId);
    const failure = await deliver(installation, await composed(installation, parsed.data), user);
    refresh();
    return failure ?? { ok: 'onprem.saved.mail' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.mail');
  }
}

async function approvalUrl(token: string): Promise<string | null> {
  const { address } = await serverAddress();
  return address ? `${address}/api/onprem/approvals/${token}` : null;
}

export type PlanOutcome = Failure | { ok: string; url: string | null; mail: 'sent' | 'none' | 'failed' };

async function askCustomer(installation: InstallationWithProduct, upgrade: Upgrade, token: string, mail: boolean, user: { id: string; name: string }): Promise<{ url: string | null; mail: 'sent' | 'none' | 'failed' }> {
  const url = await approvalUrl(token);
  if (!mail || !url) return { url, mail: 'none' };
  const release = upgrade.releaseId ? await prisma.productRelease.findUnique({ where: { id: upgrade.releaseId } }) : null;
  try {
    const failure = await deliver(installation, { kind: 'approval', about: upgrade.id, message: approvalMessage(installation, upgrade, release, url) }, user);
    return { url, mail: failure ? 'failed' : 'sent' };
  } catch {
    return { url, mail: 'failed' };
  }
}

export async function planUpgradeAction(projectId: string, kind: string, input: z.input<typeof planInputSchema>, mail: boolean): Promise<PlanOutcome> {
  const user = await requireAccess('onprem', 'operate', projectId);
  const parsed = planInputSchema.safeParse(input);
  const asked = z.enum(UPGRADE_KINDS).safeParse(kind);
  if (!asked.success) return { error: 'form.error.invalid' };
  if (!parsed.success) return issue(parsed.error);
  try {
    const { upgrade, token, installation } = await planUpgrade(projectId, asked.data, parsed.data, user.name);
    await audit('onprem.upgrade.planned', { kind: upgrade.kind, from: upgrade.fromVersion, version: upgrade.toVersion, startsAt: upgrade.startsAt?.toISOString() ?? null, endsAt: upgrade.endsAt?.toISOString() ?? null, approvedBy: upgrade.approvedBy }, { projectId, userId: user.id });
    const outcome = token ? await askCustomer(installation, upgrade, token, mail === true, user) : { url: null, mail: 'none' as const };
    refresh();
    return { ok: 'onprem.saved.planned', ...outcome };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.plan');
  }
}

export async function renewApprovalAction(projectId: string, id: string, mail: boolean): Promise<PlanOutcome> {
  const user = await requireAccess('onprem', 'operate', projectId);
  try {
    const { upgrade, token, installation } = await renewApproval(projectId, id);
    await audit('onprem.upgrade.asked', { version: upgrade.toVersion }, { projectId, userId: user.id });
    const outcome = await askCustomer(installation, upgrade, token, mail === true, user);
    refresh();
    return { ok: 'onprem.saved.asked', ...outcome };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.plan');
  }
}

export async function recordApprovalAction(projectId: string, id: string, approvedBy: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  try {
    const upgrade = await recordApproval(projectId, id, approvedBy);
    await audit('onprem.upgrade.approved', { version: upgrade.toVersion, by: approvedBy.trim().slice(0, 120), recorded: true }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.approved' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.plan');
  }
}

export async function cancelUpgradeAction(projectId: string, id: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  try {
    const upgrade = await cancelUpgrade(projectId, id);
    await audit('onprem.upgrade.cancelled', { version: upgrade.toVersion }, { projectId, userId: user.id });
    refresh();
    return { ok: 'onprem.saved.cancelled' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.plan');
  }
}

export async function imageLoginAction(projectId: string): Promise<Failure | { host: string; username: string; token: string; expiresAt: string | null }> {
  const user = await requireAccess('onprem', 'operate', projectId);
  try {
    const installation = await installationOf(projectId);
    if (!can(installation.access, 'images') || registryOf(installation.product.registry).kind !== 'gcp') return { error: 'onprem.error.imageLogin' };
    const licence = await currentLicence(installation.id);
    if (!licence) return { error: 'onprem.error.licenceNeeded' };
    const login = await registryLogin(installation.product);
    if (!login) return { error: 'onprem.error.imageLogin' };
    await audit('onprem.registry.login', { customer: installation.customer, host: login.host, expiresAt: login.expiresAt }, { projectId, userId: user.id });
    return { host: login.host, username: login.username, token: login.password, expiresAt: login.expiresAt };
  } catch (error) {
    return onpremFailure(error, 'products.error.registryToken');
  }
}
