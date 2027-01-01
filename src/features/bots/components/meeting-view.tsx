'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { toPlain } from '@/core/meet/format';
import { MEETING_STATUSES, meetingOpen } from '@/core/meet/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { AnswerMeta } from '@/services/bots/answer';
import type { MeetingDetail, UtteranceView } from '@/services/bots/meetings';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteMeetingAction, leaveMeetingAction, refreshMeetingAction, reportMeetingAction, setActionItemAction } from '../meeting-actions';
import { MEETING_TONE, REPORT_TONE } from './bot-bits';
import { meetingModeOf, meetingStatusOf } from './bot-meetings';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { AnswerMetaLine, SourcesUsed } from './bot-overview';

export interface MeetingData {
  bot: { id: string; name: string };
  meeting: MeetingDetail;
}

function clock(at: number, startedAt: number | null): string {
  if (startedAt === null || at < startedAt) return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const seconds = Math.floor((at - startedAt) / 1000);
  const hours = Math.floor(seconds / 3600);
  const rest = `${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return hours ? `${hours}:${rest}` : rest;
}

function duration(from: number, to: number, t: ReturnType<typeof useTranslator>): string {
  const minutes = Math.max(1, Math.round((to - from) / 60_000));
  return minutes >= 60 ? t('meet.detail.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 }) : t('meet.detail.minutes', { minutes });
}

function eventText(line: UtteranceView, t: ReturnType<typeof useTranslator>): string {
  const event = typeof line.meta?.event === 'string' ? line.meta.event : '';
  if (event === 'undelivered') return t('bots.note.undelivered', { reason: line.text });
  if (event === 'leave') return t('meet.event.leave', { name: typeof line.meta?.by === 'string' ? line.meta.by : line.speaker });
  if ((MEETING_STATUSES as readonly string[]).includes(event)) {
    const by = typeof line.meta?.by === 'string' && line.meta.by ? line.meta.by : null;
    const base = t(`meet.event.${meetingStatusOf(event)}`);
    return [base, line.text && line.text !== 'removed' && line.text !== 'cancelled' ? `(${line.text})` : null, by ? t('meet.event.by', { name: by }) : null].filter(Boolean).join(' ');
  }
  return line.text;
}

function ReportBlock({ data }: { data: MeetingData }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { meeting } = data;
  const report = meeting.report;
  const open = meetingOpen(meeting.status);
  const error = meeting.reportError ? translateDynamic(locale, meeting.reportError, undefined, meeting.reportError) : '';
  if (meeting.reportStatus === 'pending' && !meeting.reportStale) return <p className="notice info small">{t('meet.report.pending')}</p>;
  if (!report) {
    if (meeting.reportStatus === 'failed') return <p className="notice crit small">{t('meet.report.failedBody', { error })}</p>;
    return <Empty title={open ? t('meet.report.afterMeeting') : t('meet.report.none')} body={open ? t('meet.report.afterMeetingBody', { name: data.bot.name }) : undefined} />;
  }
  return (
    <div className="stack meet-report">
      {meeting.reportStatus === 'failed' ? <p className="notice warn small">{t('meet.report.staleBody', { error })}</p> : null}
      <section className="stack-xs">
        <h3 className="meet-heading">{t('meet.report.summary')}</h3>
        <Markdown text={report.summary} />
      </section>
      {report.topics.length ? (
        <section className="stack-xs">
          <h3 className="meet-heading">{t('meet.report.topics')}</h3>
          {report.topics.map((topic, index) => (
            <div key={`${topic.title}-${index}`} className="stack-xs">
              <strong className="small">{topic.title}</strong>
              {topic.notes.length ? (
                <ul className="small meet-list">
                  {topic.notes.map((note, noteIndex) => (
                    <li key={noteIndex}>{note}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      {report.decisions.length ? (
        <section className="stack-xs">
          <h3 className="meet-heading">{t('meet.report.decisions')}</h3>
          <ul className="small meet-list">
            {report.decisions.map((decision, index) => (
              <li key={index}>{decision}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {report.openQuestions.length ? (
        <section className="stack-xs">
          <h3 className="meet-heading">{t('meet.report.openQuestions')}</h3>
          <ul className="small meet-list">
            {report.openQuestions.map((question, index) => (
              <li key={index}>{question}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <span className="xs faint">{[meeting.reportAt ? t('meet.report.madeAt', { time: format.dateTime(meeting.reportAt) }) : null, report.model].filter(Boolean).join(' · ')}</span>
    </div>
  );
}

function ActionPlan({ data }: { data: MeetingData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const { items } = data.meeting;
  if (!items.length) return <Empty title={data.meeting.report ? t('meet.items.none') : t('meet.items.waiting')} />;
  const done = items.filter((item) => item.done).length;
  return (
    <div className="stack-xs">
      <span className="xs muted">{t('meet.items.progress', { done, total: items.length })}</span>
      <ul className="meet-items">
        {items.map((item) => (
          <li key={item.id} className={item.done ? 'done' : undefined}>
            <label className="check">
              <input type="checkbox" checked={item.done} disabled={pending || !allowed('bots.meetings.run')} onChange={(event) => start(async () => setResult(await setActionItemAction(data.bot.id, item.id, event.target.checked)))} />
              <span className="stack-xs" style={{ minWidth: 0 }}>
                <span className="small">{item.text}</span>
                {item.owner || item.due ? <span className="xs muted">{[item.owner ? t('meet.items.owner', { name: item.owner }) : null, item.due ? t('meet.items.due', { due: item.due }) : null].filter(Boolean).join(' · ')}</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <FormResultLine result={result} />
    </div>
  );
}

function Answers({ data }: { data: MeetingData }) {
  const t = useTranslator();
  const format = useFormat();
  const answers = data.meeting.utterances.filter((line) => line.kind === 'bot');
  if (!answers.length) return <Empty title={t('meet.answers.none', { name: data.bot.name })} />;
  return (
    <div className="bot-transcript">
      {answers.map((line) => {
        const question = typeof line.meta?.question === 'string' ? line.meta.question : null;
        const asker = typeof line.meta?.asker === 'string' ? line.meta.asker : null;
        const voice = line.meta?.reply === 'voice';
        return (
          <div key={line.id} className="stack-xs">
            {question ? (
              <div className="msg user">
                <div className="who">
                  <Icon name="users" size={12} />
                  {asker ?? t('meet.someone')}
                </div>
                <div className="body">{question}</div>
              </div>
            ) : null}
            <div className="msg assistant">
              <div className="who">
                <Icon name="bot" size={12} />
                {data.bot.name}
                {voice ? <Chip tone="info">{t('meet.answers.voice')}</Chip> : null}
                <span className="faint">· {format.dateTime(line.at)}</span>
              </div>
              <Markdown text={line.text} />
              {line.meta && typeof line.meta.event !== 'string' ? <AnswerMetaLine meta={line.meta as Partial<AnswerMeta>} /> : null}
              {line.meta && typeof line.meta.event !== 'string' ? <SourcesUsed meta={line.meta as Partial<AnswerMeta>} /> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Transcript({ data }: { data: MeetingData }) {
  const t = useTranslator();
  const { meeting } = data;
  if (meeting.unread) return <Notice tone="warn">{t('meet.transcript.unread', { store: meeting.unread.store, reason: meeting.unread.reason })}</Notice>;
  if (!meeting.utterances.length) return <Empty title={meetingOpen(meeting.status) ? t('meet.transcript.waiting') : t('meet.transcript.none')} />;
  return (
    <div className="meet-transcript">
      {meeting.utterances.map((line) =>
        line.kind === 'event' ? (
          <div key={line.id} className="bot-note">
            {eventText(line, t)} · {clock(line.at, meeting.startedAt)}
          </div>
        ) : (
          <div key={line.id} className={`meet-line ${line.kind}`}>
            <span className="xs faint mono">{clock(line.at, meeting.startedAt)}</span>
            <span className="small">
              <strong>{line.kind === 'bot' ? data.bot.name : line.speaker || t('meet.someone')}</strong>
              {line.kind === 'chat' ? <span className="xs muted"> · {t('meet.transcript.chat')}</span> : null}
              {line.kind === 'bot' ? <span className="xs muted"> · {t('meet.transcript.bot')}</span> : null}
              <span className="meet-text">{line.kind === 'bot' ? toPlain(line.text) : line.text}</span>
            </span>
          </div>
        ),
      )}
    </div>
  );
}

export function MeetingView({ data }: { data: MeetingData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const { meeting } = data;
  const status = meetingStatusOf(meeting.status);
  const open = meetingOpen(meeting.status);
  const hasTalk = meeting.utterances.some((line) => line.kind === 'speech' || line.kind === 'chat');
  const waitingReport = meeting.reportStatus === 'pending' && !meeting.reportStale;

  const mayRefresh = allowed('bots.meetings.run');
  useEffect(() => {
    if (open) {
      const timer = window.setInterval(() => {
        void (mayRefresh ? refreshMeetingAction(data.bot.id, meeting.id) : Promise.resolve(null))
          .catch(() => null)
          .then(() => router.refresh());
      }, 20_000);
      return () => window.clearInterval(timer);
    }
    if (!waitingReport) return;
    const timer = window.setInterval(() => router.refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [open, waitingReport, router, data.bot.id, meeting.id, mayRefresh]);

  const run = (action: () => Promise<FormResult>) => start(async () => setResult(await action()));

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('bots.title'), href: '/bots' }, { label: data.bot.name, href: `/bots/${data.bot.id}?tab=meetings` }]} />}
        title={meeting.title}
        actions={
          <>
            {open && mayRefresh ? (
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(() => refreshMeetingAction(data.bot.id, meeting.id))}>
                <Icon name="refresh" size={14} />
                {t('meet.action.refresh')}
              </button>
            ) : null}
            {open && mayRefresh ? (
              <ConfirmButton
                small
                variant="danger"
                icon="logout"
                label={status === 'scheduled' ? t('meet.action.cancel') : t('meet.action.leave')}
                title={status === 'scheduled' ? t('meet.action.cancelTitle') : t('meet.action.leaveTitle', { name: data.bot.name })}
                body={status === 'scheduled' ? t('meet.action.cancelBody') : t('meet.action.leaveBody')}
                confirmLabel={status === 'scheduled' ? t('meet.action.cancel') : t('meet.action.leave')}
                disabled={pending}
                onConfirm={async () => setResult(await leaveMeetingAction(data.bot.id, meeting.id))}
              />
            ) : null}
            {!open && hasTalk && mayRefresh ? (
              <button type="button" className="btn btn-sm" disabled={pending || waitingReport} onClick={() => run(() => reportMeetingAction(data.bot.id, meeting.id))}>
                <Icon name="refresh" size={14} />
                {meeting.report ? t('meet.action.regenerate') : t('meet.action.report')}
              </button>
            ) : null}
            {!open && allowed('bots.meetings.delete') ? (
              <ConfirmButton
                small
                variant="danger"
                icon="trash"
                label={t('common.delete')}
                title={t('meet.action.deleteTitle')}
                body={t('meet.action.deleteBody')}
                confirmLabel={t('common.delete')}
                disabled={pending}
                onConfirm={async () => {
                  const done = await deleteMeetingAction(data.bot.id, meeting.id);
                  setResult(done);
                  if (done && 'ok' in done) router.push(`/bots/${data.bot.id}?tab=meetings`);
                }}
              />
            ) : null}
          </>
        }
      />
      <FormResultLine result={result} />
      <div className="bot-conversation">
        <Panel title={t('meet.details')} icon="info">
          <div className="stack">
            <Kv
              items={[
                [t('meet.detail.status'), <Chip key="status" tone={MEETING_TONE[status]}>{t(`meet.status.${status}`)}</Chip>],
                [
                  t('meet.detail.link'),
                  <a key="link" href={meeting.meetingUrl} target="_blank" rel="noreferrer" className="mono small">
                    {meeting.meetingUrl.replace('https://', '')}
                  </a>,
                ],
                [t('meet.detail.mode'), t(`meet.mode.${meetingModeOf(meeting.mode)}`)],
                [t('meet.detail.backend'), meeting.backend ? t(`meet.backend.${meeting.backend}`) : '—'],
                [t('bots.conversation.project'), meeting.project ? `${meeting.project.name} (${meeting.project.slug})` : '—'],
                [t('meet.detail.sentBy'), meeting.createdBy ?? '—'],
                ...(meeting.joinAt && status === 'scheduled' ? ([[t('meet.detail.joinAt'), format.dateTime(meeting.joinAt)]] as [string, string][]) : []),
                [t('meet.detail.started'), meeting.startedAt ? format.dateTime(meeting.startedAt) : '—'],
                [t('meet.detail.ended'), meeting.endedAt ? format.dateTime(meeting.endedAt) : '—'],
                ...(meeting.startedAt && meeting.endedAt ? ([[t('meet.detail.duration'), duration(meeting.startedAt, meeting.endedAt, t)]] as [string, string][]) : []),
                [t('meet.detail.answers'), format.number(meeting.answers)],
                [t('meet.detail.report'), <Chip key="report" tone={REPORT_TONE[meeting.reportStatus] ?? 'muted'}>{t(`meet.report.status.${meeting.reportStatus === 'pending' || meeting.reportStatus === 'ready' || meeting.reportStatus === 'failed' ? meeting.reportStatus : 'none'}`)}</Chip>],
              ]}
            />
            {status === 'failed' && meeting.lastError ? <p className="notice crit small">{t('meet.detail.failed', { error: meeting.lastError })}</p> : null}
            {open ? <p className="hint">{t('meet.detail.live')}</p> : null}
          </div>
        </Panel>
        <div className="stack" style={{ minWidth: 0 }}>
          <Panel title={t('meet.report.title')} icon="book" actions={meeting.report ? <ExportMenu of="meeting" id={meeting.id} /> : null}>
            <ReportBlock data={data} />
          </Panel>
          <Panel title={t('meet.items.title')} icon="check">
            <ActionPlan data={data} />
          </Panel>
          <Panel title={t('meet.answers.title')} icon="bot">
            <Answers data={data} />
          </Panel>
          <Panel title={t('meet.transcript.title')} icon="message" actions={hasTalk ? <ExportMenu of="transcript" id={meeting.id} /> : null}>
            <Transcript data={data} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
