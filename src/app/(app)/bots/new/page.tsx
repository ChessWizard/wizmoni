import { allows } from '@/core/auth/claims';
import { holdsPermission } from '@/services/auth/claims';
import type { AdvicePayload } from '@/core/bots/advice';
import { ownStep } from '@/services/bots/advisor-steps';
import { designProblem } from '@/services/bots/designer';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { loadConsoleFeature } from '@/features/access/load';
import { NewBot } from '@/features/bots/components/new-bot';

export default async function NewBotPage({ searchParams }: { searchParams: Promise<{ advice?: string; from?: string }> }) {
  const { user, access } = await loadConsoleFeature('bots.manage');
  const canGrant = await holdsPermission(user, 'admin');
  const { advice, from } = await searchParams;
  const [projects, problem, step, t] = await Promise.all([
    canGrant ? prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true, statusPage: { select: { enabled: true } }, helpCenters: { where: { enabled: true }, select: { id: true }, take: 1 } } }) : [],
    designProblem(user.id),
    advice ? ownStep(advice, user.id) : null,
    serverTranslator(),
  ]);
  const { input } = (step?.payload ?? {}) as Partial<AdvicePayload>;
  return (
    <NewBot
      projects={projects.map((project) => ({ id: project.id, slug: project.slug, name: project.name, open: Boolean(project.statusPage?.enabled) || project.helpCenters.length > 0 }))}
      canGrant={canGrant}
      problem={problem}
      canSetUp={allows(access, 'settings.claude')}
      fromFile={from === 'file'}
      start={step && input?.kind === 'bot.create' ? { stepId: step.id, prompt: t('bots.advisor.botPrompt', { name: input.name, brief: input.brief }) } : null}
    />
  );
}
