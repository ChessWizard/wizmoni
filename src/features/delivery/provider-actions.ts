'use server';

import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import { tokenSchema } from '@/core/delivery/model';
import { argoConnectionSchema, argoTokenSchema } from '@/core/delivery/providers/argocd';
import { cloudBuildConnectionSchema } from '@/core/delivery/providers/cloudbuild';
import { gitlabConnectionSchema } from '@/core/delivery/providers/gitlab';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import type { GcpCredentialChoice } from '@/services/delivery/repos';
import { DeliveryError, connectArgo, connectCloudBuild, connectGitLab, gcpCredentialChoices, replaceToken } from '@/services/delivery/repos';

type Connected = { ok: true; login: string | null } | { error: string; detail?: string };

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function field(input: unknown, key: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : '';
}

async function guarded<T extends object>(work: () => Promise<T>): Promise<T | { error: string; detail?: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DeliveryError) return error.detail ? { error: error.key, detail: error.detail } : { error: error.key };
    throw error;
  }
}

function refresh(): void {
  revalidatePath('/p', 'layout');
}

export async function connectGitLabAction(projectId: string, input: unknown): Promise<Connected> {
  const user = await requireFeature('delivery.connections', projectId);
  const parsed = gitlabConnectionSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await connectGitLab(projectId, parsed.data);
    await audit('delivery.connection.added', { id: saved.id, name: parsed.data.name, provider: 'gitlab', login: saved.login, baseUrl: parsed.data.baseUrl }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, login: saved.login };
  });
}

export async function connectCloudBuildAction(projectId: string, input: unknown): Promise<Connected> {
  const user = await requireFeature('delivery.connections', projectId, { credential: field(input, 'credentialId') });
  const parsed = cloudBuildConnectionSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await connectCloudBuild(projectId, parsed.data);
    await audit('delivery.connection.added', { id: saved.id, name: parsed.data.name, provider: 'cloudbuild', credentialId: parsed.data.credentialId, gcpProject: parsed.data.project || null }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, login: saved.login };
  });
}

export async function connectArgoAction(projectId: string, input: unknown): Promise<Connected> {
  const user = await requireFeature('delivery.connections', projectId);
  const parsed = argoConnectionSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await connectArgo(projectId, parsed.data);
    await audit('delivery.connection.added', { id: saved.id, name: parsed.data.name, provider: 'argocd', login: saved.login, serverUrl: parsed.data.serverUrl, insecure: parsed.data.insecure, ca: Boolean(parsed.data.ca) }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, login: saved.login };
  });
}

export async function gcpCredentialsAction(projectId: string): Promise<{ items: GcpCredentialChoice[] }> {
  await requireFeature('delivery.connections', projectId);
  return { items: await gcpCredentialChoices(projectId) };
}

export async function replaceConnectionTokenAction(projectId: string, credentialId: string, input: unknown): Promise<Connected> {
  const user = await requireFeature('delivery.connections', projectId, { credential: credentialId });
  const credential = await prisma.credential.findUnique({ where: { id: credentialId }, select: { kind: true } });
  if (!credential || !['github', 'gitlab', 'argocd'].includes(credential.kind)) return { error: 'delivery.error.connection' };
  const parsed = (credential.kind === 'argocd' ? argoTokenSchema : tokenSchema).safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await replaceToken(credentialId, parsed.data.token);
    await audit('delivery.connection.token', { id: credentialId, provider: credential.kind, login: saved.login }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, login: saved.login };
  });
}
