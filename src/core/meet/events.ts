import { z } from 'zod';
import type { MeetingStatus } from './model';
import { MEETING_META_KEY, attendeeFinal, attendeeStatus, recallFinal, recallStatus } from './model';

export type MeetEvent =
  | { kind: 'status'; botId: string; meetingId: string | null; status: MeetingStatus; final: boolean; detail: string | null; at: number }
  | { kind: 'speech' | 'chat'; botId: string; meetingId: string | null; id: string; speaker: string; text: string; at: number; offsetMs: number | null; toBot: boolean };

function meetingOf(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const value = (meta as Record<string, unknown>)[MEETING_META_KEY];
  return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : null;
}

function timeOf(value: string | null | undefined, fallback: number): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim();
}

const id = z.union([z.string(), z.number()]);
const recallParticipant = z.object({ id: id.nullable().optional(), name: z.string().nullable().optional() });
const recallStamp = z.object({ relative: z.number().nullable().optional(), absolute: z.string().nullable().optional() });
const recallEnvelope = z.object({
  event: z.string(),
  data: z.object({ data: z.unknown().optional(), bot: z.object({ id: z.string().min(1), metadata: z.unknown().optional() }).optional() }),
});
const recallStatusData = z.object({ code: z.string().optional(), sub_code: z.string().nullable().optional(), updated_at: z.string().nullable().optional() });
const recallTranscript = z.object({ words: z.array(z.object({ text: z.string(), start_timestamp: recallStamp.nullable().optional() })), participant: recallParticipant.nullable().optional() });
const recallChat = z.object({ participant: recallParticipant.nullable().optional(), timestamp: recallStamp.nullable().optional(), data: z.object({ text: z.string(), to: z.string().nullable().optional() }) });

export function recallEvents(payload: unknown, now = Date.now()): MeetEvent[] {
  const parsed = recallEnvelope.safeParse(payload);
  if (!parsed.success || !parsed.data.data.bot) return [];
  const { event } = parsed.data;
  const botId = parsed.data.data.bot.id;
  const meetingId = meetingOf(parsed.data.data.bot.metadata);
  const inner = parsed.data.data.data;
  if (event.startsWith('bot.')) {
    const status = recallStatus(event);
    if (!status) return [];
    const info = recallStatusData.safeParse(inner ?? {});
    return [{ kind: 'status', botId, meetingId, status, final: recallFinal(event), detail: info.success ? (info.data.sub_code ?? null) : null, at: timeOf(info.success ? info.data.updated_at : null, now) }];
  }
  if (event === 'transcript.data') {
    const body = recallTranscript.safeParse(inner);
    if (!body.success) return [];
    const text = tidy(body.data.words.map((word) => word.text).join(' '));
    if (!text) return [];
    const first = body.data.words[0]?.start_timestamp ?? null;
    const offsetMs = typeof first?.relative === 'number' ? Math.round(first.relative * 1000) : null;
    const speakerId = body.data.participant?.id ?? body.data.participant?.name ?? 'unknown';
    return [{ kind: 'speech', botId, meetingId, id: `speech:${speakerId}:${offsetMs ?? first?.absolute ?? now}`, speaker: body.data.participant?.name?.trim() ?? '', text, at: timeOf(first?.absolute, now), offsetMs, toBot: false }];
  }
  if (event === 'participant_events.chat_message') {
    const body = recallChat.safeParse(inner);
    if (!body.success) return [];
    const text = tidy(body.data.data.text);
    if (!text) return [];
    const stamp = body.data.timestamp ?? null;
    const offsetMs = typeof stamp?.relative === 'number' ? Math.round(stamp.relative * 1000) : null;
    const to = body.data.data.to ?? 'everyone';
    const speakerId = body.data.participant?.id ?? body.data.participant?.name ?? 'unknown';
    return [{ kind: 'chat', botId, meetingId, id: `chat:${speakerId}:${offsetMs ?? stamp?.absolute ?? now}`, speaker: body.data.participant?.name?.trim() ?? '', text, at: timeOf(stamp?.absolute, now), offsetMs, toBot: to !== 'everyone' && to !== 'everyone_except_host' }];
  }
  return [];
}

const attendeeEnvelope = z.object({ bot_id: z.string().min(1), bot_metadata: z.unknown().optional(), trigger: z.string(), data: z.unknown() });
const attendeeState = z.object({ new_state: z.string(), event_type: z.string().nullable().optional(), event_sub_type: z.string().nullable().optional(), created_at: z.string().nullable().optional() });
const attendeeTranscript = z.object({
  speaker_name: z.string().nullable().optional(),
  speaker_uuid: z.string().nullable().optional(),
  timestamp_ms: z.number().nullable().optional(),
  transcription: z.union([z.string(), z.object({ transcript: z.string().nullable().optional() })]).nullable().optional(),
});
const attendeeChat = z.object({ id: id, to: z.string().nullable().optional(), text: z.string(), sender_name: z.string().nullable().optional(), timestamp_ms: z.number().nullable().optional() });

export function attendeeTranscriptText(value: z.infer<typeof attendeeTranscript>['transcription']): string {
  if (!value) return '';
  return tidy(typeof value === 'string' ? value : (value.transcript ?? ''));
}

export function attendeeEvents(payload: unknown, now = Date.now()): MeetEvent[] {
  const parsed = attendeeEnvelope.safeParse(payload);
  if (!parsed.success) return [];
  const { bot_id: botId, trigger, data } = parsed.data;
  const meetingId = meetingOf(parsed.data.bot_metadata);
  if (trigger === 'bot.state_change') {
    const body = attendeeState.safeParse(data);
    if (!body.success) return [];
    const status = attendeeStatus(body.data.new_state);
    if (!status) return [];
    return [{ kind: 'status', botId, meetingId, status, final: attendeeFinal(body.data.new_state), detail: body.data.event_sub_type ?? body.data.event_type ?? null, at: timeOf(body.data.created_at, now) }];
  }
  if (trigger === 'transcript.update') {
    const body = attendeeTranscript.safeParse(data);
    if (!body.success) return [];
    const text = attendeeTranscriptText(body.data.transcription);
    if (!text) return [];
    const offsetMs = typeof body.data.timestamp_ms === 'number' ? Math.round(body.data.timestamp_ms) : null;
    return [{ kind: 'speech', botId, meetingId, id: `speech:${body.data.speaker_uuid ?? body.data.speaker_name ?? 'unknown'}:${offsetMs ?? now}`, speaker: body.data.speaker_name?.trim() ?? '', text, at: now, offsetMs, toBot: false }];
  }
  if (trigger === 'chat_messages.update') {
    const body = attendeeChat.safeParse(data);
    if (!body.success) return [];
    const text = tidy(body.data.text);
    if (!text) return [];
    const to = body.data.to ?? 'everyone';
    return [{ kind: 'chat', botId, meetingId, id: `chat:${body.data.id}`, speaker: body.data.sender_name?.trim() ?? '', text, at: now, offsetMs: null, toBot: to !== 'everyone' && to !== 'everyone_but_host' }];
  }
  return [];
}
