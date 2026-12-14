'use client';

import { Fragment, useEffect, useState } from 'react';
import type { CheckStatus, WatchResult } from '@/core/delivery/regression';
import { describeMetric } from '@/core/metrics/catalog';
import type { CheckView, WatchView } from '@/services/delivery/regression';
import type { Locale } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Panel } from '@/shared/ui/primitives';

const STATUS_TONE: Record<CheckStatus, Tone> = { ok: 'ok', regressed: 'warn', nodata: 'muted', superseded: 'muted' };

export function metricLabel(locale: Locale, key: string): string {
  const doc = describeMetric(key);
  const label = doc.id ? translateDynamic(locale, `metricDoc.${doc.id}`, undefined, key) : key;
  return doc.name ? `${label} · ${doc.name}` : label;
}

export function CheckChip({ status }: { status: CheckStatus | 'pending' }) {
  const t = useTranslator();
  if (status === 'pending') {
    return (
      <Chip tone="info">
        <Icon name="clock" size={12} />
        {t('delivery.watch.status.pending')}
      </Chip>
    );
  }
  return (
    <Chip tone={STATUS_TONE[status]}>
      <Icon name={status === 'ok' ? 'check' : status === 'regressed' ? 'alert' : 'info'} size={12} />
      {t(`delivery.watch.status.${status}` as MessageKey)}
    </Chip>
  );
}

export function ResultsTable({ results }: { results: WatchResult[] }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  if (!results.length) return <p className="xs muted">{t('delivery.watch.noResults')}</p>;
  return (
    <table className="table compact delivery-results">
      <thead>
        <tr>
          <th>{t('delivery.watch.metric')}</th>
          <th className="right">{t('delivery.watch.before')}</th>
          <th className="right">{t('delivery.watch.after')}</th>
          <th className="right">{t('delivery.watch.change')}</th>
          <th>{t('delivery.watch.verdict')}</th>
        </tr>
      </thead>
      <tbody>
        {results.map((result) => (
          <tr key={result.key}>
            <td className="small" title={result.key}>
              {metricLabel(locale, result.key)}
            </td>
            <td className="right num xs">{format.number(result.before, 2)}</td>
            <td className="right num xs">{format.number(result.after, 2)}</td>
            <td className={`right num xs${result.regressed ? ' warn-text' : ''}`}>{result.changePct === null ? '—' : `${result.changePct > 0 ? '+' : ''}${format.number(result.changePct, 1)}%`}</td>
            <td className="xs">{result.regressed ? <span className="warn-text">{t(result.worse === 'up' ? 'delivery.watch.worseUp' : 'delivery.watch.worseDown')}</span> : <span className="muted">{t('delivery.watch.within')}</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function changes(locale: Locale, check: CheckView): string {
  const list = check.results.filter((result) => result.regressed);
  const shown = (list.length ? list : check.results).slice(0, 3);
  return shown.map((result) => `${metricLabel(locale, result.key)} ${result.changePct === null ? '' : `${result.changePct > 0 ? '+' : ''}${Math.round(result.changePct)}%`}`.trim()).join(' · ');
}

export function RegressionPanel({ watch, openDeploy, onRun }: { watch: WatchView; openDeploy: string | null; onRun: (runId: string) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [open, setOpen] = useState<string | null>(openDeploy);

  useEffect(() => {
    if (!openDeploy) return;
    document.getElementById(`deploy-check-${openDeploy}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [openDeploy]);

  const title = (
    <span className="row" style={{ gap: 6 }}>
      {t('delivery.watch.title')}
      <HelpTip label={t('delivery.help.aria')}>{t('delivery.watch.help')}</HelpTip>
    </span>
  );

  if (!watch.checks.length && !watch.pending.length) {
    return (
      <Panel title={title} icon="pulse">
        <p className="small muted">{t('delivery.watch.empty')}</p>
      </Panel>
    );
  }

  return (
    <Panel
      title={title}
      icon="pulse"
      actions={
        <span className="row wrap xs muted" style={{ gap: 10 }}>
          <span>{t('delivery.watch.countOk', { count: watch.counts.ok })}</span>
          <span className={watch.counts.regressed ? 'warn-text' : undefined}>{t('delivery.watch.countRegressed', { count: watch.counts.regressed })}</span>
          {watch.pending.length ? <span>{t('delivery.watch.countPending', { count: watch.pending.length })}</span> : null}
        </span>
      }
    >
      <div className="table-wrap">
        <table className="table compact">
          <thead>
            <tr>
              <th>{t('delivery.field.resource')}</th>
              <th>{t('delivery.watch.deploy')}</th>
              <th>{t('delivery.field.state')}</th>
              <th>{t('delivery.watch.changes')}</th>
              <th aria-label={t('delivery.field.actions')} />
            </tr>
          </thead>
          <tbody>
            {watch.pending.map((item) => (
              <tr key={item.deployId} id={`deploy-check-${item.deployId}`}>
                <td className="small">
                  <b>{item.resource}</b>
                </td>
                <td className="xs" title={format.dateTime(item.at)}>
                  {t('delivery.ago', { time: format.ago(item.at) })}
                </td>
                <td>
                  <CheckChip status="pending" />
                </td>
                <td className="xs muted">{t('delivery.watch.due', { time: format.dateTime(item.dueAt) })}</td>
                <td />
              </tr>
            ))}
            {watch.checks.map((check) => {
              const expanded = open === check.deployId;
              return (
                <Fragment key={check.id}>
                  <tr id={`deploy-check-${check.deployId}`} className={`clickable${expanded ? ' is-open' : ''}`} onClick={() => setOpen(expanded ? null : check.deployId)}>
                    <td className="small">
                      <b>{check.resource}</b>
                    </td>
                    <td className="xs">
                      <div className="stack" style={{ gap: 2 }}>
                        <span title={format.dateTime(check.at)}>{t('delivery.ago', { time: format.ago(check.at) })}</span>
                        <span className="faint mono">
                          {check.revision ? check.revision.slice(0, 7) : translateDynamic(locale, `deploy.source.${check.source}`, undefined, check.source)}
                          {check.author ? ` · ${check.author}` : ''}
                        </span>
                      </div>
                    </td>
                    <td>
                      <CheckChip status={check.status} />
                    </td>
                    <td className="xs muted delivery-title">{check.status === 'superseded' ? t('delivery.watch.supersededText') : changes(locale, check) || t('delivery.watch.noResults')}</td>
                    <td className="right">
                      <Icon name={expanded ? 'down' : 'chevron'} size={14} />
                    </td>
                  </tr>
                  {expanded ? (
                    <tr className="delivery-check-detail">
                      <td colSpan={5}>
                        <div className="stack" style={{ gap: 8 }}>
                          <span className="xs muted">
                            {t('delivery.watch.window', { minutes: 30 })}
                            {check.description ? ` · ${check.description}` : ''}
                          </span>
                          <ResultsTable results={check.results} />
                          {check.pipelineRunId || check.link ? (
                            <span className="row wrap" style={{ gap: 8 }}>
                              {check.pipelineRunId ? (
                                <button type="button" className="btn btn-sm" onClick={() => onRun(check.pipelineRunId!)}>
                                  <Icon name="activity" size={14} />
                                  {t('delivery.watch.openRun')}
                                </button>
                              ) : null}
                              {check.link ? (
                                <a className="btn btn-sm btn-ghost" href={check.link} target="_blank" rel="noreferrer">
                                  <Icon name="external" size={14} />
                                  {t('delivery.watch.openLink')}
                                </a>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
