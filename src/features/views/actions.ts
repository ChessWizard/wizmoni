'use server';

import type { Access } from '@/core/auth/claims';
import { permits } from '@/core/auth/claims';
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import type { ViewInput } from '@/core/views/model';
import { viewInputSchema } from '@/core/views/model';
import { audit } from '@/services/audit/log';
import type { SignedInUser } from '@/services/auth/session';
import { requireAccess } from '@/services/auth/guard';
import { ViewError, createView, deleteView, updateView, viewRow } from '@/services/views/manage';

type Result = { ok: true; id: string } | { error: string };

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function flagsAllowed(user: SignedInUser & { access: Access }, value: ViewInput, previous?: { shared: boolean; pinned: boolean }): string | null {
  if (previous && previous.shared === value.shared && previous.pinned === value.pinned) return null;
  if (value.shared && !permits(user.access, 'dashboards', 'operate')) return 'views.error.share';
  if (value.shared && value.pinned && !permits(user.access, 'dashboards', 'configure')) return 'views.error.pinShared';
  return null;
}

function refresh(): void {
  revalidatePath('/p', 'layout');
}

export async function saveViewAction(projectId: string, input: unknown): Promise<Result> {
  const user = await requireAccess('dashboards', 'view', projectId);
  const parsed = viewInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const denied = flagsAllowed(user, parsed.data);
  if (denied) return { error: denied };
  try {
    const saved = await createView(projectId, user.id, parsed.data);
    await audit('view.created', { id: saved.id, name: saved.name, shared: saved.shared, pinned: saved.pinned }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id: saved.id };
  } catch (error) {
    if (error instanceof ViewError) return { error: error.message };
    throw error;
  }
}

export async function updateViewAction(projectId: string, id: string, input: unknown): Promise<Result> {
  const user = await requireAccess('dashboards', 'view', projectId, { savedView: id });
  const existing = await viewRow(projectId, id);
  if (!existing || (existing.userId !== user.id && !existing.shared)) return { error: 'views.error.missing' };
  if (existing.userId !== user.id && !permits(user.access, 'dashboards', 'configure')) return { error: 'views.error.notYours' };
  const parsed = viewInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const denied = flagsAllowed(user, parsed.data, existing);
  if (denied) return { error: denied };
  try {
    const saved = await updateView(projectId, id, parsed.data);
    await audit('view.updated', { id, name: saved.name, shared: saved.shared, pinned: saved.pinned }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id };
  } catch (error) {
    if (error instanceof ViewError) return { error: error.message };
    throw error;
  }
}

export async function deleteViewAction(projectId: string, id: string): Promise<Result> {
  const user = await requireAccess('dashboards', 'view', projectId, { savedView: id });
  const existing = await viewRow(projectId, id);
  if (!existing || (existing.userId !== user.id && !existing.shared)) return { error: 'views.error.missing' };
  if (existing.userId !== user.id && !permits(user.access, 'dashboards', 'configure')) return { error: 'views.error.notYours' };
  await deleteView(projectId, id);
  await audit('view.deleted', { id, name: existing.name }, { projectId, userId: user.id });
  refresh();
  return { ok: true, id };
}
