import { redirect } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { chatSubjectOf } from '@/core/claude/subject';
import { claudeOf, readyAgentFor } from '@/services/agent/registry';
import { requireUser } from '@/services/auth/guard';
import { chatWithMessages, latestChatFor, listChats, pruneEmptyChats } from '@/services/claude/chat';
import { claudeCodeStatus } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { AssistantScreen } from '@/features/assistant/components/assistant-screen';
import { loadProject } from '@/features/projects/load';
import type { AssistantQuery } from '@/features/assistant/draft';
import { draftFromQuery } from '@/features/assistant/draft';

export default async function AssistantPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<AssistantQuery> }) {
  const { slug } = await params;
  const query = await searchParams;
  const s = typeof query.s === 'string' ? query.s : undefined;
  const analysis = typeof query.analysis === 'string' ? query.analysis : undefined;
  const [user, project] = await Promise.all([requireUser(), loadProject(slug)]);
  await pruneEmptyChats(project.id).catch(() => 0);
  const [chats, settings, key, cli, resources, agent, background] = await Promise.all([
    listChats(project.id),
    assistantSettings(),
    anthropicKey(),
    claudeCodeStatus(),
    prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }),
    readyAgentFor(user.id),
    prisma.analysis.findMany({ where: { projectId: project.id, trigger: { in: ['auto', 'review'] } }, orderBy: { createdAt: 'desc' }, take: 12 }),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));
  const asked = draftFromQuery(query, settings.chat.engine);
  const finding = asked?.findingId ? await prisma.finding.findFirst({ where: { id: asked.findingId, projectId: project.id }, select: { id: true, resourceId: true } }) : null;
  const draft = asked
    ? {
        engine: asked.engine,
        findingId: finding?.id ?? null,
        resourceId: finding ? finding.resourceId : asked.resourceId && nameOf.has(asked.resourceId) ? asked.resourceId : null,
        title: asked.title,
      }
    : null;
  if (asked?.ask && draft) {
    const earlier = await latestChatFor({ projectId: project.id, resourceId: draft.resourceId, findingId: draft.findingId, userId: user.id });
    if (earlier) redirect(`/p/${project.slug}/assistant?s=${earlier.id}`);
  }
  const summaries = chats.map((chat) => ({
    id: chat.id,
    title: chat.title,
    engine: chat.engine,
    updatedAt: chat.updatedAt.getTime(),
    messages: chat._count.messages,
    scope: chat.resourceId ? nameOf.get(chat.resourceId) ?? null : chat.findingId ? 'finding' : chatSubjectOf(chat.subject)?.label ?? null,
  }));
  const selectedId = draft ? null : s ?? summaries[0]?.id ?? null;
  const active = selectedId ? await chatWithMessages(selectedId) : null;
  return (
    <AssistantScreen
      project={{ id: project.id, slug: project.slug }}
      chats={summaries}
      active={active && active.projectId === project.id ? summaries.find((chat) => chat.id === active.id) ?? null : null}
      messages={
        active && active.projectId === project.id
          ? active.messages
              .filter((message) => message.role === 'user' || message.role === 'assistant')
              .map((message) => ({
                id: message.id,
                role: message.role as 'user' | 'assistant',
                content: message.content,
                meta: (message.meta ?? null) as Record<string, unknown> | null,
                at: message.createdAt.getTime(),
              }))
          : []
      }
      status={{
        defaultEngine: settings.chat.engine,
        apiKey: Boolean(key.key),
        claudeCode: { available: cli.available, version: cli.version, error: cli.error },
        agent: agent ? { name: agent.name, email: claudeOf(agent).email ?? null } : null,
        model: settings.chat.model,
      }}
      canOperate={can(project.role, 'operate')}
      background={background.map((row) => ({
        id: row.id,
        trigger: row.trigger === 'review' ? 'review' : 'auto',
        status: row.status,
        risk: row.actions && typeof row.actions === 'object' && 'risk' in row.actions ? String((row.actions as { risk: unknown }).risk) : null,
        summary: row.summary,
        error: row.error,
        at: row.createdAt.getTime(),
      }))}
      focus={analysis ?? null}
      draft={draft ? { ...draft, scope: draft.resourceId ? nameOf.get(draft.resourceId) ?? null : draft.findingId ? 'finding' : null } : null}
    />
  );
}
