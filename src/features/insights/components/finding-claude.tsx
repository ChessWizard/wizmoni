'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition } from 'react';
import useSWR from 'swr';
import { describeError } from '@/core/format/errors';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { askFindingAction, findingThreadAction } from '../claude-actions';
import { AnalysisDetailView, FollowUpComposer, useAnalysisDetail } from './analysis-detail';

interface Shown {
  findingId: string;
  open: boolean;
  rootId: string | null;
}

export function FindingClaude({
  projectId,
  slug,
  findingId,
}: {
  projectId: string;
  slug: string;
  findingId: string;
  resourceId?: string | null;
  title?: string;
}) {
  const t = useTranslator();
  const router = useRouter();
  const choice = useModelChoice(projectId, 'analysis');
  const [pick, setPick] = useModelPick(choice);
  const [shown, setShown] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<{ findingId: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const thread = useSWR(['finding-thread', findingId], ([, id]: [string, string]) => findingThreadAction(id), { revalidateOnFocus: false });
  const mine = shown?.findingId === findingId ? shown : null;
  const rootId = mine?.rootId ?? thread.data?.rootId ?? null;
  const open = mine?.open ?? false;
  const root = useAnalysisDetail(open ? rootId : null);
  const refreshThread = thread.mutate;
  const refreshRoot = root.mutate;
  const finished = useCallback(() => {
    void refreshThread();
    void refreshRoot();
    router.refresh();
  }, [refreshThread, refreshRoot, router]);

  const ask = (fresh: boolean) =>
    start(async () => {
      setProblem(null);
      try {
        const result = await askFindingAction(findingId, pick, fresh);
        if ('error' in result) {
          setProblem({ findingId, text: t(result.error as MessageKey) });
          return;
        }
        setShown({ findingId, open: true, rootId: result.id });
        void refreshThread();
        if (result.reused) router.refresh();
      } catch (failed) {
        setProblem({ findingId, text: describeError(failed) });
      }
    });

  const toggle = () => {
    if (!rootId) return ask(false);
    setShown({ findingId, open: !open, rootId });
  };

  const followUps = root.data?.followUps ?? [];
  const busy = root.data?.status === 'RUNNING' || followUps.some((item) => item.status === 'RUNNING');
  const lastDone = [...followUps].reverse().find((item) => item.status === 'SUCCEEDED')?.id ?? (root.data?.status === 'SUCCEEDED' ? root.data.id : null);
  const error = problem?.findingId === findingId ? problem.text : null;
  const count = thread.data?.followUps ?? 0;

  return (
    <>
      <button type="button" className="btn btn-primary" onClick={toggle} disabled={pending} aria-expanded={open}>
        {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="assistant" size={16} />}
        {rootId ? (open ? t('claudeAsk.hide') : t('claudeAsk.show')) : t('claudeAsk.ask')}
        {rootId && !open && thread.data?.running ? <span className="typing small-typing"><i /><i /><i /></span> : null}
        {rootId && !open && count ? <span className="faint xs">· {t('claudeAsk.followUpCount', { count })}</span> : null}
      </button>
      {error && !open ? <span className="error-text xs">{error}</span> : null}
      {open && rootId ? (
        <section className="finding-claude" aria-label={t('claudeAsk.title')}>
          <header className="row spread wrap finding-claude-head">
            <span className="row" style={{ gap: 6, minWidth: 0 }}>
              <Icon name="assistant" size={15} />
              <b className="small">{t('claudeAsk.title')}</b>
            </span>
            <span className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" disabled={pending || busy} onClick={() => ask(true)} title={t('claudeAsk.againHint')}>
                {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="refresh" size={13} />}
                {t('claudeAsk.again')}
              </button>
              <Link className="btn btn-sm btn-ghost" href={`/p/${slug}/insights?tab=analyses&a=${rootId}`}>
                <Icon name="external" size={13} />
                {t('claudeAsk.openAnalyses')}
              </Link>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShown({ findingId, open: false, rootId })} aria-label={t('common.close')} title={t('common.close')}>
                <Icon name="x" size={13} />
              </button>
            </span>
          </header>
          <div className="xs faint">{t('claudeAsk.scope')}</div>
          <AnalysisDetailView key={rootId} id={rootId} onFinished={finished} onRetried={(id) => setShown({ findingId, open: true, rootId: id })} />
          {followUps.map((item) => (
            <div key={item.id} className="finding-claude-turn">
              <AnalysisDetailView id={item.id} onFinished={finished} hideMeta />
            </div>
          ))}
          {lastDone ? <FollowUpComposer parentId={lastDone} projectId={projectId} choice={choice} pick={pick} onPick={setPick} onStarted={() => void refreshRoot()} disabled={busy} /> : null}
          {error ? <div className="error-text xs">{error}</div> : null}
        </section>
      ) : null}
    </>
  );
}
