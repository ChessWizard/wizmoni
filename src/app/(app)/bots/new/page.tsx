import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { NewBotForm } from '@/features/bots/components/new-bot-form';

export default async function NewBotPage() {
  const user = await requireUser();
  if (!can(user.role, 'admin')) notFound();
  const projects = await prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true } });
  return <NewBotForm projects={projects} />;
}
