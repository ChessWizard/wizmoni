import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { listConversations } from '@/services/bots/conversations';
import { listMeetings } from '@/services/bots/meetings';
import { botDetail } from '@/services/bots/views';
import { BotScreen } from '@/features/bots/components/bot-screen';
import { botTab } from '@/features/bots/tabs';

export default async function BotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  if (!can(user.role, 'admin')) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const tab = botTab(query.tab);
  const [data, conversations, meetings] = await Promise.all([
    botDetail(id),
    tab === 'conversations' ? listConversations(id, { take: 30 }) : Promise.resolve(null),
    tab === 'meetings' ? listMeetings(id) : Promise.resolve(null),
  ]);
  if (!data) notFound();
  return <BotScreen data={data} tab={tab} conversations={conversations} meetings={meetings} />;
}
