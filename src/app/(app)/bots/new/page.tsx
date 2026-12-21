import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { NewBotForm } from '@/features/bots/components/new-bot-form';

export default async function NewBotPage() {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'configure')) notFound();
  const projects = await prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true } });
  return <NewBotForm projects={projects} />;
}
