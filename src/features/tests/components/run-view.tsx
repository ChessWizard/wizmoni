'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { NOT_STORED } from '@/core/tests/assertions';
import { isLoadType } from '@/core/tests/model';
import type { StepResult } from '@/core/tests/model';
import { isRisky } from '@/core/tests/risk';
import { useAllowed } from '@/features/access/components/access-provider';
import type { RunDetail, RunRow } from '@/services/tests/runs';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { AreaChart } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { abortTestRunAction, acceptBaselineAction, startTestRunAction } from '../actions';
import { RiskChip, RunState, StepChip, TargetChip, endReasonText, errorText, typeLabel, useSeconds } from './shared';
import { RunTable } from './tests-overview';

function StepDetail({ step }: { step: StepResult }) {
  const t = useTranslator();
  return (
    <div className="stack" style={{ gap: 8, padding: '4px 0 8px' }}>
      {step.error ? <div className="error-text small">{step.error}</div> : null}
      {step.assertions.length ? (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('tests.run.assertion')}</th>
                <th>{t('tests.run.actual')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {step.assertions.map((outcome, index) => (
                <tr key={index}>
                  <td className="mono xs">{outcome.label}</td>
                  <td className="mono xs">{outcome.actual === NOT_STORED ? t('tests.run.notStored') : outcome.actual}</td>
                  <td>{outcome.ok ? <Chip tone="ok">{t('tests.stepState.passed')}</Chip> : <Chip tone="crit">{t('tests.stepState.failed')}</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {step.diff.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="label">{t('tests.run.diff')}</span>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('tests.run.change')}</th>
                  <th>{t('tests.run.path')}</th>
                  <th>{t('tests.run.expected')}</th>
                  <th>{t('tests.run.actual')}</th>
                </tr>
              </thead>
              <tbody>
                {step.diff.map((entry, index) => (
                  <tr key={index}>
                    <td>
                      <Chip tone={entry.breaking ? 'crit' : 'muted'}>{t(`tests.diff.${entry.kind}` as MessageKey)}</Chip>
                    </td>
                    <td className="mono xs">{entry.path}</td>
                    <td className="mono xs">{entry.expected}</td>
                    <td className="mono xs">{entry.actual}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {step.issues.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="label">{t('tests.run.issues')}</span>
          {step.issues.map((issue, index) => (
            <span key={index} className="xs mono">
              {issue.path} — {issue.message}
            </span>
          ))}
        </div>
      ) : null}
      {!step.error && !step.assertions.length && !step.diff.length && !step.issues.length ? <span className="xs faint">{t('tests.run.noDetail')}</span> : null}
    </div>
  );
}

function StepRows({ steps }: { steps: StepResult[] }) {
  const t = useTranslator();
  const format = useFormat();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="stack" style={{ gap: 0 }}>
      {steps.map((step) => {
        const expanded = open === step.index;
        return (
          <div key={step.index} style={{ borderBottom: '1px solid var(--line-1)' }}>
            <button type="button" className="row spread wrap" style={{ width: '100%', gap: 8, padding: '8px 2px', background: 'none', border: 0, color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }} onClick={() => setOpen(expanded ? null : step.index)} aria-expanded={expanded}>
              <span className="row" style={{ gap: 8, minWidth: 0, flex: '1 1 260px' }}>
                <StepChip state={step.state} />
                <b className="small">{step.name}</b>
                <span className="xs faint mono trunc">{step.target}</span>
              </span>
              <span className="row" style={{ gap: 8 }}>
                {step.status !== null ? <span className="xs mono">{step.status}</span> : null}
                {step.diff.some((entry) => entry.breaking) ? <Chip tone="crit">{t('tests.run.changed')}</Chip> : step.diff.length ? <Chip tone="muted">{t('tests.run.drift', { count: step.diff.length })}</Chip> : null}
                <span className="xs faint">{step.ms !== null ? `${format.number(step.ms)} ms` : ''}</span>
                <Icon name="down" size={13} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
              </span>
            </button>
            {expanded ? <StepDetail step={step} /> : null}
          </div>
        );
      })}
    </div>
  );
}

function LoadPanel({ project, detail }: { project: { slug: string }; detail: RunDetail }) {
  const t = useTranslator();
  const format = useFormat();
  const base = detail.startedAt;
  const series = useMemo(() => {
    const at = (second: number) => base + second * 1000;
    return {
      sent: detail.points.map((point) => ({ at: at(point.at), value: point.sent })),
      failed: detail.points.map((point) => ({ at: at(point.at), value: point.failed })),
      p50: detail.points.filter((point) => point.p50 !== null).map((point) => ({ at: at(point.at), value: point.p50 as number })),
      p95: detail.points.filter((point) => point.p95 !== null).map((point) => ({ at: at(point.at), value: point.p95 as number })),
      p99: detail.points.filter((point) => point.p99 !== null).map((point) => ({ at: at(point.at), value: point.p99 as number })),
    };
  }, [detail.points, base]);
  const summary = detail.summary;
  return (
    <Panel title={t('tests.run.load')} icon="gauge" actions={detail.loadTestId ? <Link className="btn btn-sm btn-ghost" href={`/p/${project.slug}/tests/loadtests/${detail.loadTestId}`}>{t('tests.run.loadTest')}</Link> : null}>
      <div className="stack" style={{ gap: 12 }}>
        <Kv
          items={[
            [t('tests.run.requests'), format.number(summary.requests)],
            [t('tests.run.errorPct'), summary.errorPct === null ? '—' : format.percent(summary.errorPct / 100, 2)],
            [t('tests.run.p95'), summary.p95 === null ? '—' : `${format.number(summary.p95)} ms`],
            [t('tests.run.peak'), format.rate(summary.peakRps)],
            ...(detail.type === 'stress' ? ([[t('tests.run.breaking'), summary.breakingRps === null ? t('tests.run.notBroken') : format.rate(summary.breakingRps)]] as [string, string][]) : []),
          ]}
        />
        <div className="grid cols-2 align-start">
          <div className="stack" style={{ gap: 4 }}>
            <span className="label">{t('tests.run.rate')}</span>
            <AreaChart
              height={180}
              format={(value) => format.number(value)}
              empty={t('tests.run.noPoints')}
              series={[
                { label: t('tests.chart.sent'), color: 'var(--accent)', points: series.sent },
                { label: t('tests.chart.failed'), color: 'var(--crit)', points: series.failed },
              ]}
            />
          </div>
          <div className="stack" style={{ gap: 4 }}>
            <span className="label">{t('tests.run.latency')}</span>
            <AreaChart
              height={180}
              format={(value) => `${format.number(value)} ms`}
              empty={t('tests.run.noPoints')}
              lines={detail.target === 'existing' && detail.plan?.settings?.guardrails ? [{ label: t('tests.guard.p95'), value: detail.plan.settings.guardrails.abortP95Ms, tone: 'crit' }] : []}
              series={[
                { label: 'p50', color: 'var(--ok)', points: series.p50 },
                { label: 'p95', color: 'var(--warn)', points: series.p95 },
                { label: 'p99', color: 'var(--crit)', points: series.p99, dashed: true },
              ]}
            />
          </div>
        </div>
      </div>
    </Panel>
  );
}

export function RunView({ project, detail, history }: { project: { id: string; slug: string }; detail: RunDetail; history: RunRow[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const seconds = useSeconds();
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const running = detail.status === 'running';
  const elapsed = ((detail.endedAt ?? now) - detail.startedAt) / 1000;
  const hasDiff = detail.steps.some((step) => step.diff.length > 0);
  const canRepeat = allowed('tests.runs.start') && detail.scenarioExists && detail.scenarioId && !running && (detail.target === 'sandbox' || !isRisky(detail.level) || allowed('tests.runs.production'));
  const waiting = running && detail.target === 'sandbox' && detail.summary.seq < 0 && !detail.summary.services.length;
  return (
    <div className="stack-lg">
      <AutoRefresh when={running} everyMs={2000} />
      <div className="row spread wrap" style={{ gap: 8 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <RunState status={detail.status} verdict={detail.verdict} />
          <TargetChip target={detail.target} />
          <RiskChip level={detail.level} />
          <span className="small muted">{typeLabel(t, detail.type)}</span>
          {detail.endReason && detail.endReason !== 'finished' ? <span className="small muted">{endReasonText(t, detail.endReason)}</span> : null}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {running && allowed('tests.runs.start') ? (
            <ConfirmButton
              variant="danger"
              small
              icon="stop"
              label={t('tests.run.abort')}
              title={t('tests.run.abortTitle')}
              body={t('tests.run.abortBody')}
              confirmLabel={t('tests.run.abort')}
              onConfirm={async () => {
                const result = await abortTestRunAction(project.id, detail.id);
                if ('error' in result) setError(result.error);
                router.refresh();
              }}
            />
          ) : null}
          {canRepeat && detail.scenarioId ? (
            isRisky(detail.level) && detail.target === 'existing' ? (
              <Link className="btn btn-sm" href={`/p/${project.slug}/tests/scenarios/${detail.scenarioId}?run=1`}>
                <Icon name="play" size={13} />
                {t('tests.run.again')}
              </Link>
            ) : (
              <ActionButton
                small
                icon="play"
                action={async () => {
                  const scenarioId = detail.scenarioId as string;
                  const result = await startTestRunAction(project.id, scenarioId, { target: detail.target });
                  if ('error' in result) throw new Error(errorText(t, result.error));
                  router.push(`/p/${project.slug}/tests/runs/${result.runId}`);
                }}
              >
                {t('tests.run.again')}
              </ActionButton>
            )
          ) : null}
        </div>
      </div>
      {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}
      {waiting ? <Notice tone="info">{t('tests.run.waiting')}</Notice> : null}
      {detail.summary.baselineRecorded ? <Notice tone="info">{t('tests.run.baselineRecorded')}</Notice> : null}

      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">{t('tests.run.duration')}</span>
          <span className="tile-value small">{seconds(elapsed)}</span>
          <span className="tile-sub">{format.dateTime(detail.startedAt)}</span>
        </div>
        <div className={`panel tile ${detail.summary.failed ? 'crit' : detail.summary.passed ? 'ok' : ''}`}>
          <span className="tile-label">{t('tests.run.steps')}</span>
          <span className="tile-value small">{t('tests.stepsCount', { passed: detail.summary.passed, failed: detail.summary.failed })}</span>
          <span className="tile-sub">{t('tests.run.skipped', { count: detail.summary.skipped })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('tests.run.trigger')}</span>
          <span className="tile-value small">{t(`tests.trigger.${detail.trigger === 'schedule' ? 'schedule' : 'manual'}`)}</span>
          <span className="tile-sub">{detail.scenarioId && detail.scenarioExists ? <Link href={`/p/${project.slug}/tests/scenarios/${detail.scenarioId}`}>{t('tests.run.scenario')}</Link> : t('tests.run.scenarioGone')}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('tests.run.resource')}</span>
          <span className="tile-value small">{detail.resourceName ?? '—'}</span>
          <span className="tile-sub mono">{detail.summary.fingerprint ? `${t('tests.sandbox.fingerprint')} ${detail.summary.fingerprint}` : ''}</span>
        </div>
      </div>

      {detail.summary.services.length ? (
        <Panel title={t('tests.run.services')} icon="layers">
          <div className="row wrap" style={{ gap: 8 }}>
            {detail.summary.services.map((service) => (
              <Chip key={service.name} tone={service.state === 'ready' ? 'ok' : service.state === 'failed' ? 'crit' : 'accent'}>
                {service.name} · {t(`tests.service.${service.state}` as MessageKey)}
                {service.ms !== null ? ` · ${seconds(service.ms / 1000)}` : ''}
              </Chip>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel
        title={t('tests.run.steps')}
        icon="flows"
        actions={
          allowed('tests.runs.baselines') && !running && hasDiff && detail.scenarioExists ? (
            <ConfirmButton
              small
              icon="bookmark"
              label={t('tests.run.accept')}
              title={t('tests.run.acceptTitle')}
              body={t('tests.run.acceptBody')}
              confirmLabel={t('tests.run.accept')}
              onConfirm={async () => {
                const result = await acceptBaselineAction(project.id, detail.id);
                if ('error' in result) setError(result.error);
                router.refresh();
              }}
            />
          ) : null
        }
      >
        <StepRows steps={detail.steps} />
      </Panel>

      {isLoadType(detail.type) ? <LoadPanel project={project} detail={detail} /> : null}

      <Panel title={t('tests.run.log')} icon="logs">
        {detail.logs.length ? (
          <div className="log-list">
            {[...detail.logs].reverse().map((entry, index) => (
              <div key={index} className={`log-line level-${entry.level}`} style={{ padding: '6px 12px' }}>
                <span className="log-time xs mono">{format.dateTime(entry.at)}</span> <span className="log-text small">{entry.text}</span>
              </div>
            ))}
          </div>
        ) : (
          <Empty title={t('tests.run.noLogs')} />
        )}
      </Panel>

      {history.length > 1 ? (
        <Panel title={t('tests.run.history')} icon="clock">
          <RunTable project={project} rows={history} />
        </Panel>
      ) : null}
    </div>
  );
}

export function RunsView({ project, rows }: { project: { slug: string }; rows: RunRow[] }) {
  const t = useTranslator();
  const running = rows.some((row) => row.status === 'running');
  return (
    <Panel title={t('tests.runs.title')} icon="logs">
      <AutoRefresh when={running} everyMs={4000} />
      {rows.length ? <RunTable project={project} rows={rows} /> : <Empty title={t('tests.overview.noRuns')} body={t('tests.overview.noRunsBody')} />}
    </Panel>
  );
}
