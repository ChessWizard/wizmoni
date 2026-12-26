import { notFound, redirect } from 'next/navigation';
import type { Area } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { cache } from 'react';
import { projectAccess } from '@/services/auth/claims';
import { signInPath } from '@/services/auth/guard';
import { currentUser } from '@/services/auth/session';
import { prisma } from '@/services/db/client';

/** The project a `/p/[slug]` page belongs to, or a 404. Cached per request. */
export const loadProject = cache(async (slug: string) => {
  const project = await prisma.project.findUnique({ where: { slug } });
  if (!project) notFound();
  const user = await currentUser();
  if (!user) redirect(await signInPath());
  const access = await projectAccess(user, project.id);
  if (!access) notFound();
  return { ...project, role: access.role, access };
});

export async function loadProjectArea(slug: string, area: Area) {
  const project = await loadProject(slug);
  if (!permits(project.access, area, 'view')) notFound();
  return project;
}

export async function loadProjectFeature(slug: string, feature: Feature) {
  const project = await loadProject(slug);
  if (!allows(project.access, feature)) notFound();
  return project;
}
