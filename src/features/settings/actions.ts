'use server';

import { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ProjectRole } from '@/core/auth/access';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { Role } from '@/core/auth/roles';
import { canAssign, canManagePerson, passwordProblem, ROLES } from '@/core/auth/roles';
import type { ProjectClaudeInput } from '@/core/claude/processes';
import { projectClaudeInputSchema } from '@/core/claude/processes';
import type { ScopesInput } from '@/core/claude/scopes';
import { scopesInputSchema } from '@/core/claude/scopes';
import { RETENTION_LIMITS, retentionProblem } from '@/core/metrics/tiers';
import type { CloudId } from '@/core/providers/registry';
import { awsConnectionSchema, azureConnectionSchema, dockerConnectionSchema, kubernetesConnectionSchema } from '@/core/providers/registry';
import { audit } from '@/services/audit/log';
import { requirePermission, requireFeature } from '@/services/auth/guard';
import { createInvitation, revokeInvitation } from '@/services/auth/invitations';
import { hashPassword, verifyPassword } from '@/services/auth/password';
import { removeBrandImages, saveBrandImage, saveStoredBranding, storedBranding } from '@/services/branding/branding';
import { checkApiModel } from '@/services/claude/engines';
import { createConnection } from '@/services/credentials/connections';
import { createCredential, deleteCredential } from '@/services/credentials/repo';
import { testConnection } from '@/services/credentials/test';
import { prisma } from '@/services/db/client';
import { cloudClusters } from '@/services/kubernetes/clouds';
import { saveProjectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings, retentionSettings, saveAnthropicKey, saveAssistantScopes, saveConsoleSettings, saveRetentionSettings } from '@/services/settings/settings';
import { describeError } from '@/core/format/errors';

export type FormResult = { error: string; detail?: string } | { ok: string; detail?: string } | undefined;

function uniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}


const credentialSchema = z.object({
  name: z.string().trim().min(1).max(80),
  source: z.enum(['key', 'metadata']),
  keyText: z.string().max(20_000).optional(),
  quotaProject: z.string().trim().max(100).optional(),
});

export async function saveCredentialAction(projectId: string, input: z.input<typeof credentialSchema>): Promise<FormResult> {
  const user = await requireFeature('settings.credentials', projectId);
  const parsed = credentialSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  if (parsed.data.source === 'key' && !parsed.data.keyText?.trim()) return { error: 'credential.error.key' };
  try {
    await createCredential(projectId, parsed.data);
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'credential.error.exists' };
    return { error: 'credential.error.key', detail: describeError(error) };
  }
  await audit('credential.created', { name: parsed.data.name, source: parsed.data.source }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: 'form.saved' };
}

/** Prove a connection works without changing anything: a Google token, an engine's or a cluster's version. */
export async function testCredentialAction(id: string): Promise<FormResult> {
  await requireFeature('settings.credentials', { credential: id });
  const result = await testConnection(id);
  return result.ok ? { ok: result.google ? 'credential.test.ok' : 'connection.test.ok', detail: result.detail || undefined } : { error: 'credential.test.fail', detail: result.detail };
}

const connectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('docker-engine'), name: z.string().trim().min(1).max(80), docker: dockerConnectionSchema, secret: z.string().max(20_000).optional() }),
  z.object({ kind: z.literal('kubernetes-cluster'), name: z.string().trim().min(1).max(80), kubernetes: kubernetesConnectionSchema, secret: z.string().max(20_000).optional() }),
  z.object({ kind: z.literal('aws'), name: z.string().trim().min(1).max(80), aws: awsConnectionSchema, secret: z.string().max(20_000).optional() }),
  z.object({ kind: z.literal('azure'), name: z.string().trim().min(1).max(80), azure: azureConnectionSchema, secret: z.string().max(20_000).optional() }),
]);

/** Add a Docker engine, a Kubernetes cluster or a cloud account that this project's services can name. */
export async function saveConnectionAction(projectId: string, input: z.input<typeof connectionSchema>): Promise<FormResult> {
  const user = await requireFeature('settings.credentials', projectId);
  const parsed = connectionSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { error: message.startsWith('connection.') ? message : 'form.error.invalid' };
  }
  try {
    await createConnection(projectId, parsed.data);
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'credential.error.exists' };
    const message = describeError(error);
    return message.startsWith('connection.error.') ? { error: message } : { error: 'form.error.invalid', detail: message };
  }
  await audit('credential.created', { name: parsed.data.name, kind: parsed.data.kind }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: 'form.saved' };
}

export interface CloudClusterRow {
  provider: CloudId;
  name: string;
  place: string;
  account: string;
  version: string;
  state: string;
  apiUrl: string;
  ca: string;
}

/** The managed Kubernetes clusters a cloud connection of the project can see, to pick one instead of typing its address. */
export async function cloudClustersAction(projectId: string, credentialId: string): Promise<{ clusters: CloudClusterRow[] } | { error: string; detail?: string }> {
  await requireFeature('settings.credentials', projectId);
  if (!(await prisma.credential.count({ where: { id: credentialId, projectId } }))) return { error: 'form.error.invalid' };
  try {
    return { clusters: await cloudClusters(credentialId) };
  } catch (error) {
    return { error: 'credential.test.fail', detail: describeError(error) };
  }
}

export async function deleteCredentialAction(id: string): Promise<void> {
  const user = await requireFeature('settings.credentials', { credential: id });
  const credential = await prisma.credential.findUniqueOrThrow({ where: { id } });
  await deleteCredential(id);
  await audit('credential.deleted', { name: credential.name }, { projectId: credential.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}


/** Every scope at once: engine, model and effort, and for the background ones when and how often they run. */
export async function saveAssistantAction(input: ScopesInput): Promise<FormResult> {
  const user = await requirePermission('configure');
  const parsed = scopesInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid', detail: parsed.error.issues.map((issue) => issue.path.join('.')).join(', ') };
  await saveAssistantScopes(parsed.data);
  await audit('settings.assistant', parsed.data, { userId: user.id });
  revalidatePath('/', 'layout');
  return { ok: 'form.saved' };
}

/** Store a new key (encrypted), or clear the stored one with null; the env key stays a fallback. */
export async function saveProjectClaudeAction(projectId: string, input: ProjectClaudeInput): Promise<FormResult> {
  const user = await requireFeature('settings.claude', projectId);
  const parsed = projectClaudeInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'claudeProcess.error.model' };
  const saved = await saveProjectClaude(projectId, parsed.data);
  await audit('project.claude', saved, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: 'claudeProcess.saved' };
}

export async function setApiKeyAction(key: string | null): Promise<FormResult> {
  const user = await requirePermission('configure');
  const value = key?.trim() || null;
  if (value !== null && value.length < 20) return { error: 'settings.key.invalid' };
  await saveAnthropicKey(value);
  await audit(value ? 'settings.apikey.set' : 'settings.apikey.cleared', {}, { userId: user.id });
  revalidatePath('/', 'layout');
  return { ok: value ? 'settings.key.saved' : 'settings.key.cleared' };
}

export async function testApiKeyAction(): Promise<FormResult> {
  await requirePermission('configure');
  const [{ key }, settings] = await Promise.all([anthropicKey(), assistantSettings()]);
  if (!key) return { error: 'settings.key.none' };
  const result = await checkApiModel(key, settings.chat.model);
  return result.ok ? { ok: 'settings.key.ok', detail: result.name } : { error: 'settings.key.fail', detail: result.error };
}


const retentionSchema = z.object({
  rawDays: z.number().int().min(RETENTION_LIMITS.rawDays.min).max(RETENTION_LIMITS.rawDays.max).optional(),
  minuteDays: z.number().int().min(RETENTION_LIMITS.minuteDays.min).max(RETENTION_LIMITS.minuteDays.max).optional(),
  hourDays: z.number().int().min(RETENTION_LIMITS.hourDays.min).max(RETENTION_LIMITS.hourDays.max).optional(),
  notificationDays: z.number().int().min(1).max(365).optional(),
});

export async function saveRetentionAction(input: z.input<typeof retentionSchema>): Promise<FormResult> {
  const user = await requirePermission('configure');
  const parsed = retentionSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const next = { ...(await retentionSettings()), ...parsed.data };
  const problem = retentionProblem(next);
  if (problem) return { error: problem };
  await saveRetentionSettings(next);
  await audit('settings.retention', parsed.data, { userId: user.id });
  revalidatePath('/settings');
  return { ok: 'form.saved' };
}

const consoleSchema = z.object({
  targetUtilization: z.number().min(0.1).max(1),
});

export async function saveConsoleAction(input: z.input<typeof consoleSchema>): Promise<FormResult> {
  const user = await requirePermission('configure');
  const parsed = consoleSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  await saveConsoleSettings(parsed.data);
  await audit('settings.console', parsed.data, { userId: user.id });
  revalidatePath('/', 'layout');
  return { ok: 'form.saved' };
}


const joinSchema = { allProjects: z.boolean().default(false), projects: z.array(z.object({ slug: z.string().max(120), role: z.enum(PROJECT_ROLES).exclude(['NONE']) })).max(500).default([]) };

async function joinedProjects(actor: Role, wanted: readonly { slug: string; role: Exclude<ProjectRole, 'NONE'> }[]): Promise<{ id: string; slug: string; role: Exclude<ProjectRole, 'NONE'> }[] | null> {
  if (wanted.some((item) => !canAssign(actor, item.role))) return null;
  const roles = new Map(wanted.map((item) => [item.slug, item.role]));
  const projects = await prisma.project.findMany({ where: { slug: { in: [...roles.keys()] } }, select: { id: true, slug: true } });
  return projects.flatMap((project) => {
    const role = roles.get(project.slug);
    return role ? [{ ...project, role }] : [];
  });
}

const newUserSchema = z.object({
  email: z.email().transform((value) => value.trim().toLowerCase()),
  name: z.string().trim().min(1).max(80),
  role: z.enum(ROLES),
  password: z.string(),
  ...joinSchema,
});

function joinedDetail(allProjects: boolean, projects: readonly { slug: string; role: ProjectRole }[]) {
  return { ...(allProjects ? { allProjects } : {}), projects: projects.map(({ slug, role }) => ({ slug, from: null, to: role })) };
}

export async function addUserAction(input: z.input<typeof newUserSchema>): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsed = newUserSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsed.data.role)) return { error: 'users.error.role' };
  if (passwordProblem(parsed.data.password)) return { error: 'auth.error.short' };
  const projects = await joinedProjects(actor.role, parsed.data.projects);
  if (!projects) return { error: 'members.error.above' };
  try {
    await prisma.user.create({
      data: {
        email: parsed.data.email,
        name: parsed.data.name,
        role: parsed.data.role,
        allProjects: parsed.data.allProjects,
        passwordHash: await hashPassword(parsed.data.password),
        memberships: { create: projects.map((project) => ({ projectId: project.id, role: project.role, createdBy: actor.name || actor.email })) },
      },
    });
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'users.error.exists' };
    throw error;
  }
  await audit('user.created', { email: parsed.data.email, role: parsed.data.role, ...joinedDetail(parsed.data.allProjects, projects) }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'users.added' };
}

type Editable = { ok: true; target: { email: string; role: Role } } | { ok: false; error: string };

async function editableUser(actorId: string, actorRole: Role, id: string): Promise<Editable> {
  if (id === actorId) return { ok: false, error: 'users.error.self' };
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) return { ok: false, error: 'users.error.missing' };
  if (!canManagePerson({ id: actorId, role: actorRole }, target)) return { ok: false, error: 'users.error.role' };
  return { ok: true, target };
}

export async function setUserDisabledAction(id: string, disabled: boolean): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const check = await editableUser(actor.id, actor.role, id);
  if (!check.ok) return { error: check.error };
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { disabled } }),
    ...(disabled ? [prisma.session.deleteMany({ where: { userId: id } })] : []),
  ]);
  await audit(disabled ? 'user.disabled' : 'user.enabled', { email: check.target.email }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'form.saved' };
}

/** Give someone a new password (there is no e-mail flow); their sessions end. */
export async function resetPasswordAction(id: string, password: string): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const check = await editableUser(actor.id, actor.role, id);
  if (!check.ok) return { error: check.error };
  if (passwordProblem(password)) return { error: 'auth.error.short' };
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { passwordHash: await hashPassword(password) } }),
    prisma.session.deleteMany({ where: { userId: id } }),
  ]);
  await audit('user.password.reset', { email: check.target.email }, { userId: actor.id });
  return { ok: 'users.passwordReset' };
}

export async function changePasswordAction(current: string, next: string): Promise<FormResult> {
  const user = await requirePermission('view');
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!(await verifyPassword(current, row.passwordHash))) return { error: 'account.error.current' };
  if (passwordProblem(next)) return { error: 'auth.error.short' };
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
  await audit('user.password.changed', {}, { userId: user.id });
  return { ok: 'account.changed' };
}

const invitationSchema = z.object({
  email: z.email().transform((value) => value.trim().toLowerCase()),
  name: z.string().trim().max(80).optional(),
  role: z.enum(ROLES),
  ...joinSchema,
});

/** Invite someone: a one-time link that lets them set up their own account with this role. */
export async function createInvitationAction(input: z.input<typeof invitationSchema>): Promise<{ error: string } | { token: string; expiresAt: number }> {
  const actor = await requirePermission('admin');
  const parsed = invitationSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsed.data.role)) return { error: 'users.error.role' };
  const projects = await joinedProjects(actor.role, parsed.data.projects);
  if (!projects) return { error: 'members.error.above' };
  try {
    const { invitation, token } = await createInvitation({ ...parsed.data, projects, createdById: actor.id });
    await audit('user.invited', { email: invitation.email, role: invitation.role, ...joinedDetail(invitation.allProjects, projects) }, { userId: actor.id });
    revalidatePath('/settings');
    return { token, expiresAt: invitation.expiresAt.getTime() };
  } catch (error) {
    const message = describeError(error);
    return { error: message.startsWith('invite.error.') ? message : 'form.error.save' };
  }
}

export async function revokeInvitationAction(id: string): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const invitation = await prisma.invitation.findUnique({ where: { id }, select: { role: true } });
  if (invitation && !canAssign(actor.role, invitation.role)) return { error: 'users.error.role' };
  if (!(await revokeInvitation(id))) return { error: 'invite.error.revoked' };
  await audit('user.invitation.revoked', { id }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'invite.revokedDone' };
}

const brandingSchema = z.object({
  name: z.string().trim().max(60),
  description: z.string().trim().max(240),
  removeLogo: z.boolean(),
  removeFavicon: z.boolean(),
});

/** Name, description, logo and favicon of this installation; images uploaded from the browser, up to 1 MB, as PNG, JPEG, WebP, SVG or ICO, kept in wizmoni's data folder. */
export async function saveBrandingAction(form: FormData): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsed = brandingSchema.safeParse({
    name: String(form.get('name') ?? ''),
    description: String(form.get('description') ?? ''),
    removeLogo: form.get('removeLogo') === 'true',
    removeFavicon: form.get('removeFavicon') === 'true',
  });
  if (!parsed.success) return { error: 'form.error.invalid' };
  const stored = await storedBranding();
  const next = { ...stored, name: parsed.data.name, description: parsed.data.description, logoUrl: '', faviconUrl: '', version: stored.version + 1 };
  try {
    for (const kind of ['logo', 'favicon'] as const) {
      const file = form.get(kind);
      if (file instanceof File && file.size > 0) {
        next[kind === 'logo' ? 'logoFile' : 'faviconFile'] = await saveBrandImage(kind, Buffer.from(await file.arrayBuffer()), file.type);
      } else if (kind === 'logo' ? parsed.data.removeLogo : parsed.data.removeFavicon) {
        await removeBrandImages(kind);
        next[kind === 'logo' ? 'logoFile' : 'faviconFile'] = null;
      }
    }
  } catch (error) {
    const message = describeError(error);
    return { error: message.startsWith('brand.error.') ? message : 'form.error.save' };
  }
  await saveStoredBranding(next);
  await audit('settings.branding', { name: next.name, logo: Boolean(next.logoFile), favicon: Boolean(next.faviconFile) }, { userId: actor.id });
  revalidatePath('/', 'layout');
  return { ok: 'form.saved' };
}
