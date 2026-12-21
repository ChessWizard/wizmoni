import { notFound, redirect } from 'next/navigation';
import type { Area } from '@/core/auth/claims';
import { permits } from '@/core/auth/claims';
import { cache } from 'react';
import { projectRoleOf } from '@/services/auth/access';
import { accessFor } from '@/services/auth/claims';
import { signInPath } from '@/services/auth/guard';
import { currentUser } from '@/services/auth/session';
import { prisma } from '@/services/db/client';

/** The project a `/p/[slug]` page belongs to, or a 404. Cached per request. */
export const loadProject = cache(async (slug: string) => {
  const project = await prisma.project.findUnique({ where: { slug } });
  if (!project) notFound();
  const user = await currentUser();
  if (!user) redirect(await signInPath());
  const role = await projectRoleOf(user, project.id);
  if (!role) notFound();
  const access = await accessFor(user, role);
  return { ...project, role, access };
});

export async function loadProjectArea(slug: string, area: Area) {
  const project = await loadProject(slug);
  if (!permits(project.access, area, 'view')) notFound();
  return project;
}
