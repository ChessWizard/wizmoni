import type { BotMeeting } from '@prisma/client';
import type { ProblemCode, ProblemExtra } from '@/core/api/problems';
import { ApiProblem } from '@/core/api/problems';
import type { MeetingForm } from '@/core/meet/model';
import { joinProblem, meetingOpen, meetingUrl, modeAllowed } from '@/core/meet/model';
import { audit } from '@/services/audit/log';
import { channelById, markChannelLive, setChannelState } from '@/services/bots/channels';
import type { MeetingWithChannel } from '@/services/bots/meetings';
import { appendUtterance, attachExternal, createMeeting, meetingById, removeMeetingRow } from '@/services/bots/meetings';
import type { BotRecord } from '@/services/bots/repo';
import { botGrants } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import { meetDetail } from '@/services/meet/api';
import { meetChannelOf } from '@/services/meet/channel';
import { publicUrl } from '@/services/paths';
import { applyMeetingStatus } from './handle';

export interface Actor {
  userId: string | null;
  name: string;
  key?: string;
}

export type MeetOutcome<T> = T | { error: string; detail?: string };

function auditDetail(by: Actor): object {
  return by.key ? { via: 'api', key: by.key } : {};
}

/** Send a bot to a call, now or at a time: the same rules whether a person or a server asks for it. */
export async function sendToMeeting(bot: BotRecord, form: MeetingForm, by: Actor): Promise<MeetOutcome<{ meeting: BotMeeting }>> {
  if (!bot.enabled) return { error: 'meet.error.botOff' };
  const url = meetingUrl(form.url);
  if (!url) return { error: 'meet.error.url' };
  const row = await channelById(form.channelId);
  if (!row || row.botId !== bot.id || row.provider !== 'meet') return { error: 'bots.error.channelMissing' };
  if (!row.enabled) return { error: 'meet.error.channelOff' };
  const channel = meetChannelOf(row);
  if (!channel) return { error: 'meet.error.channelBroken' };
  if (!modeAllowed(form.mode, channel.settings.replies)) return { error: 'meet.error.mode' };
  const timing = joinProblem(form.joinAt, Date.now());
  if (timing) return { error: timing };
  const projectId = form.projectId ?? channel.settings.defaultProjectId;
  if (projectId && !(await botGrants(bot.id)).some((grant) => grant.projectId === projectId)) return { error: 'bots.error.channelProjects' };
  const webhookUrl = publicUrl(`/api/bots/meet/${row.id}`);
  if (!webhookUrl?.startsWith('https://')) return { error: 'meet.error.publicUrl' };
  if (await prisma.botMeeting.count({ where: { botId: bot.id, meetingUrl: url, status: { in: ['scheduled', 'joining', 'waiting', 'in_call'] } } })) return { error: 'meet.error.already' };

  const meeting = await createMeeting({
    botId: bot.id,
    channelId: row.id,
    meetingUrl: url,
    title: form.title || url.replace('https://', ''),
    mode: form.mode,
    projectId,
    joinAt: form.joinAt ? new Date(form.joinAt) : null,
    status: form.joinAt ? 'scheduled' : 'joining',
    createdById: by.userId,
  });
  try {
    const created = await channel.client.createBot({ meetingId: meeting.id, meetingUrl: url, botName: bot.name, webhookUrl, greeting: bot.config.greeting || null, voice: form.mode === 'voice', joinAt: form.joinAt });
    await attachExternal(meeting.id, created.id, created.status === 'failed' ? 'failed' : null);
    await markChannelLive(row.id);
  } catch (error) {
    await removeMeetingRow(meeting.id);
    await setChannelState(row.id, { status: 'error', lastError: meetDetail(error) });
    return { error: 'meet.error.send', detail: meetDetail(error) };
  }
  await audit('bots.meeting.sent', { bot: bot.name, meeting: url, mode: form.mode, backend: channel.settings.backend, scheduled: Boolean(form.joinAt), ...auditDetail(by) }, { userId: by.userId });
  return { meeting: (await meetingById(meeting.id)) ?? meeting };
}

export async function leaveMeeting(meeting: MeetingWithChannel, by: Actor): Promise<MeetOutcome<{ scheduled: boolean }>> {
  if (!meetingOpen(meeting.status)) return { error: 'meet.error.notLive' };
  const channel = meeting.channel ? meetChannelOf(meeting.channel) : null;
  if (!channel || !meeting.externalId) return { error: 'meet.error.channelBroken' };
  const scheduled = meeting.status === 'scheduled';
  try {
    if (scheduled) await channel.client.cancel(meeting.externalId);
    else await channel.client.leave(meeting.externalId);
  } catch (error) {
    return { error: 'meet.error.leave', detail: meetDetail(error) };
  }
  if (scheduled) await applyMeetingStatus(meeting, 'ended', 'cancelled', Date.now(), by.name);
  else await appendUtterance(meeting.id, { kind: 'event', speaker: by.name, text: '', meta: { event: 'leave', by: by.name } });
  await audit('bots.meeting.left', { meeting: meeting.meetingUrl, title: meeting.title, cancelled: scheduled, ...auditDetail(by) }, { userId: by.userId });
  return { scheduled };
}

const REFUSALS: Record<string, [ProblemCode, string, ProblemExtra?]> = {
  'meet.error.botOff': ['bot_paused', 'This bot is paused in wizmoni.'],
  'meet.error.url': ['invalid_parameter', 'Give a Google Meet link such as https://meet.google.com/abc-defg-hij.', { param: 'url' }],
  'bots.error.channelMissing': ['channel_not_ready', 'This bot has no meeting connection with that channelId.'],
  'meet.error.channelOff': ['channel_not_ready', 'The meeting connection of this bot is switched off in wizmoni.'],
  'meet.error.channelBroken': ['channel_not_ready', 'The meeting connection of this bot cannot be read. Open it on the Channels page in wizmoni and save it again.'],
  'meet.error.publicUrl': ['channel_not_ready', 'WIZMONI_URL must be the public https address of wizmoni, so the meeting service can call back.'],
  'meet.error.mode': ['invalid_parameter', 'The meeting connection of this bot does not allow that way of taking part.', { param: 'mode' }],
  'meet.error.joinPast': ['invalid_parameter', 'Pick a time at least a minute from now, or leave joinAt out to join now.', { param: 'joinAt' }],
  'meet.error.joinFar': ['invalid_parameter', 'A meeting can be planned at most 30 days ahead.', { param: 'joinAt' }],
  'bots.error.channelProjects': ['invalid_parameter', 'This bot may not read a project with that slug.', { param: 'project' }],
  'meet.error.already': ['meeting_conflict', 'The bot is already in this meeting, or about to join it.'],
  'meet.error.notLive': ['meeting_conflict', 'The bot is not in this meeting any more.'],
  'meet.error.send': ['channel_failed', 'The meeting service did not take the bot.'],
  'meet.error.leave': ['channel_failed', 'The meeting service could not take the bot out of the meeting.'],
  'meet.error.missing': ['meeting_not_found', 'There is no such meeting.'],
  'meet.report.empty': ['meeting_conflict', 'Nothing was said in this meeting, so there are no notes to write.'],
  'meet.report.busy': ['meeting_conflict', 'The notes of this meeting are being written right now.'],
  'meet.report.failed': ['answer_failed', 'The notes could not be written.'],
  'bots.error.noKey': ['assistant_not_ready', 'No Anthropic API key is set in wizmoni yet.'],
};

export function meetProblem(outcome: { error: string; detail?: string }): ApiProblem {
  const [code, message, extra] = REFUSALS[outcome.error] ?? ['internal', 'The meeting could not be changed.'];
  return new ApiProblem(code, message, { ...extra, ...(outcome.detail ? { detail: outcome.detail } : {}) });
}
