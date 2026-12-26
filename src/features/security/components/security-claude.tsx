'use client';

import Link from 'next/link';
import { useCallback, useState, useTransition } from 'react';
import useSWR from 'swr';
import { describeError } from '@/core/format/errors';
import type { SecuritySubject } from '@/core/security/subjects';
import { useAllowed } from '@/features/access/components/access-provider';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { draftHref } from '@/features/assistant/draft';
import { AnalysisDetailView, FollowUpComposer, useAnalysisDetail } from '@/features/insights/components/analysis-detail';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { askSecurityAction, securityThreadAction } from '../claude-actions';

function Thread({ projectId, slug, subject, title }: { projectId: string; slug: string; subject: SecuritySubject; title: string }) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const choice = useModelChoice(projectId, 'security');
  const [pick, setPick] = useModelPick(choice);
  const [startedId, setStartedId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const thread = useSWR(['security-thread', projectId, subject.type, subject.id], () => securityThreadAction(projectId, subject), { revalidateOnFocus: false });
  const rootId = startedId ?? thread.data?.rootId ?? null;
  const root = useAnalysisDetail(rootId);
  const refreshThread = thread.mutate;
  const refreshRoot = root.mutate;
  const finished = useCallback(() => {
    void refreshThread();
    void refreshRoot();
  }, [refreshThread, refreshRoot]);
  const ask = () =>
    start(async () => {
      setProblem(null);
      try {
        const result = await askSecurityAction(projectId, subject, pick);
        if ('error' in result) setProblem(t(result.error as MessageKey));
        else setStartedId(result.id);
      } catch (failed) {
        setProblem(describeError(failed));
      }
    });
  const followUps = root.data?.followUps ?? [];
  const busy = root.data?.status === 'RUNNING' || followUps.some((item) => item.status === 'RUNNING');
  const lastDone = [...followUps].reverse().find((item) => item.status === 'SUCCEEDED')?.id ?? (root.data?.status === 'SUCCEEDED' ? root.data.id : null);
  return (
    <div className="stack">
      <p className="small muted">{t(`security.claude.about.${subject.type}`)}</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <ModelPicker choice={choice} value={pick} onChange={setPick} />
        <button type="button" className={rootId ? 'btn btn-sm' : 'btn btn-primary btn-sm'} disabled={pending || busy || thread.isLoading} onClick={ask}>
          <Icon name={pending ? 'refresh' : 'assistant'} size={14} className={pending ? 'spin' : undefined} />
          {rootId ? t('security.claude.again') : t('security.claude.start')}
        </button>
        {allowed('assistant.chat') ? (
          <Link className="btn btn-ghost btn-sm" href={draftHref(slug, { resourceId: subject.type === 'resource' ? subject.id : null, title })}>
            <Icon name="message" size={14} />
            {t('security.claude.chat')}
          </Link>
        ) : null}
      </div>
      {problem ? <div className="error-text small">{problem}</div> : null}
      {rootId ? (
        <section className="finding-claude" aria-label={t('security.claude.title')}>
          {thread.data?.at && thread.data.rootId === rootId ? <div className="xs faint">{t('security.claude.from', { at: format.dateTime(thread.data.at) })}</div> : null}
          <AnalysisDetailView key={rootId} id={rootId} onFinished={finished} onRetried={setStartedId} />
          {followUps.map((item) => (
            <div key={item.id} className="finding-claude-turn">
              <AnalysisDetailView id={item.id} onFinished={finished} hideMeta />
            </div>
          ))}
          {lastDone ? <FollowUpComposer parentId={lastDone} projectId={projectId} choice={choice} pick={pick} onPick={setPick} onStarted={() => void refreshRoot()} disabled={busy} /> : null}
        </section>
      ) : null}
    </div>
  );
}

export function SecurityClaude({ projectId, slug, subject, title }: { projectId: string; slug: string; subject: SecuritySubject; title: string }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const [open, setOpen] = useState(false);
  if (!allowed('security.claude')) return null;
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <Icon name="assistant" size={14} />
        {t('security.claude.open')}
      </button>
      {open ? (
        <Modal open onClose={() => setOpen(false)} title={t('security.claude.title')} size="lg">
          <Thread projectId={projectId} slug={slug} subject={subject} title={title} />
        </Modal>
      ) : null}
    </>
  );
}
