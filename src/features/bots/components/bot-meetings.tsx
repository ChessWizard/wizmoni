'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { MeetingMode, MeetingStatus } from '@/core/meet/model';
import { MEETING_MODES, MEETING_STATUSES, MEETING_TITLE_MAX, modeAllowed } from '@/core/meet/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MeetingListItem } from '@/services/bots/meetings';
import type { BotDetail } from '@/services/bots/views';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { sendToMeetingAction } from '../meeting-actions';
import { MEETING_TONE, REPORT_TONE } from './bot-bits';

export function meetingStatusOf(value: string): MeetingStatus {
  return (MEETING_STATUSES as readonly string[]).includes(value) ? (value as MeetingStatus) : 'ended';
}

export function meetingModeOf(value: string): MeetingMode {
  return (MEETING_MODES as readonly string[]).includes(value) ? (value as MeetingMode) : 'chat';
}

type Timing = 'now' | 'later';

function localInput(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function SendForm({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const router = useRouter();
  const rooms = useMemo(() => data.channels.filter((channel) => channel.provider === 'meet' && channel.enabled && channel.meet), [data.channels]);
  const [channelId, setChannelId] = useState(rooms[0]?.id ?? '');
  const room = rooms.find((channel) => channel.id === channelId) ?? rooms[0];
  const replies = room?.meet?.settings.replies ?? 'chat';
  const modes = MEETING_MODES.filter((value) => modeAllowed(value, replies));
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<MeetingMode>(replies === 'voice' ? 'chat' : replies);
  const [projectId, setProjectId] = useState<string>('');
  const [timing, setTiming] = useState<Timing>('now');
  const [joinAt, setJoinAt] = useState(() => localInput(Date.now() + 15 * 60_000));
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const effectiveMode = modes.includes(mode) ? mode : modes[modes.length - 1];
  const defaultProject = data.grants.find((grant) => grant.projectId === room?.meet?.settings.defaultProjectId);

  if (!data.bot.enabled) return <Notice tone="warn">{t('meet.send.botOff', { name: data.bot.name })}</Notice>;
  if (!room) {
    return (
      <Empty
        title={t('meet.send.noChannel')}
        body={t('meet.send.noChannelBody')}
        action={
          <Link href={`/bots/${data.bot.id}?tab=channels`} className="btn btn-sm">
            <Icon name="link" size={14} />
            {t('bots.tab.channels')}
          </Link>
        }
      />
    );
  }

  return (
    <form
      className="form bot-card"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const at = timing === 'later' ? new Date(joinAt).getTime() : null;
          const sent = await sendToMeetingAction(data.bot.id, { channelId: room.id, url: url.trim(), title: title.trim(), mode: effectiveMode, projectId: projectId || null, joinAt: at !== null && Number.isFinite(at) ? at : null });
          setResult(sent);
          if (sent && 'ok' in sent && sent.id) router.push(`/bots/${data.bot.id}/meetings/${sent.id}`);
        });
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="meet-url">{t('meet.send.url')}</label>
          <input id="meet-url" className="input mono" type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://meet.google.com/abc-defg-hij" spellCheck={false} required />
          <span className="hint">{t('meet.send.urlHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="meet-title">{t('meet.send.title')}</label>
          <input id="meet-title" className="input" value={title} maxLength={MEETING_TITLE_MAX} onChange={(event) => setTitle(event.target.value)} placeholder={t('meet.send.titlePlaceholder')} />
        </div>
        {rooms.length > 1 ? (
          <div className="field">
            <label htmlFor="meet-channel">{t('meet.send.channel')}</label>
            <SelectBox id="meet-channel" className="select" value={room.id} onChange={(event) => setChannelId(event.target.value)}>
              {rooms.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {channel.meet ? `${t(`meet.backend.${channel.meet.settings.backend}`)} · ${t(`language.${channel.meet.settings.language}`)}` : channel.id}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="meet-project">{t('meet.send.project')}</label>
          <SelectBox id="meet-project" className="select" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">{defaultProject ? t('meet.send.projectDefault', { project: defaultProject.name }) : t('slack.field.defaultNone')}</option>
            {data.grants.map((grant) => (
              <option key={grant.projectId} value={grant.projectId}>
                {grant.name}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('meet.send.projectHint')}</span>
        </div>
      </div>
      <div className="form-grid">
        <div className="field">
          <span className="label">{t('meet.send.mode')}</span>
          <Segmented<MeetingMode> value={effectiveMode} onChange={setMode} options={modes.map((value) => ({ value, label: t(`meet.mode.${value}`) }))} />
          <span className="hint">{t(`meet.mode.${effectiveMode}Hint`)}</span>
        </div>
        <div className="field">
          <span className="label">{t('meet.send.when')}</span>
          <Segmented<Timing>
            value={timing}
            onChange={setTiming}
            options={[
              { value: 'now', label: t('meet.send.now') },
              { value: 'later', label: t('meet.send.later') },
            ]}
          />
          {timing === 'later' ? <input className="input" type="datetime-local" aria-label={t('meet.send.joinAt')} value={joinAt} onChange={(event) => setJoinAt(event.target.value)} required /> : <span className="hint">{t('meet.send.nowHint')}</span>}
        </div>
      </div>
      <div className="row wrap">
        <button type="submit" className="btn btn-primary" disabled={pending || !url.trim()}>
          <Icon name="video" size={14} />
          {timing === 'later' ? t('meet.send.schedule') : t('meet.send.submit')}
        </button>
        <span className="hint">{t('meet.send.consent', { name: data.bot.name })}</span>
      </div>
      <FormResultLine result={result} />
    </form>
  );
}

export function MeetingRows({ botId, items }: { botId: string; items: MeetingListItem[] }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack-xs">
      {items.map((item) => {
        const status = meetingStatusOf(item.status);
        const when = item.startedAt ?? item.joinAt ?? item.createdAt;
        return (
          <Link key={item.id} href={`/bots/${botId}/meetings/${item.id}`} className="bot-row">
            <span className="stack-xs" style={{ minWidth: 0 }}>
              <span className="row" style={{ minWidth: 0 }}>
                <Icon name="video" size={14} />
                <span className="trunc small">{item.title}</span>
              </span>
              <span className="xs muted">
                {[
                  status === 'scheduled' && item.joinAt ? t('meet.list.joinsAt', { time: format.dateTime(item.joinAt) }) : format.dateTime(when),
                  t(`meet.mode.${meetingModeOf(item.mode)}`),
                  item.project,
                  item.answers ? t('meet.list.answers', { count: item.answers }) : null,
                  item.items.total ? t('meet.list.items', { open: item.items.open, total: item.items.total }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="row">
              {item.reportStatus !== 'none' ? <Chip tone={REPORT_TONE[item.reportStatus] ?? 'muted'}>{t(`meet.report.status.${item.reportStatus === 'pending' || item.reportStatus === 'ready' || item.reportStatus === 'failed' ? item.reportStatus : 'none'}`)}</Chip> : null}
              <Chip tone={MEETING_TONE[status]}>{t(`meet.status.${status}`)}</Chip>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

export function BotMeetings({ data, meetings }: { data: BotDetail; meetings: MeetingListItem[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  return (
    <div className="stack">
      {allowed('bots.meetings.run') ? (
        <Panel title={t('meet.send.heading')} icon="video">
          <div className="stack">
            <p className="small muted">{t('meet.send.lede', { name: data.bot.name })}</p>
            <SendForm data={data} />
          </div>
        </Panel>
      ) : null}
      <Panel title={t('bots.tab.meetings')} icon="calendar">
        {meetings.length ? <MeetingRows botId={data.bot.id} items={meetings} /> : <Empty title={t('meet.list.empty')} body={t('meet.list.emptyBody', { name: data.bot.name })} />}
      </Panel>
    </div>
  );
}
