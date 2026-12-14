import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { projectRoleOf } from '@/services/auth/access';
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
  return { ...project, role };
});
