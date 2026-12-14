'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ImpactResult } from '@/core/delivery/impact';
import type { PullAnalysisView } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Markdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { analyzePullAction } from '../actions';
import { shortSha, useErrorText } from './delivery-parts';
import { RISK_TONE, RiskChip } from './pulls-view';

function Level({ value }: { value: string }) {
  const t = useTranslator();
  return <Chip tone={(RISK_TONE[value] ?? 'muted') as Tone}>{t(`delivery.pull.risk.${value}` as MessageKey)}</Chip>;
}

function Section({ title, icon, children, empty }: { title: string; icon: Parameters<typeof Icon>[0]['name']; children: React.ReactNode; empty: boolean }) {
  if (empty) return null;
  return (
    <section className="pull-impact-section">
      <h4 className="row small" style={{ gap: 6 }}>
        <Icon name={icon} size={14} />
        {title}
      </h4>
      {children}
    </section>
  );
}

function ImpactBody({ impact, names, canDraft, onUseDraft }: { impact: ImpactResult; names: Map<string, string>; canDraft: boolean; onUseDraft: (impact: ImpactResult) => void }) {
  const t = useTranslator();
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="pull-impact-head">
        <RiskChip risk={impact.risk} />
        <span className="small">{impact.riskReason}</span>
      </div>
      <p className="small pull-impact-summary">{impact.summary}</p>
      <div className="pull-impact-grid">
        <Section title={t('delivery.pull.impact.servers')} icon="server" empty={!impact.servers.length}>
          <ul className="pull-impact-list">
            {impact.servers.map((item) => (
              <li key={item.resourceId}>
                <span className="row" style={{ gap: 6 }}>
                  <b className="small">{names.get(item.resourceId) ?? item.resourceId}</b>
                  <Level value={item.risk} />
                </span>
                <span className="xs muted">{item.effect}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('delivery.pull.impact.performance')} icon="gauge" empty={!impact.performance.length}>
          <ul className="pull-impact-list">
            {impact.performance.map((item, index) => (
              <li key={index}>
                <span className="row" style={{ gap: 6 }}>
                  <b className="small">{item.concern}</b>
                  <Level value={item.severity} />
                </span>
                <span className="xs mono faint">{item.where}</span>
                <span className="xs muted">{item.evidence}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('delivery.pull.impact.breaking')} icon="alert" empty={!impact.breaking.length}>
          <ul className="pull-impact-list">
            {impact.breaking.map((item, index) => (
              <li key={index}>
                <span className="row" style={{ gap: 6 }}>
                  <b className="small">{item.what}</b>
                  <Level value={item.severity} />
                </span>
                <span className="xs muted">{t('delivery.pull.impact.who', { who: item.who })}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('delivery.pull.impact.operations')} icon="wrench" empty={!impact.operations.length}>
          <ul className="pull-impact-bullets small">
            {impact.operations.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </Section>
        <Section title={t('delivery.pull.impact.checks')} icon="flask" empty={!impact.checks.length}>
          <ul className="pull-impact-bullets small">
            {impact.checks.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </Section>
        <Section title={t('delivery.pull.impact.watch')} icon="eye" empty={!impact.watch.length}>
          <ul className="pull-impact-list">
            {impact.watch.map((item, index) => (
              <li key={index}>
                <b className="small">
                  {item.resourceId ? `${names.get(item.resourceId) ?? item.resourceId}: ` : ''}
                  {item.signal}
                </b>
                <span className="xs muted">{item.expectation}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <Section title={t('delivery.pull.impact.endpoints')} icon="api" empty={!impact.endpoints.length}>
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('delivery.pull.impact.endpoint')}</th>
                <th>{t('delivery.pull.impact.kind')}</th>
                <th>{t('delivery.pull.impact.change')}</th>
                <th>{t('delivery.pull.impact.risk')}</th>
              </tr>
            </thead>
            <tbody>
              {impact.endpoints.map((item, index) => (
                <tr key={index}>
                  <td>
                    <div className="stack" style={{ gap: 2 }}>
                      <span className="small mono">{item.name}</span>
                      {item.service ? <span className="xs faint">{item.service}</span> : null}
                    </div>
                  </td>
                  <td className="xs">{t(`delivery.pull.endpointKind.${item.kind}` as MessageKey)}</td>
                  <td className="xs">
                    {item.change}
                    {item.files.length ? <div className="faint mono">{item.files.join(', ')}</div> : null}
                  </td>
                  <td>
                    <Level value={item.risk} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <section className="pull-impact-section pull-impact-draft">
        <div className="row wrap" style={{ gap: 8, justifyContent: 'space-between' }}>
          <h4 className="row small" style={{ gap: 6 }}>
            <Icon name="message" size={14} />
            {t('delivery.pull.impact.draft')}
            <Chip tone={impact.review.verdict === 'approve' ? 'ok' : impact.review.verdict === 'request_changes' ? 'warn' : 'info'}>{t(`delivery.pull.verdict.${impact.review.verdict}` as MessageKey)}</Chip>
          </h4>
          {canDraft ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onUseDraft(impact)}>
              <Icon name="edit" size={14} />
              {t('delivery.pull.impact.useDraft')}
            </button>
          ) : null}
        </div>
        {impact.review.body ? (
          <div className="pull-markdown small">
            <Markdown text={impact.review.body} />
          </div>
        ) : null}
        {impact.review.comments.length || impact.droppedComments ? (
          <span className="xs muted">
            {t('delivery.pull.impact.inline', { count: impact.review.comments.length })}
            {impact.droppedComments ? ` · ${t('delivery.pull.impact.dropped', { count: impact.droppedComments })}` : ''}
          </span>
        ) : null}
      </section>
    </div>
  );
}

export function PullImpactPanel({
  project,
  repositoryId,
  number,
  headSha,
  analyses,
  links,
  canOperate,
  canDraft,
  onUseDraft,
}: {
  project: { id: string };
  repositoryId: string;
  number: number;
  headSha: string;
  analyses: PullAnalysisView[];
  links: { resourceId: string; name: string }[];
  canOperate: boolean;
  canDraft: boolean;
  onUseDraft: (impact: ImpactResult) => void;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const [picked, setPicked] = useState<string | null>(null);
  const choice = useModelChoice(project.id, 'pullImpact');
  const [pick, setPick] = useModelPick(choice);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const current = analyses.find((item) => item.id === picked) ?? analyses[0] ?? null;
  const names = new Map(links.map((link) => [link.resourceId, link.name]));

  const run = () => {
    setError(null);
    start(async () => {
      const result = await analyzePullAction(project.id, repositoryId, number, pick).catch(() => ({ error: 'delivery.pull.error.analysis' }));
      if ('error' in result) setError(result.error);
      else {
        setPicked(null);
        router.refresh();
      }
    });
  };

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.impact.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.impact.help')}</HelpTip>
        </span>
      }
      icon="assistant"
      className="pull-impact"
      actions={
        canOperate ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <ModelPicker choice={choice} value={pick} onChange={setPick} />
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={run}>
              <Icon name={pending ? 'refresh' : 'assistant'} size={14} className={pending ? 'spin' : undefined} />
              {current ? t('delivery.pull.impact.rerun') : t('delivery.pull.impact.run')}
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {pending ? <Notice>{t('delivery.pull.impact.running')}</Notice> : null}
        {error ? <Notice tone="crit">{errorText(error)}</Notice> : null}
        {analyses.length > 1 ? (
          <div className="row wrap" style={{ gap: 6 }}>
            <span className="xs muted">{t('delivery.pull.impact.history')}</span>
            {analyses.map((item) => (
              <button key={item.id} type="button" className={`btn btn-sm${item.id === current?.id ? ' btn-primary' : ' btn-ghost'}`} onClick={() => setPicked(item.id)}>
                {t('delivery.ago', { time: format.ago(item.at) })}
                {item.risk ? ` · ${t(`delivery.pull.risk.${item.risk}` as MessageKey)}` : item.status === 'FAILED' ? ` · ${t('delivery.pull.impact.failed')}` : ''}
              </button>
            ))}
          </div>
        ) : null}
        {!current ? (
          <p className="small muted">{t(canOperate ? 'delivery.pull.impact.empty' : 'delivery.pull.impact.emptyViewer')}</p>
        ) : current.status === 'RUNNING' ? (
          <Notice>{t('delivery.pull.impact.inProgress')}</Notice>
        ) : current.impact ? (
          <>
            {current.headSha && current.headSha !== headSha ? <Notice tone="warn">{t('delivery.pull.impact.stale', { sha: shortSha(current.headSha), head: shortSha(headSha) })}</Notice> : null}
            <ImpactBody impact={current.impact} names={names} canDraft={canDraft} onUseDraft={onUseDraft} />
            <span className="xs faint">{t('delivery.pull.impact.meta', { time: format.dateTime(current.at), by: current.by ?? '—', model: current.model ?? '—', sha: shortSha(current.headSha) || '—' })}</span>
          </>
        ) : (
          <Notice tone="crit">{t('delivery.pull.impact.failedText', { error: current.error ?? '—' })}</Notice>
        )}
      </div>
    </Panel>
  );
}
