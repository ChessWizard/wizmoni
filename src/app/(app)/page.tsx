import { redirect } from 'next/navigation';
import { prisma } from '@/services/db/client';

export default async function Home() {
  const first = await prisma.project.findFirst({ orderBy: { createdAt: 'asc' } });
  redirect(first ? `/p/${first.slug}` : '/projects');
}
