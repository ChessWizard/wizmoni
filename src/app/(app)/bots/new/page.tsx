import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor, holdsPermission } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { designProblem } from '@/services/bots/designer';
import { prisma } from '@/services/db/client';
import { NewBot } from '@/features/bots/components/new-bot';

export default async function NewBotPage() {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'configure')) notFound();
  const canGrant = await holdsPermission(user, 'admin');
  const [projects, problem] = await Promise.all([
    canGrant ? prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true, statusPage: { select: { enabled: true } }, helpCenters: { where: { enabled: true }, select: { id: true }, take: 1 } } }) : [],
    designProblem(user.id),
  ]);
  return (
    <NewBot
      projects={projects.map((project) => ({ id: project.id, slug: project.slug, name: project.name, open: Boolean(project.statusPage?.enabled) || project.helpCenters.length > 0 }))}
      canGrant={canGrant}
      problem={problem}
      canSetUp={permits(access, 'settings', 'configure')}
    />
  );
}
