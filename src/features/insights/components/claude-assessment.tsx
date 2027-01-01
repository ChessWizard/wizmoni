'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import useSWR from 'swr';
import type { AssessmentItem } from '@/core/claude/assessment';
import { expectedDay } from '@/core/claude/assessment';
import type { PeriodicAnalysis } from '@/core/claude/periodic';
import { describeError } from '@/core/format/errors';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import type { AssessmentPayload } from '../claude-actions';
import { assessmentAction, runAssessmentAction } from '../claude-actions';
import { AssessmentBody, FailureBox, SourceLegend, useCalendarDay } from './claude-parts';

export function useAssessment(projectId: string, analysis: PeriodicAnalysis) {
  return useSWR<AssessmentPayload | null>(['assessment', projectId, analysis], ([, project, kind]: [string, string, string]) => assessmentAction(project, kind), {
    refreshInterval: (latest) => (latest?.current?.status === 'RUNNING' ? 4000 : 0),
    revalidateOnFocus: false,
  });
}

export function useAssessmentItems(projectId: string, analysis: PeriodicAnalysis): { items: Map<string, AssessmentItem>; at: number | null } {
  const { data } = useAssessment(projectId, analysis);
  return useMemo(() => {
    const latest = data?.latest ?? null;
    return { items: new Map((latest?.assessment?.items ?? []).filter((item) => item.ref).map((item) => [item.ref, item])), at: latest ? (latest.finishedAt ?? latest.createdAt) : null };
  }, [data]);
}

export function ClaudeNote({ item }: { item: AssessmentItem | null | undefined }) {
  const t = useTranslator();
  const day = useCalendarDay();
  if (!item) return null;
  const at = expectedDay(item);
  return (
    <div className="claude-note xs" title={item.detail}>
      <Icon name="assistant" size={11} />
      <span>{at ? t('assessment.claudeSays', { date: day(at) }) : t('assessment.claudeNoDate')}</span>
      <span className="faint">· {t(`assessment.estimate.${item.estimate}` as MessageKey)}</span>
    </div>
  );
}

function Schedule({ data }: { data: AssessmentPayload }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const schedule = data.schedule;
  const wait = schedule.nextAt !== null ? Math.round((schedule.nextAt - now) / 1000) : null;
  if (!schedule.hasKey) return <Notice tone="warn">{t('assessment.noKey')}</Notice>;
  if (!schedule.enabled || !schedule.inScope)
    return (
      <div className="row wrap small muted" style={{ gap: 8 }}>
        <span>{schedule.enabled ? t('assessment.outOfScope') : t('assessment.off')}</span>
        <Link className="btn btn-sm btn-ghost" href="/settings?tab=assistant">
          <Icon name="settings" size={13} />
          {t('assessment.openSettings')}
        </Link>
      </div>
    );
  return (
    <div className="row wrap xs faint" style={{ gap: 8 }}>
      <Chip tone="accent">
        <Icon name="clock" size={11} />
        {wait !== null && wait > 0 ? t('assessment.schedule', { hours: schedule.everyHours, when: format.duration(wait) }) : t('assessment.scheduleDue', { hours: schedule.everyHours })}
      </Chip>
      <span>{t('assessment.budget', { used: schedule.used, limit: schedule.limit })}</span>
      <span>
        {schedule.model} · {t(`settings.effort.${schedule.effort}` as MessageKey)}
      </span>
    </div>
  );
}

export function ClaudeAssessment({ projectId, slug, analysis, refLabel, computedAt }: { projectId: string; slug: string; analysis: PeriodicAnalysis; refLabel?: (ref: string) => string | null; computedAt?: number | null }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error, mutate } = useAssessment(projectId, analysis);
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const running = data?.current?.status === 'RUNNING';
  const run = () =>
    start(async () => {
      setProblem(null);
      try {
        const result = await runAssessmentAction(projectId, analysis);
        if ('error' in result) setProblem(t(result.error as MessageKey));
        await mutate();
      } catch (failed) {
        setProblem(describeError(failed));
      }
    });
  const latest = data?.latest ?? null;
  return (
    <Panel
      title={t(`assessment.title.${analysis}` as MessageKey)}
      icon="assistant"
      className="claude-assessment"
      actions={
        data?.canRun && data.schedule.hasKey ? (
          <button type="button" className="btn btn-sm" onClick={run} disabled={pending || running}>
            {pending || running ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="play" size={13} />}
            {t('assessment.runNow')}
          </button>
        ) : null
      }
    >
      <div className="stack">
        <div className="xs muted">{t(`assessment.about.${analysis}` as MessageKey)}</div>
        {error ? <div className="error-text small">{describeError(error)}</div> : null}
        {data === undefined && !error ? <div className="muted small">{t('common.loading')}</div> : null}
        {data ? <Schedule data={data} /> : null}
        {problem ? <div className="error-text xs">{problem}</div> : null}
        {running ? (
          <div className="row wrap muted small">
            <span className="typing">
              <i />
              <i />
              <i />
            </span>
            {t('assessment.running')}
          </div>
        ) : null}
        {data?.current?.status === 'FAILED' ? (
          <FailureBox error={data.current.error} retry={data.canRun ? () => runAssessmentAction(projectId, analysis) : null} onRetried={() => void mutate()} />
        ) : null}
        {latest?.assessment ? (
          <>
            <SourceLegend measured={{ window: latest.window }} computed={computedAt ?? null} claude={latest.finishedAt ?? latest.createdAt} />
            <AssessmentBody assessment={latest.assessment} refLabel={refLabel} />
            <div className="row wrap xs faint" style={{ gap: 8 }}>
              <span>
                {t('assessment.produced', { time: format.dateTime(latest.finishedAt ?? latest.createdAt) })} · {latest.model ?? '—'} · {t(`analyses.trigger.${latest.trigger}` as MessageKey)}
              </span>
              <Link href={`/p/${slug}/insights?tab=analyses&a=${latest.id}`}>{t('assessment.openAnalysis')}</Link>
              <ExportMenu of="analysis" id={latest.id} />
            </div>
          </>
        ) : data && !running ? (
          <div className="muted small">{t('assessment.none')}</div>
        ) : null}
      </div>
    </Panel>
  );
}
