'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { audit } from '@/services/audit/log';
import { requirePermission, requireAccess } from '@/services/auth/guard';
import { createProject, deleteProject, updateProject } from '@/services/projects/repo';

const projectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  environment: z.enum(['CLOUD', 'ONPREM', 'HYBRID']),
});

export async function createProjectAction(input: z.input<typeof projectSchema>): Promise<{ error: string } | undefined> {
  const user = await requirePermission('configure');
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const project = await createProject(parsed.data);
  await audit('project.created', { name: project.name }, { projectId: project.id, userId: user.id });
  revalidatePath('/', 'layout');
  redirect(`/p/${project.slug}`);
}

export async function updateProjectAction(id: string, input: z.input<typeof projectSchema>): Promise<{ error: string } | undefined> {
  const user = await requireAccess('settings', 'configure', id);
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const project = await updateProject(id, parsed.data);
  await audit('project.updated', { name: project.name }, { projectId: id, userId: user.id });
  revalidatePath('/', 'layout');
  return undefined;
}

export async function deleteProjectAction(id: string): Promise<void> {
  const user = await requireAccess('settings', 'configure', id);
  await deleteProject(id);
  await audit('project.deleted', { id }, { userId: user.id });
  revalidatePath('/', 'layout');
  redirect('/projects');
}
