import { notFound } from 'next/navigation';
import { readVisit } from '@/core/webchat/model';
import { windowClosesAt } from '@/core/whatsapp/outgoing';
import { conversationDetail, lastHeard } from '@/services/bots/conversation-reads';
import { botById } from '@/services/bots/repo';
import type { MovedTalk } from '@/services/bots/stores/read';
import { prisma } from '@/services/db/client';
import { loadConsoleFeature } from '@/features/access/load';
import type { WhatsAppState } from '@/features/bots/components/conversation-view';
import { ConversationView } from '@/features/bots/components/conversation-view';

async function whatsappState(talk: MovedTalk & { meta: unknown }): Promise<WhatsAppState> {
  const heard = await lastHeard(talk);
  const closesAt = windowClosesAt(heard?.at ?? null)?.getTime() ?? null;
  const { marketing } = (talk.meta ?? {}) as { marketing?: unknown };
  return { open: closesAt !== null && closesAt > Date.now(), heardAt: heard?.at.getTime() ?? null, closesAt, marketing: marketing === 'stopped' || marketing === 'allowed' ? marketing : null };
}

export default async function BotConversationPage({ params }: { params: Promise<{ id: string; cid: string }> }) {
  await loadConsoleFeature('bots.conversations');
  const { id, cid } = await params;
  const [bot, detail] = await Promise.all([botById(id), conversationDetail(id, cid)]);
  if (!bot || !detail) notFound();
  const { conversation, messages, older, unread } = detail;
  const project = conversation.projectId ? await prisma.project.findUnique({ where: { id: conversation.projectId }, select: { slug: true, name: true } }) : null;
  return (
    <ConversationView
      data={{
        bot: { id: bot.id, name: bot.name },
        id: conversation.id,
        provider: conversation.provider,
        title: conversation.title,
        contactName: conversation.contactName,
        contactKey: conversation.contactKey,
        project,
        status: conversation.status,
        messageCount: conversation.messageCount,
        createdAt: conversation.createdAt.getTime(),
        lastMessageAt: conversation.lastMessageAt.getTime(),
        messages,
        older,
        unread,
        visit: conversation.provider === 'web' ? readVisit(conversation.meta) : null,
        whatsapp: conversation.provider === 'whatsapp' ? await whatsappState(conversation) : null,
      }}
    />
  );
}
