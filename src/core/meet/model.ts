import { z } from 'zod';
import type { Language } from '@/core/languages/model';
import { LANGUAGES } from '@/core/languages/model';

export const MEET_BACKENDS = ['recall', 'attendee'] as const;
export type MeetBackend = (typeof MEET_BACKENDS)[number];

export const RECALL_REGIONS = ['us-west-2', 'us-east-1', 'eu-central-1', 'ap-northeast-1'] as const;
export type RecallRegion = (typeof RECALL_REGIONS)[number];

export const MEET_LANGUAGES = LANGUAGES;
export type MeetLanguage = Language;

export const MEET_LOCALE: Record<MeetLanguage, string> = { tr: 'tr-TR', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pt: 'pt-BR', nl: 'nl-NL', ru: 'ru-RU', ar: 'ar-XA' };

const RECALL_LANGUAGES: readonly MeetLanguage[] = ['tr', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ru'];
const CAPTION_LANGUAGES: readonly MeetLanguage[] = RECALL_LANGUAGES;

export const MEET_TRANSCRIPTIONS = ['captions', 'speech'] as const;
export type MeetTranscription = (typeof MEET_TRANSCRIPTIONS)[number];

export const MEETING_MODES = ['notes', 'chat', 'voice'] as const;
export type MeetingMode = (typeof MEETING_MODES)[number];

export const MEETING_STATUSES = ['scheduled', 'joining', 'waiting', 'in_call', 'ended', 'failed'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const REPORT_STATUSES = ['none', 'pending', 'ready', 'failed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const UTTERANCE_KINDS = ['speech', 'chat', 'bot', 'event'] as const;
export type UtteranceKind = (typeof UTTERANCE_KINDS)[number];

export const MEET_CHAT_LIMIT = 4000;
export const MEET_SPEECH_LIMIT = 1200;
export const MEETING_TITLE_MAX = 120;
export const MAX_WAKE_WORDS = 5;
export const MAX_SCHEDULE_DAYS = 30;
export const WAKE_WINDOW_MS = 30_000;
export const TRANSCRIPT_CONTEXT_CHARS = 12_000;
export const REPORT_TRANSCRIPT_CHARS = 400_000;
export const MEETING_MAX_SECONDS = 4 * 3600;
export const MEETING_META_KEY = 'wizmoni_meeting';

const optionalId = z.string().trim().min(1).max(64).nullable().default(null);

export const meetSettingsSchema = z.object({
  backend: z.enum(MEET_BACKENDS).default('recall'),
  region: z.enum(RECALL_REGIONS).default('us-west-2'),
  baseUrl: z.string().trim().max(300, 'meet.error.baseUrl').default(''),
  language: z.enum(MEET_LANGUAGES).default('tr'),
  transcription: z.enum(MEET_TRANSCRIPTIONS).default('captions'),
  replies: z.enum(MEETING_MODES).default('chat'),
  voiceName: z
    .string()
    .trim()
    .max(80, 'meet.error.voiceName')
    .regex(/^(?:[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+)?$/, 'meet.error.voiceName')
    .default(''),
  ttsCredentialId: optionalId,
  wakeWords: z.array(z.string().trim().min(2, 'meet.error.wakeWord').max(40, 'meet.error.wakeWord')).max(MAX_WAKE_WORDS, 'meet.error.wakeWords').default([]),
  answerLimit: z.number().int().min(1, 'meet.error.answerLimit').max(500, 'meet.error.answerLimit').default(40),
  defaultProjectId: optionalId,
});
export type MeetSettings = z.infer<typeof meetSettingsSchema>;
export type MeetSettingsInput = z.input<typeof meetSettingsSchema>;

export const meetSecretSchema = z.object({
  apiKey: z.string().trim().min(16, 'meet.error.apiKey').max(512, 'meet.error.apiKey'),
  webhookSecret: z.string().trim().min(16, 'meet.error.webhookSecret').max(512, 'meet.error.webhookSecret'),
  statusSecret: z.string().trim().max(512, 'meet.error.webhookSecret').default(''),
});
export type MeetSecret = z.infer<typeof meetSecretSchema>;

const RECALL_SECRET = /^whsec_[A-Za-z0-9+/]{16,}={0,2}$/;
const BASE64_SECRET = /^[A-Za-z0-9+/]{16,}={0,2}$/;

export function meetSecretProblem(backend: MeetBackend, secret: MeetSecret): string | null {
  if (backend === 'recall') {
    if (!RECALL_SECRET.test(secret.webhookSecret)) return 'meet.error.recallSecret';
    if (secret.statusSecret && !RECALL_SECRET.test(secret.statusSecret)) return 'meet.error.recallSecret';
    return null;
  }
  return BASE64_SECRET.test(secret.webhookSecret) ? null : 'meet.error.attendeeSecret';
}

export function attendeeBase(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function meetLanguageProblem(settings: Pick<MeetSettings, 'backend' | 'transcription' | 'language' | 'replies' | 'voiceName'>): 'meet.error.languageRecall' | 'meet.error.languageCaptions' | 'meet.error.voiceLanguage' | null {
  if (settings.backend === 'recall' && !RECALL_LANGUAGES.includes(settings.language)) return 'meet.error.languageRecall';
  if (settings.transcription === 'captions' && !CAPTION_LANGUAGES.includes(settings.language)) return 'meet.error.languageCaptions';
  if (settings.replies === 'voice' && settings.voiceName && !settings.voiceName.startsWith(`${MEET_LOCALE[settings.language]}-`)) return 'meet.error.voiceLanguage';
  return null;
}

export function meetSettingsProblem(settings: MeetSettings, granted: ReadonlySet<string>): string | null {
  if (settings.backend === 'attendee' && !attendeeBase(settings.baseUrl)) return 'meet.error.baseUrl';
  const language = meetLanguageProblem(settings);
  if (language) return language;
  if (settings.backend === 'recall' && settings.replies === 'voice' && !settings.ttsCredentialId) return 'meet.error.voiceCredential';
  if (settings.defaultProjectId && !granted.has(settings.defaultProjectId)) return 'bots.error.channelProjects';
  return null;
}

export function meetingUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'meet.google.com' || url.username || url.password) return null;
  const code = url.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  return /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(code) ? `https://meet.google.com/${code}` : null;
}

export const meetingFormSchema = z.object({
  channelId: z.string().trim().min(1, 'meet.error.channel').max(64, 'meet.error.channel'),
  url: z.string().trim().min(1, 'meet.error.url').max(500, 'meet.error.url'),
  title: z.string().trim().max(MEETING_TITLE_MAX, 'meet.error.title').default(''),
  mode: z.enum(MEETING_MODES).default('chat'),
  projectId: optionalId,
  joinAt: z.number().int().nullable().default(null),
});
export type MeetingForm = z.infer<typeof meetingFormSchema>;
export type MeetingFormInput = z.input<typeof meetingFormSchema>;

export function modeAllowed(mode: MeetingMode, replies: MeetingMode): boolean {
  return MEETING_MODES.indexOf(mode) <= MEETING_MODES.indexOf(replies);
}

export function joinProblem(joinAt: number | null, now: number): string | null {
  if (joinAt === null) return null;
  if (joinAt < now + 60_000) return 'meet.error.joinPast';
  if (joinAt > now + MAX_SCHEDULE_DAYS * 86_400_000) return 'meet.error.joinFar';
  return null;
}

export function isMeetingStatus(value: string): value is MeetingStatus {
  return (MEETING_STATUSES as readonly string[]).includes(value);
}

export function isMeetingMode(value: string): value is MeetingMode {
  return (MEETING_MODES as readonly string[]).includes(value);
}

export function meetingOpen(status: string): boolean {
  return status === 'scheduled' || status === 'joining' || status === 'waiting' || status === 'in_call';
}

const STATUS_RANK: Record<MeetingStatus, number> = { scheduled: 0, joining: 1, waiting: 2, in_call: 3, ended: 4, failed: 4 };

export function nextMeetingStatus(current: string, incoming: MeetingStatus): MeetingStatus | null {
  const now: MeetingStatus = isMeetingStatus(current) ? current : 'joining';
  if (now === 'ended' || now === 'failed' || incoming === now) return null;
  return STATUS_RANK[incoming] >= STATUS_RANK[now] ? incoming : null;
}

export function recallStatus(code: string): MeetingStatus | null {
  switch (code.replace(/^bot\./, '')) {
    case 'joining_call':
      return 'joining';
    case 'in_waiting_room':
      return 'waiting';
    case 'in_call_not_recording':
    case 'in_call_recording':
    case 'recording_permission_allowed':
    case 'recording_permission_denied':
      return 'in_call';
    case 'call_ended':
    case 'done':
      return 'ended';
    case 'fatal':
      return 'failed';
    default:
      return null;
  }
}

export function recallFinal(code: string): boolean {
  const name = code.replace(/^bot\./, '');
  return name === 'done' || name === 'fatal';
}

export function attendeeFinal(state: string): boolean {
  return state === 'ended' || state === 'fatal_error';
}

export const REPORT_STALE_MS = 15 * 60_000;

export function attendeeStatus(state: string): MeetingStatus | null {
  switch (state) {
    case 'scheduled':
    case 'staged':
      return 'scheduled';
    case 'ready':
    case 'joining':
      return 'joining';
    case 'waiting_room':
      return 'waiting';
    case 'post_processing':
    case 'ended':
      return 'ended';
    case 'fatal_error':
      return 'failed';
    default:
      return state.startsWith('joined_') ? 'in_call' : null;
  }
}

export function foldText(value: string): string {
  return value
    .toLocaleLowerCase('en')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const FILLERS = new Set(['hey', 'hi', 'hello', 'ok', 'okay', 'so', 'please', 'merhaba', 'selam', 'tamam', 'evet', 'peki', 'bak', 'acaba', 'lutfen', 'sey']);

export function wakeWords(botName: string, extra: readonly string[]): string[][] {
  return [...new Set([botName, ...extra].map(foldText).filter((word) => word.length >= 2))].map((word) => word.split(' '));
}

export type Addressed = 'question' | 'wake' | null;

export function addressed(text: string, words: readonly (readonly string[])[], kind: 'speech' | 'chat'): Addressed {
  const tokens = foldText(text).split(' ').filter(Boolean);
  for (const word of words) {
    for (let index = 0; index + word.length <= tokens.length; index += 1) {
      if (!word.every((part, offset) => tokens[index + offset] === part)) continue;
      const before = tokens.slice(0, index);
      const leading = index <= 2 && before.every((token) => FILLERS.has(token));
      const trailing = index + word.length === tokens.length && /\?\s*$/.test(text);
      if (kind !== 'chat' && !leading && !trailing) continue;
      const rest = tokens.filter((token, position) => (position < index || position >= index + word.length) && !FILLERS.has(token));
      return rest.length ? 'question' : 'wake';
    }
  }
  return null;
}

export interface TranscriptEntry {
  kind: string;
  speaker: string;
  text: string;
  at: number;
}

function entryLine(entry: TranscriptEntry, botName: string, someone: string): string {
  const who = entry.kind === 'bot' ? `${botName} (you)` : entry.speaker.trim() || someone;
  return `${entry.kind === 'chat' ? '[chat] ' : ''}${who}: ${entry.text.replace(/\s+/g, ' ').trim()}`;
}

export function recentTranscript(entries: readonly TranscriptEntry[], botName: string, budget = TRANSCRIPT_CONTEXT_CHARS): string {
  const out: string[] = [];
  let size = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.kind === 'event') continue;
    const line = entryLine(entry, botName, 'Someone');
    if (size + line.length + 1 > budget) break;
    out.push(line);
    size += line.length + 1;
  }
  return out.reverse().join('\n');
}

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function fullTranscript(entries: readonly TranscriptEntry[], botName: string, startedAt: number | null, budget = REPORT_TRANSCRIPT_CHARS): { text: string; truncated: boolean } {
  const start = startedAt ?? entries.find((entry) => entry.kind !== 'event')?.at ?? 0;
  const lines = entries.filter((entry) => entry.kind !== 'event').map((entry) => `[${clock(entry.at - start)}] ${entryLine(entry, botName, 'Someone')}`);
  const size = lines.reduce((sum, line) => sum + line.length + 1, 0);
  if (size <= budget) return { text: lines.join('\n'), truncated: false };
  const head: string[] = [];
  const tail: string[] = [];
  let used = 0;
  for (let low = 0, high = lines.length - 1; low <= high; ) {
    const takeHead = head.length <= tail.length;
    const line = takeHead ? lines[low] : lines[high];
    if (used + line.length + 1 > budget) break;
    used += line.length + 1;
    if (takeHead) {
      head.push(line);
      low += 1;
    } else {
      tail.unshift(line);
      high -= 1;
    }
  }
  const omitted = lines.length - head.length - tail.length;
  return { text: [...head, `[… ${omitted} lines from the middle of the meeting are left out …]`, ...tail].join('\n'), truncated: true };
}

export function participantsOf(entries: readonly TranscriptEntry[]): string[] {
  return [...new Set(entries.filter((entry) => entry.kind === 'speech' || entry.kind === 'chat').map((entry) => entry.speaker.trim()).filter(Boolean))];
}

export function sameSpeaker(a: string, b: string): boolean {
  return foldText(a) !== '' && foldText(a) === foldText(b);
}
