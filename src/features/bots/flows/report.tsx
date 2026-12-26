'use client';

import { flowOrder } from '@/core/botflow/layout';
import type { FlowDefinition } from '@/core/botflow/model';
import { stepById } from '@/core/botflow/model';
import type { FlowTiming } from '@/core/botflow/schedule';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowRunView, FlowStats } from '@/services/bots/flows';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { KIND_ICON, KIND_TONE, stepName } from './bits';
import { FlowState } from './timing';
import { FlowRuns } from './runs';

export interface FlowReportData {
  bot: { id: string; name: string };
  flow: { id: string; name: string; description: string; enabled: boolean; version: number; changed: boolean; timing: FlowTiming; definition: FlowDefinition };
  stats: FlowStats | null;
  reach: Record<string, number>;
  runs: { items: FlowRunView[]; next: string | null };
}

export function FlowReport({ data }: { data: FlowReportData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { bot, flow, stats, reach } = data;
  const started = stats?.started ?? 0;
  const steps = flowOrder(flow.definition).flatMap((id) => {
    const step = stepById(flow.definition, id);
    return step && step.kind !== 'branch' && step.kind !== 'set' ? [{ step, count: reach[step.id] ?? 0 }] : [];
  });
  const share = (count: number) => (started ? Math.min(1, count / started) : 0);
  const cards: { key: 'started' | 'finished' | 'active' | 'failed'; value: string }[] = [
    { key: 'started', value: format.number(started) },
    { key: 'finished', value: started ? `${format.number(stats?.finished ?? 0)} · ${format.percent(share(stats?.finished ?? 0), 0)}` : '0' },
    { key: 'active', value: format.number(stats?.active ?? 0) },
    { key: 'failed', value: format.number(stats?.failed ?? 0) },
  ];
  return (
    <div className="page">
      <PageHead
        eyebrow={
          <Trail
            steps={[
              { label: t('bots.title'), href: '/bots' },
              { label: bot.name, href: `/bots/${bot.id}` },
              { label: t('bots.tab.flows'), href: `/bots/${bot.id}?tab=flows` },
            ]}
          />
        }
        title={
          <span className="row wrap">
            {flow.name}
            <FlowState flow={flow} />
          </span>
        }
        lede={flow.description || t('botflow.run.lede')}
        actions={allowed('bots.flows.edit') ? <ButtonLink href={`/bots/${bot.id}/flows/${flow.id}`} variant="primary">{t('common.edit')}</ButtonLink> : null}
      />
      <div className="bot-stats">
        {cards.map((card) => (
          <div key={card.key} className="bot-stat">
            <span className="xs muted">{t(`botflow.report.${card.key}`)}</span>
            <strong>{card.value}</strong>
          </div>
        ))}
      </div>
      <Panel title={t('botflow.report.steps')} icon="split">
        <div className="stack">
          <p className="small muted">{t('botflow.report.stepsHint')}</p>
          {started ? (
            <ol className="bf-reach">
              {steps.map(({ step, count }) => (
                <li key={step.id} className={`is-${KIND_TONE[step.kind]}`}>
                  <Icon name={KIND_ICON[step.kind]} size={14} />
                  <span className="trunc">{stepName(step, t)}</span>
                  <span className="bf-reach-bar" aria-hidden="true">
                    <i style={{ width: `${Math.round(share(count) * 100)}%` }} />
                  </span>
                  <span className="xs muted">{t('botflow.report.people', { count, share: format.percent(share(count), 0) })}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="hint">{t('botflow.report.none')}</p>
          )}
        </div>
      </Panel>
      <FlowRuns botId={bot.id} flowId={flow.id} name={flow.name} first={data.runs} />
    </div>
  );
}
