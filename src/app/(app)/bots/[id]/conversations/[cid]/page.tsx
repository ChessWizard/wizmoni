import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { conversationDetail } from '@/services/bots/conversations';
import { botById } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import { ConversationView } from '@/features/bots/components/conversation-view';

export default async function BotConversationPage({ params }: { params: Promise<{ id: string; cid: string }> }) {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'view')) notFound();
  const { id, cid } = await params;
  const [bot, detail] = await Promise.all([botById(id), conversationDetail(id, cid)]);
  if (!bot || !detail) notFound();
  const { conversation, messages } = detail;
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
      }}
    />
  );
}
