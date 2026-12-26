'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { describeError } from '@/core/format/errors';
import type { MeetingFormInput } from '@/core/meet/model';
import { joinProblem, meetingFormSchema, meetingOpen, meetingUrl, modeAllowed } from '@/core/meet/model';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { channelById, markChannelLive, setChannelState } from '@/services/bots/channels';
import { buildMeetingReport } from '@/services/bots/meeting-report';
import { appendUtterance, attachExternal, botMeeting, createMeeting, deleteMeeting, removeMeetingRow, setActionItemDone } from '@/services/bots/meetings';
import { botById, botGrants } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import { meetDetail } from '@/services/meet/api';
import { meetChannelOf } from '@/services/meet/channel';
import { publicUrl } from '@/services/paths';
import type { FormResult } from '@/features/settings/actions';
import { applyMeetingStatus, finishMeeting } from './meet/handle';

type Saved = FormResult & { id?: string };

function refresh(botId: string, meetingId?: string): void {
  revalidatePath(`/bots/${botId}`);
  if (meetingId) revalidatePath(`/bots/${botId}/meetings/${meetingId}`);
}

function finishLater(meetingId: string): void {
  after(async () => {
    await finishMeeting(meetingId).catch((error: unknown) => {
      console.error(`[wizmoni] meeting report ${meetingId}: ${describeError(error)}`);
    });
  });
}

export async function sendToMeetingAction(botId: string, input: MeetingFormInput): Promise<Saved> {
  const user = await requireFeature('bots.meetings.run');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  if (!bot.enabled) return { error: 'meet.error.botOff' };
  const parsed = meetingFormSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { error: message.startsWith('meet.') ? message : 'meet.error.invalid' };
  }
  const form = parsed.data;
  const url = meetingUrl(form.url);
  if (!url) return { error: 'meet.error.url' };
  const row = await channelById(form.channelId);
  if (!row || row.botId !== botId || row.provider !== 'meet') return { error: 'bots.error.channelMissing' };
  if (!row.enabled) return { error: 'meet.error.channelOff' };
  const channel = meetChannelOf(row);
  if (!channel) return { error: 'meet.error.channelBroken' };
  if (!modeAllowed(form.mode, channel.settings.replies)) return { error: 'meet.error.mode' };
  const timing = joinProblem(form.joinAt, Date.now());
  if (timing) return { error: timing };
  const projectId = form.projectId ?? channel.settings.defaultProjectId;
  if (projectId && !(await botGrants(botId)).some((grant) => grant.projectId === projectId)) return { error: 'bots.error.channelProjects' };
  const webhookUrl = publicUrl(`/api/bots/meet/${row.id}`);
  if (!webhookUrl?.startsWith('https://')) return { error: 'meet.error.publicUrl' };
  if (await prisma.botMeeting.count({ where: { botId, meetingUrl: url, status: { in: ['scheduled', 'joining', 'waiting', 'in_call'] } } })) return { error: 'meet.error.already' };

  const meeting = await createMeeting({
    botId,
    channelId: row.id,
    meetingUrl: url,
    title: form.title || url.replace('https://', ''),
    mode: form.mode,
    projectId,
    joinAt: form.joinAt ? new Date(form.joinAt) : null,
    status: form.joinAt ? 'scheduled' : 'joining',
    createdById: user.id,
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
  await audit('bots.meeting.sent', { bot: bot.name, meeting: url, mode: form.mode, backend: channel.settings.backend, scheduled: Boolean(form.joinAt) }, { userId: user.id });
  refresh(botId);
  return { ok: form.joinAt ? 'meet.scheduled' : 'meet.sent', id: meeting.id };
}

export async function leaveMeetingAction(botId: string, meetingId: string): Promise<FormResult> {
  const user = await requireFeature('bots.meetings.run');
  const meeting = await botMeeting(botId, meetingId);
  if (!meeting) return { error: 'meet.error.missing' };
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
  if (scheduled) await applyMeetingStatus(meeting, 'ended', 'cancelled', Date.now(), user.name);
  else await appendUtterance(meeting.id, { kind: 'event', speaker: user.name, text: '', meta: { event: 'leave', by: user.name } });
  await audit('bots.meeting.left', { meeting: meeting.meetingUrl, title: meeting.title, cancelled: scheduled }, { userId: user.id });
  refresh(botId, meetingId);
  return { ok: scheduled ? 'meet.cancelled' : 'meet.left' };
}

export async function refreshMeetingAction(botId: string, meetingId: string): Promise<FormResult> {
  await requireFeature('bots.meetings.run');
  const meeting = await botMeeting(botId, meetingId);
  if (!meeting) return { error: 'meet.error.missing' };
  if (!meetingOpen(meeting.status) && meeting.reportStatus !== 'none') return { ok: 'meet.refreshed' };
  const channel = meeting.channel ? meetChannelOf(meeting.channel) : null;
  if (!channel || !meeting.externalId) return { error: 'meet.error.channelBroken' };
  let state;
  try {
    state = await channel.client.state(meeting.externalId);
  } catch (error) {
    return { error: 'meet.error.refresh', detail: meetDetail(error) };
  }
  if (state.status) await applyMeetingStatus(meeting, state.status, state.detail, Date.now());
  if (state.final) finishLater(meeting.id);
  refresh(botId, meetingId);
  return { ok: 'meet.refreshed' };
}

export async function reportMeetingAction(botId: string, meetingId: string): Promise<FormResult> {
  const user = await requireFeature('bots.meetings.run');
  const meeting = await botMeeting(botId, meetingId);
  if (!meeting) return { error: 'meet.error.missing' };
  const result = await buildMeetingReport(meeting.id);
  refresh(botId, meetingId);
  if ('error' in result) return result;
  await audit('bots.meeting.report', { meeting: meeting.meetingUrl, title: meeting.title }, { userId: user.id });
  return { ok: 'meet.report.ready' };
}

export async function setActionItemAction(botId: string, itemId: string, done: boolean): Promise<FormResult> {
  await requireFeature('bots.meetings.run');
  const meetingId = await setActionItemDone(botId, itemId, done);
  if (!meetingId) return { error: 'meet.error.item' };
  refresh(botId, meetingId);
  return { ok: 'form.saved' };
}

export async function deleteMeetingAction(botId: string, meetingId: string): Promise<FormResult> {
  const user = await requireFeature('bots.meetings.delete');
  const meeting = await botMeeting(botId, meetingId);
  if (!meeting) return { error: 'meet.error.missing' };
  if (meetingOpen(meeting.status)) return { error: 'meet.error.stillLive' };
  if (!(await deleteMeeting(botId, meetingId))) return { error: 'meet.error.missing' };
  await audit('bots.meeting.deleted', { meeting: meeting.meetingUrl, title: meeting.title }, { userId: user.id });
  refresh(botId);
  return { ok: 'meet.deleted' };
}
