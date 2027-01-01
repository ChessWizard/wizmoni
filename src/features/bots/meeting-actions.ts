'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { describeError } from '@/core/format/errors';
import type { MeetingFormInput } from '@/core/meet/model';
import { meetingFormSchema, meetingOpen } from '@/core/meet/model';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { buildMeetingReport } from '@/services/bots/meeting-report';
import { botMeeting, setActionItemDone } from '@/services/bots/meetings';
import { deleteMeeting } from '@/services/bots/storage';
import { botById } from '@/services/bots/repo';
import { meetDetail } from '@/services/meet/api';
import { meetChannelOf } from '@/services/meet/channel';
import type { FormResult } from '@/features/settings/actions';
import { applyMeetingStatus, finishMeeting } from './meet/handle';
import { leaveMeeting, sendToMeeting } from './meet/run';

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
  const sent = await sendToMeeting(bot, parsed.data, { userId: user.id, name: user.name });
  if ('error' in sent) return sent;
  refresh(botId);
  return { ok: parsed.data.joinAt ? 'meet.scheduled' : 'meet.sent', id: sent.meeting.id };
}

export async function leaveMeetingAction(botId: string, meetingId: string): Promise<FormResult> {
  const user = await requireFeature('bots.meetings.run');
  const meeting = await botMeeting(botId, meetingId);
  if (!meeting) return { error: 'meet.error.missing' };
  const left = await leaveMeeting(meeting, { userId: user.id, name: user.name });
  if ('error' in left) return left;
  refresh(botId, meetingId);
  return { ok: left.scheduled ? 'meet.cancelled' : 'meet.left' };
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
