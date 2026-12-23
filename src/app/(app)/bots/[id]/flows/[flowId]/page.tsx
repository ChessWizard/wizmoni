import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { designProblem } from '@/services/bots/designer';
import { flowEditor } from '@/services/bots/flow-views';
import { flowById, flowRuns, flowStats, stepReach } from '@/services/bots/flows';
import { botById } from '@/services/bots/repo';
import { getLocale } from '@/services/panel/locale';
import { FlowEditor } from '@/features/bots/flows/editor';
import { FlowReport } from '@/features/bots/flows/report';

export default async function BotFlowPage({ params, searchParams }: { params: Promise<{ id: string; flowId: string }>; searchParams: Promise<{ view?: string }> }) {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'view')) notFound();
  const [{ id, flowId }, query, locale] = await Promise.all([params, searchParams, getLocale()]);
  const bot = await botById(id);
  if (!bot) notFound();
  const canConfigure = permits(access, 'bots', 'configure');
  if (!canConfigure || query.view === 'runs') {
    const [flow, stats, reach, runs] = await Promise.all([flowById(id, flowId), flowStats(id), stepReach(flowId), flowRuns(id, flowId)]);
    if (!flow) notFound();
    const { name, description, enabled, version, changed, definition } = flow;
    return <FlowReport data={{ bot: { id: bot.id, name: bot.name }, flow: { id: flow.id, name, description, enabled, version, changed, definition }, stats: stats.get(flowId) ?? null, reach, runs }} canConfigure={canConfigure} />;
  }
  const [data, problem] = await Promise.all([flowEditor(bot, flowId), designProblem(user.id)]);
  if (!data) notFound();
  return <FlowEditor key={data.flow.id} data={data} problem={problem} locale={locale} />;
}
