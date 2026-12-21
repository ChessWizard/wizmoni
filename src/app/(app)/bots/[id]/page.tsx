import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { listConversations } from '@/services/bots/conversations';
import { listMeetings } from '@/services/bots/meetings';
import { listSourceUses } from '@/services/bots/source-log';
import { listSources } from '@/services/bots/sources';
import { botDetail } from '@/services/bots/views';
import { BotScreen } from '@/features/bots/components/bot-screen';
import { botTab } from '@/features/bots/tabs';

export default async function BotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'view')) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const canConfigure = permits(access, 'bots', 'configure');
  const asked = botTab(query.tab);
  const tab = canConfigure || ['overview', 'sources', 'conversations', 'meetings'].includes(asked) ? asked : 'overview';
  const [data, conversations, meetings, sources] = await Promise.all([
    botDetail(id),
    tab === 'conversations' ? listConversations(id, { take: 30 }) : Promise.resolve(null),
    tab === 'meetings' ? listMeetings(id) : Promise.resolve(null),
    tab === 'sources' ? Promise.all([listSources(id), listSourceUses(id, { take: 30 })]).then(([list, uses]) => ({ sources: list, uses })) : Promise.resolve(null),
  ]);
  if (!data) notFound();
  return <BotScreen data={data} tab={tab} conversations={conversations} meetings={meetings} sources={sources} canConfigure={canConfigure} />;
}
