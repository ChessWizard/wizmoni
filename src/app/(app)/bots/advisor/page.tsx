import { adviceView, advisorData } from '@/services/bots/advisor';
import { getLocale } from '@/services/panel/locale';
import { loadConsoleFeature } from '@/features/access/load';
import { AdvisorPage } from '@/features/bots/advisor/advisor-page';

export default async function BotAdvisorPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const [{ user }, { c }, locale] = await Promise.all([loadConsoleFeature('bots.claude'), searchParams, getLocale()]);
  const subject = { botId: null, flowId: null };
  const [data, initial] = await Promise.all([advisorData(subject, user, locale), c ? adviceView(c, user.id, subject) : null]);
  return <AdvisorPage data={data} initial={initial} locale={locale} />;
}
