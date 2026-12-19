import { createHmac, timingSafeEqual } from 'node:crypto';
import { describeError } from '@/core/format/errors';
import type { MeetLanguage, MeetSettings, MeetingStatus } from '@/core/meet/model';
import { MEETING_MAX_SECONDS, MEETING_META_KEY, MEET_LOCALE, attendeeBase, attendeeFinal, attendeeStatus, recallFinal, recallStatus } from '@/core/meet/model';
import { attendeeTranscriptText } from '@/core/meet/events';
import { GcpError, gcpFetch } from '@/services/gcp/auth';

export class MeetError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'MeetError';
  }

  get detail(): string {
    return this.status ? `${this.status} · ${this.message}` : this.message;
  }
}

export function meetDetail(error: unknown): string {
  return error instanceof MeetError ? error.detail : describeError(error);
}

export interface MeetBotRequest {
  meetingId: string;
  meetingUrl: string;
  botName: string;
  webhookUrl: string;
  greeting: string | null;
  voice: boolean;
  joinAt: number | null;
}

export interface MeetBotState {
  status: MeetingStatus | null;
  final: boolean;
  detail: string | null;
}

export interface MeetTranscriptLine {
  speaker: string;
  text: string;
  offsetMs: number;
}

export interface MeetClient {
  ping(): Promise<void>;
  createBot(input: MeetBotRequest): Promise<{ id: string; status: MeetingStatus | null }>;
  leave(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  chat(id: string, text: string): Promise<void>;
  speak(id: string, text: string): Promise<void>;
  state(id: string): Promise<MeetBotState>;
  transcript(id: string): Promise<MeetTranscriptLine[] | null>;
}

const TIMEOUT_MS = 15_000;

function errorText(json: unknown, text: string, response: Response): string {
  if (json && typeof json === 'object') {
    const body = json as Record<string, unknown>;
    for (const key of ['detail', 'error', 'message']) {
      const value = body[key];
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 300);
    }
    for (const [key, value] of Object.entries(body)) {
      if (Array.isArray(value) && typeof value[0] === 'string') return `${key}: ${value[0]}`.slice(0, 300);
    }
  }
  const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return (plain && plain.length < 200 ? plain : `${response.status} ${response.statusText}`.trim()).slice(0, 300);
}

async function call<T>(url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { accept: 'application/json', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
    });
  } catch (error) {
    throw new MeetError(0, describeError(error));
  }
  const text = await response.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!response.ok) throw new MeetError(response.status, errorText(json, text, response));
  return json as T;
}

function silentMp3(frames: number): string {
  const frame = Buffer.alloc(104);
  frame.set([0xff, 0xfb, 0x10, 0xc4], 0);
  return Buffer.concat(Array.from({ length: frames }, () => frame)).toString('base64');
}

export const SILENT_MP3 = silentMp3(12);

export async function synthesizeSpeech(credentialId: string, language: MeetLanguage, voiceName: string, text: string): Promise<string> {
  try {
    const result = await gcpFetch<{ audioContent?: string }>(credentialId, 'https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST',
      body: { input: { text }, voice: { languageCode: MEET_LOCALE[language], ...(voiceName ? { name: voiceName } : {}) }, audioConfig: { audioEncoding: 'MP3' } },
      timeoutMs: 20_000,
    });
    if (!result.audioContent) throw new MeetError(502, 'Text-to-Speech returned no audio.');
    return result.audioContent;
  } catch (error) {
    if (error instanceof MeetError) throw error;
    if (error instanceof GcpError) throw new MeetError(error.status, `Text-to-Speech: ${error.message}`);
    throw new MeetError(0, `Text-to-Speech: ${describeError(error)}`);
  }
}

type RecallBot = { id?: string; status_changes?: { code?: string; sub_code?: string | null }[]; recordings?: { media_shortcuts?: { transcript?: { data?: { download_url?: string | null } | null } | null } | null }[] };
type RecallTranscript = { participant?: { name?: string | null } | null; words?: { text?: string; start_timestamp?: { relative?: number | null } | null }[] }[];

function recallClient(settings: MeetSettings, apiKey: string): MeetClient {
  const base = `https://${settings.region}.recall.ai/api/v1`;
  const headers = { authorization: apiKey };
  const lastStatus = (bot: RecallBot): MeetBotState => {
    const last = bot.status_changes?.at(-1);
    return { status: last?.code ? recallStatus(last.code) : null, final: last?.code ? recallFinal(last.code) : false, detail: last?.sub_code ?? null };
  };
  return {
    async ping() {
      await call(`${base}/bot/?page_size=1`, { headers });
    },
    async createBot(input) {
      const transcript =
        settings.transcription === 'captions'
          ? { meeting_captions: { language_code: settings.language } }
          : { recallai_streaming: settings.language === 'en' ? { mode: 'prioritize_low_latency', language_code: 'en' } : { mode: 'prioritize_accuracy', language_code: settings.language } };
      const bot = await call<RecallBot>(`${base}/bot/`, {
        method: 'POST',
        headers,
        body: {
          meeting_url: input.meetingUrl,
          bot_name: input.botName.slice(0, 100),
          metadata: { [MEETING_META_KEY]: input.meetingId },
          ...(input.joinAt ? { join_at: new Date(input.joinAt).toISOString() } : {}),
          recording_config: {
            transcript: { provider: transcript },
            realtime_endpoints: [{ type: 'webhook', url: input.webhookUrl, events: ['transcript.data', 'participant_events.chat_message'] }],
          },
          ...(input.greeting ? { chat: { on_bot_join: { send_to: 'everyone', message: input.greeting.slice(0, 4000) } } } : {}),
          ...(input.voice ? { automatic_audio_output: { in_call_recording: { data: { kind: 'mp3', b64_data: SILENT_MP3 } } } } : {}),
          automatic_leave: { waiting_room_timeout: 600, noone_joined_timeout: 900, everyone_left_timeout: { timeout: 60 }, in_call_recording_timeout: MEETING_MAX_SECONDS },
        },
      });
      if (!bot.id) throw new MeetError(502, 'Recall.ai answered without a bot id.');
      return { id: bot.id, status: lastStatus(bot).status };
    },
    async leave(id) {
      await call(`${base}/bot/${encodeURIComponent(id)}/leave_call/`, { method: 'POST', headers });
    },
    async cancel(id) {
      await call(`${base}/bot/${encodeURIComponent(id)}/`, { method: 'DELETE', headers });
    },
    async chat(id, text) {
      await call(`${base}/bot/${encodeURIComponent(id)}/send_chat_message/`, { method: 'POST', headers, body: { to: 'everyone', message: text } });
    },
    async speak(id, text) {
      if (!settings.ttsCredentialId) throw new MeetError(0, 'No Google Cloud credential is set for the voice.');
      const audio = await synthesizeSpeech(settings.ttsCredentialId, settings.language, settings.voiceName, text);
      await call(`${base}/bot/${encodeURIComponent(id)}/output_audio/`, { method: 'POST', headers, body: { kind: 'mp3', b64_data: audio }, timeoutMs: 30_000 });
    },
    async state(id) {
      return lastStatus(await call<RecallBot>(`${base}/bot/${encodeURIComponent(id)}/`, { headers }));
    },
    async transcript(id) {
      const bot = await call<RecallBot>(`${base}/bot/${encodeURIComponent(id)}/`, { headers });
      const url = bot.recordings?.find((recording) => recording.media_shortcuts?.transcript?.data?.download_url)?.media_shortcuts?.transcript?.data?.download_url;
      if (!url) return null;
      const rows = await call<RecallTranscript>(url, { timeoutMs: 30_000 });
      if (!Array.isArray(rows)) return null;
      return rows
        .map((row) => ({
          speaker: row.participant?.name?.trim() ?? '',
          text: (row.words ?? [])
            .map((word) => word.text ?? '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .replace(/\s+([,.!?;:])/g, '$1')
            .trim(),
          offsetMs: Math.round((row.words?.[0]?.start_timestamp?.relative ?? 0) * 1000),
        }))
        .filter((line) => line.text);
    },
  };
}

type AttendeeBot = { id?: string; state?: string };
type AttendeeUtterance = { speaker_name?: string | null; timestamp_ms?: number | null; transcription?: string | { transcript?: string | null } | null };

function attendeeClient(settings: MeetSettings, apiKey: string): MeetClient {
  const root = attendeeBase(settings.baseUrl);
  const base = `${root ?? ''}/api/v1`;
  const headers = { authorization: `Token ${apiKey}` };
  const guard = () => {
    if (!root) throw new MeetError(0, 'The Attendee address is not valid.');
  };
  return {
    async ping() {
      guard();
      await call(`${base}/bots?page_size=1`, { headers });
    },
    async createBot(input) {
      guard();
      const transcription = settings.transcription === 'captions' ? { meeting_closed_captions: { google_meet_language: MEET_LOCALE[settings.language], merge_consecutive_captions: true } } : { deepgram: { language: settings.language } };
      const bot = await call<AttendeeBot>(`${base}/bots`, {
        method: 'POST',
        headers,
        body: {
          meeting_url: input.meetingUrl,
          bot_name: input.botName.slice(0, 100),
          metadata: { [MEETING_META_KEY]: input.meetingId },
          ...(input.joinAt ? { join_at: new Date(input.joinAt).toISOString() } : {}),
          webhooks: [{ url: input.webhookUrl, triggers: ['bot.state_change', 'transcript.update', 'chat_messages.update'] }],
          transcription_settings: transcription,
          ...(input.greeting ? { bot_chat_message: { to: 'everyone', message: input.greeting.slice(0, 4000) } } : {}),
          automatic_leave_settings: { waiting_room_timeout_seconds: 600, only_participant_in_meeting_timeout_seconds: 60, max_uptime_seconds: MEETING_MAX_SECONDS },
        },
      });
      if (!bot.id) throw new MeetError(502, 'Attendee answered without a bot id.');
      return { id: bot.id, status: bot.state ? attendeeStatus(bot.state) : null };
    },
    async leave(id) {
      guard();
      await call(`${base}/bots/${encodeURIComponent(id)}/leave`, { method: 'POST', headers });
    },
    async cancel(id) {
      guard();
      await call(`${base}/bots/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
    },
    async chat(id, text) {
      guard();
      await call(`${base}/bots/${encodeURIComponent(id)}/send_chat_message`, { method: 'POST', headers, body: { to: 'everyone', message: text } });
    },
    async speak(id, text) {
      guard();
      await call(`${base}/bots/${encodeURIComponent(id)}/speech`, {
        method: 'POST',
        headers,
        body: { text, text_to_speech_settings: { google: { voice_language_code: MEET_LOCALE[settings.language], ...(settings.voiceName ? { voice_name: settings.voiceName } : {}) } } },
        timeoutMs: 30_000,
      });
    },
    async state(id) {
      guard();
      const bot = await call<AttendeeBot>(`${base}/bots/${encodeURIComponent(id)}`, { headers });
      return { status: bot.state ? attendeeStatus(bot.state) : null, final: bot.state ? attendeeFinal(bot.state) : false, detail: null };
    },
    async transcript(id) {
      guard();
      const rows = await call<AttendeeUtterance[]>(`${base}/bots/${encodeURIComponent(id)}/transcript`, { headers, timeoutMs: 30_000 });
      if (!Array.isArray(rows)) return null;
      return rows.map((row) => ({ speaker: row.speaker_name?.trim() ?? '', text: attendeeTranscriptText(row.transcription), offsetMs: Math.round(row.timestamp_ms ?? 0) })).filter((line) => line.text);
    },
  };
}

export function meetClient(settings: MeetSettings, apiKey: string): MeetClient {
  return settings.backend === 'recall' ? recallClient(settings, apiKey) : attendeeClient(settings, apiKey);
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export interface RecallHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export function recallSignatureValid(raw: Buffer, headers: RecallHeaders, secrets: readonly string[], now = Date.now()): boolean {
  if (!headers.id || !headers.timestamp || !headers.signature) return false;
  const seconds = Number(headers.timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > 300) return false;
  const passed = headers.signature
    .split(' ')
    .map((part) => part.split(','))
    .filter(([version, value]) => version === 'v1' && value)
    .map(([, value]) => value);
  if (!passed.length) return false;
  const signed = `${headers.id}.${headers.timestamp}.${raw.toString('utf8')}`;
  for (const secret of secrets) {
    if (!secret.startsWith('whsec_')) continue;
    const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(signed).digest('base64');
    if (passed.some((value) => sameText(value, expected))) return true;
  }
  return false;
}

class RawNumber {
  constructor(readonly text: string) {}
}

function canonical(value: unknown): string {
  if (value instanceof RawNumber) return value.text;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function canonicalJson(raw: string): string | null {
  try {
    return canonical(JSON.parse(raw, (_key: string, value: unknown, context?: { source?: string }) => (typeof value === 'number' ? new RawNumber(context?.source ?? JSON.stringify(value)) : value)));
  } catch {
    return null;
  }
}

export function attendeeSignatureValid(raw: Buffer | string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const body = canonicalJson(typeof raw === 'string' ? raw : raw.toString('utf8'));
  if (body === null) return false;
  const expected = createHmac('sha256', Buffer.from(secret, 'base64')).update(body, 'utf8').digest('base64');
  return sameText(signature.trim(), expected);
}
