import { redirect } from 'next/navigation';
import { visibleProjectIds } from '@/services/auth/access';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';

export default async function Home() {
  const user = await requireUser();
  const first = await prisma.project.findFirst({ where: { id: { in: await visibleProjectIds(user) } }, orderBy: { createdAt: 'asc' } });
  redirect(first ? `/p/${first.slug}` : '/projects');
}
