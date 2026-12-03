import { notFound } from 'next/navigation';
import { cache } from 'react';
import { prisma } from '@/services/db/client';

/** The project a `/p/[slug]` page belongs to, or a 404. Cached per request. */
export const loadProject = cache(async (slug: string) => {
  const project = await prisma.project.findUnique({ where: { slug } });
  if (!project) notFound();
  return project;
});
