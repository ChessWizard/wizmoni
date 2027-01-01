'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { isProjectRole } from '@/core/auth/access';
import { projectHas } from '@/core/projects/traits';
import { audit } from '@/services/audit/log';
import { projectStanding, setProjectRole } from '@/services/auth/access';
import { requirePermission, requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { storesHoldingKeys } from '@/services/onprem/keys';
import { createProject, deleteProject, updateProject } from '@/services/projects/repo';
import { leavePlaces } from '@/services/security/block-places';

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
  if (isProjectRole(user.role) && !(await projectStanding(user, project.id))) await setProjectRole(project.id, user.id, user.role, user.name || user.email);
  await audit('project.created', { name: project.name }, { projectId: project.id, userId: user.id });
  revalidatePath('/', 'layout');
  redirect(`/p/${project.slug}`);
}

export async function updateProjectAction(id: string, input: z.input<typeof projectSchema>): Promise<{ error: string } | undefined> {
  const user = await requireFeature('settings.project', id);
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  if (!projectHas(parsed.data.environment, 'installation') && (await prisma.installation.count({ where: { projectId: id } }))) return { error: 'onprem.error.typeInUse' };
  const project = await updateProject(id, parsed.data);
  await audit('project.updated', { name: project.name }, { projectId: id, userId: user.id });
  revalidatePath('/', 'layout');
  return undefined;
}

export async function deleteProjectAction(id: string): Promise<{ error: string; detail?: string } | undefined> {
  const user = await requireFeature('settings.project.delete', id);
  const products = await storesHoldingKeys({ projectId: id });
  if (products.length) return { error: 'projectSettings.error.keys', detail: products.join(', ') };
  const { left } = await leavePlaces({ projectId: id }, user.name || user.email);
  await deleteProject(id);
  await audit('project.deleted', { id, ...(left ? { blockListsLeft: left } : {}) }, { userId: user.id });
  revalidatePath('/', 'layout');
  redirect('/projects');
}
