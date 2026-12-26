import { redirect } from 'next/navigation';
import { claudeOf, readyAgentFor } from '@/services/agent/registry';
import { sessionActions } from '@/services/assistant/actions';
import { conversationScope, conversationsPage } from '@/services/assistant/conversations';
import { requireUser } from '@/services/auth/guard';
import { chatWithMessages, latestChatFor, pruneEmptyChats } from '@/services/claude/chat';
import { claudeCodeStatus } from '@/services/claude/engines';
import { isReplying } from '@/services/claude/running';
import { prisma } from '@/services/db/client';
import { filesOfMessages } from '@/services/files/store';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { AssistantScreen } from '@/features/assistant/components/assistant-screen';
import { loadProjectArea } from '@/features/projects/load';
import type { AssistantQuery } from '@/features/assistant/draft';
import { draftFromQuery } from '@/features/assistant/draft';

export default async function AssistantPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<AssistantQuery> }) {
  const { slug } = await params;
  const query = await searchParams;
  const s = typeof query.s === 'string' ? query.s : undefined;
  const analysis = typeof query.analysis === 'string' ? query.analysis : undefined;
  const [user, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'assistant')]);
  await pruneEmptyChats(project.id).catch(() => 0);
  const [chats, settings, key, cli, resources, agent, background] = await Promise.all([
    conversationsPage(project.id),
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
  const selectedId = draft ? null : s ?? chats.items[0]?.id ?? null;
  const found = selectedId ? await chatWithMessages(selectedId) : null;
  const active = found && found.projectId === project.id ? found : null;
  const [actions, files] = active ? await Promise.all([sessionActions(active.id), filesOfMessages(active.messages.map((message) => message.id))]) : [new Map(), new Map()];
  return (
    <AssistantScreen
      project={{ id: project.id, slug: project.slug }}
      chats={chats}
      active={
        active
          ? { id: active.id, title: active.title, engine: active.engine, updatedAt: active.updatedAt.getTime(), messages: active.messages.length, scope: conversationScope(active, nameOf), match: null }
          : null
      }
      messages={
        active
          ? active.messages
              .filter((message) => message.role === 'user' || message.role === 'assistant')
              .map((message) => ({
                id: message.id,
                role: message.role as 'user' | 'assistant',
                content: message.content,
                meta: (message.meta ?? null) as Record<string, unknown> | null,
                at: message.createdAt.getTime(),
                actions: actions.get(message.id) ?? [],
                files: files.get(message.id) ?? [],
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
      replying={Boolean(active && isReplying(active.id))}
      draft={draft ? { ...draft, scope: draft.resourceId ? nameOf.get(draft.resourceId) ?? null : draft.findingId ? 'finding' : null } : null}
    />
  );
}
