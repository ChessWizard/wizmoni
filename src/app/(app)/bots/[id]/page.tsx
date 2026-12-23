import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { listConversations } from '@/services/bots/conversations';
import { designProblem } from '@/services/bots/designer';
import { flowsDetail } from '@/services/bots/flow-views';
import { listMeetings } from '@/services/bots/meetings';
import { listSourceUses } from '@/services/bots/source-log';
import { listSources } from '@/services/bots/sources';
import { botDetail } from '@/services/bots/views';
import { getLocale } from '@/services/panel/locale';
import { BotScreen } from '@/features/bots/components/bot-screen';
import { READ_TABS, botTab } from '@/features/bots/tabs';

export default async function BotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'view')) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const canConfigure = permits(access, 'bots', 'configure');
  const asked = botTab(query.tab);
  const tab = canConfigure || READ_TABS.includes(asked) ? asked : 'overview';
  const [data, conversations, meetings, sources, flows] = await Promise.all([
    botDetail(id),
    tab === 'conversations' ? listConversations(id, { take: 30 }) : Promise.resolve(null),
    tab === 'meetings' ? listMeetings(id) : Promise.resolve(null),
    tab === 'sources' ? Promise.all([listSources(id), listSourceUses(id, { take: 30 })]).then(([list, uses]) => ({ sources: list, uses })) : Promise.resolve(null),
    tab === 'flows' ? Promise.all([flowsDetail(id), designProblem(user.id), getLocale()]).then(([detail, problem, locale]) => ({ detail, problem, locale })) : Promise.resolve(null),
  ]);
  if (!data) notFound();
  const language = data.bot.config.language;
  return <BotScreen data={data} tab={tab} conversations={conversations} meetings={meetings} sources={sources} flows={flows ? { ...flows, locale: language === 'tr' || language === 'en' ? language : flows.locale } : null} canConfigure={canConfigure} />;
}
