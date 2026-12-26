import { notFound } from 'next/navigation';
import { openTabs, tabOf } from '@/core/auth/tabs';
import { adviceView, advisorData } from '@/services/bots/advisor';
import { listConversations } from '@/services/bots/conversations';
import { designProblem } from '@/services/bots/designer';
import { flowsDetail } from '@/services/bots/flow-views';
import { listMeetings } from '@/services/bots/meetings';
import { listSourceUses } from '@/services/bots/source-log';
import { listSources } from '@/services/bots/sources';
import { botDetail } from '@/services/bots/views';
import { getLocale } from '@/services/panel/locale';
import { loadConsoleArea } from '@/features/access/load';
import { BotScreen } from '@/features/bots/components/bot-screen';
import { BOT_TABS, BOT_TAB_FEATURE } from '@/features/bots/tabs';

export default async function BotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; c?: string }> }) {
  const [{ id }, query, { user, access }] = await Promise.all([params, searchParams, loadConsoleArea('bots')]);
  const tab = tabOf(query.tab, openTabs(access, BOT_TABS, BOT_TAB_FEATURE)) ?? 'overview';
  const subject = { botId: id, flowId: null };
  const [data, conversations, meetings, sources, flows, advisor] = await Promise.all([
    botDetail(id),
    tab === 'conversations' ? listConversations(id, { take: 30 }) : Promise.resolve(null),
    tab === 'meetings' ? listMeetings(id) : Promise.resolve(null),
    tab === 'sources' ? Promise.all([listSources(id), listSourceUses(id, { take: 30 })]).then(([list, uses]) => ({ sources: list, uses })) : Promise.resolve(null),
    tab === 'flows' ? Promise.all([flowsDetail(id), designProblem(user.id), getLocale()]).then(([detail, problem, locale]) => ({ detail, problem, locale })) : Promise.resolve(null),
    tab === 'claude' ? getLocale().then(async (locale) => ({ locale, data: await advisorData(subject, user, locale), initial: query.c ? await adviceView(query.c, user.id, subject) : null })) : Promise.resolve(null),
  ]);
  if (!data) notFound();
  const language = data.bot.config.language;
  return <BotScreen data={data} tab={tab} conversations={conversations} meetings={meetings} sources={sources} flows={flows ? { ...flows, locale: language === 'tr' || language === 'en' ? language : flows.locale } : null} advisor={advisor} />;
}
