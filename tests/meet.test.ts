import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attendeeEvents, recallEvents } from '@/core/meet/events';
import { meetChatParts, spokenText, toPlain } from '@/core/meet/format';
import {
  MEET_SPEECH_LIMIT,
  addressed,
  attendeeBase,
  attendeeFinal,
  attendeeStatus,
  fullTranscript,
  joinProblem,
  MEET_LANGUAGES,
  meetLanguageProblem,
  meetSecretProblem,
  meetSecretSchema,
  meetSettingsProblem,
  meetSettingsSchema,
  meetingFormSchema,
  meetingUrl,
  modeAllowed,
  nextMeetingStatus,
  participantsOf,
  recallFinal,
  recallStatus,
  recentTranscript,
  sameSpeaker,
  wakeWords,
} from '@/core/meet/model';
import { MEETING_REPORT_JSON_SCHEMA, cleanReport, meetingReportSchema, reportContext, reportInstruction } from '@/core/meet/report';
import { MEET_TEXT, MEET_TEXT_KEYS } from '@/core/meet/texts';
import { gcpFetch } from '@/services/gcp/auth';
import { MeetError, SILENT_MP3, attendeeSignatureValid, canonicalJson, meetClient, recallSignatureValid } from '@/services/meet/api';

vi.mock('@/services/gcp/auth', () => ({
  GcpError: class GcpError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
  gcpFetch: vi.fn(),
}));

const RECALL_SECRET = `whsec_${Buffer.from('recall-verification-secret-32b!!').toString('base64')}`;

function recallSign(body: string, id: string, timestamp: string, secret = RECALL_SECRET): string {
  return createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(gcpFetch).mockReset();
});

describe('meet settings', () => {
  it('fills defaults and checks the backend specific parts', () => {
    const settings = meetSettingsSchema.parse({});
    expect(settings).toMatchObject({ backend: 'recall', region: 'us-west-2', language: 'tr', transcription: 'captions', replies: 'chat', answerLimit: 40, wakeWords: [] });
    expect(meetSettingsProblem(settings, new Set())).toBeNull();
    expect(meetSettingsProblem({ ...settings, backend: 'attendee', baseUrl: 'ftp://x' }, new Set())).toBe('meet.error.baseUrl');
    expect(meetSettingsProblem({ ...settings, replies: 'voice' }, new Set())).toBe('meet.error.voiceCredential');
    expect(meetSettingsProblem({ ...settings, backend: 'attendee', baseUrl: 'https://a.example.com', replies: 'voice' }, new Set())).toBeNull();
    expect(meetSettingsProblem({ ...settings, defaultProjectId: 'p1' }, new Set(['p2']))).toBe('bots.error.channelProjects');
    expect(meetSettingsSchema.safeParse({ voiceName: 'tr-TR-Wavenet-A' }).success).toBe(true);
    expect(meetSettingsSchema.safeParse({ voiceName: 'not a voice' }).success).toBe(false);
    expect(meetSettingsSchema.safeParse({ wakeWords: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(false);
  });

  it('offers every bot language where the meeting service can transcribe it', () => {
    const settings = meetSettingsSchema.parse({});
    expect(MEET_LANGUAGES).toHaveLength(10);
    for (const language of ['tr', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ru'] as const) {
      expect(meetLanguageProblem({ ...settings, language })).toBeNull();
      expect(meetLanguageProblem({ ...settings, backend: 'attendee', language })).toBeNull();
    }
    expect(meetLanguageProblem({ ...settings, language: 'ar' })).toBe('meet.error.languageRecall');
    expect(meetLanguageProblem({ ...settings, language: 'ar', transcription: 'speech' })).toBe('meet.error.languageRecall');
    expect(meetLanguageProblem({ ...settings, backend: 'attendee', language: 'ar' })).toBe('meet.error.languageCaptions');
    expect(meetLanguageProblem({ ...settings, backend: 'attendee', language: 'ar', transcription: 'speech' })).toBeNull();
    expect(meetLanguageProblem({ ...settings, language: 'de', replies: 'voice', voiceName: 'de-DE-Wavenet-B' })).toBeNull();
    expect(meetLanguageProblem({ ...settings, language: 'de', replies: 'voice', voiceName: 'tr-TR-Wavenet-A' })).toBe('meet.error.voiceLanguage');
    expect(meetLanguageProblem({ ...settings, language: 'de', replies: 'chat', voiceName: 'tr-TR-Wavenet-A' })).toBeNull();
    expect(meetSettingsProblem({ ...settings, language: 'ar' }, new Set())).toBe('meet.error.languageRecall');
    expect(reportInstruction('Wizard', 'de')).toContain('Write every field in German.');
    for (const texts of Object.values(MEET_TEXT)) for (const key of MEET_TEXT_KEYS) expect(texts[key].trim()).not.toBe('');
  });

  it('accepts only the right secret shape for each backend', () => {
    const recall = meetSecretSchema.parse({ apiKey: 'k'.repeat(32), webhookSecret: RECALL_SECRET });
    expect(meetSecretProblem('recall', recall)).toBeNull();
    expect(meetSecretProblem('recall', { ...recall, webhookSecret: 'plain-secret-value-1234' })).toBe('meet.error.recallSecret');
    expect(meetSecretProblem('recall', { ...recall, statusSecret: 'nope' })).toBe('meet.error.recallSecret');
    expect(meetSecretProblem('attendee', { ...recall, webhookSecret: Buffer.from('x'.repeat(32)).toString('base64') })).toBeNull();
    expect(meetSecretProblem('attendee', recall)).toBe('meet.error.attendeeSecret');
  });

  it('normalizes the Attendee address', () => {
    expect(attendeeBase('https://attendee.example.com/')).toBe('https://attendee.example.com');
    expect(attendeeBase('http://10.0.0.5:8000/attendee//')).toBe('http://10.0.0.5:8000/attendee');
    expect(attendeeBase('https://user:pw@attendee.example.com')).toBeNull();
    expect(attendeeBase('https://attendee.example.com/?x=1')).toBeNull();
    expect(attendeeBase('file:///etc/passwd')).toBeNull();
  });
});

describe('meetings', () => {
  it('only takes Google Meet links and cleans them', () => {
    expect(meetingUrl(' https://meet.google.com/ABC-defg-hij?authuser=1 ')).toBe('https://meet.google.com/abc-defg-hij');
    expect(meetingUrl('http://meet.google.com/abc-defg-hij')).toBeNull();
    expect(meetingUrl('https://meet.google.com.evil.test/abc-defg-hij')).toBeNull();
    expect(meetingUrl('https://zoom.us/j/123')).toBeNull();
    expect(meetingUrl('https://meet.google.com/lookup/abc')).toBeNull();
  });

  it('checks the form, the mode ceiling and the join time', () => {
    expect(meetingFormSchema.safeParse({ channelId: 'c1', url: 'x', title: 't'.repeat(121) }).success).toBe(false);
    expect(meetingFormSchema.parse({ channelId: 'c1', url: 'x' })).toMatchObject({ mode: 'chat', projectId: null, joinAt: null, title: '' });
    expect(modeAllowed('notes', 'chat')).toBe(true);
    expect(modeAllowed('voice', 'chat')).toBe(false);
    expect(modeAllowed('voice', 'voice')).toBe(true);
    const now = Date.UTC(2026, 11, 19, 12);
    expect(joinProblem(null, now)).toBeNull();
    expect(joinProblem(now + 30_000, now)).toBe('meet.error.joinPast');
    expect(joinProblem(now + 31 * 86_400_000, now)).toBe('meet.error.joinFar');
    expect(joinProblem(now + 3_600_000, now)).toBeNull();
  });

  it('moves the status only forward', () => {
    expect(nextMeetingStatus('joining', 'in_call')).toBe('in_call');
    expect(nextMeetingStatus('in_call', 'waiting')).toBeNull();
    expect(nextMeetingStatus('in_call', 'in_call')).toBeNull();
    expect(nextMeetingStatus('ended', 'in_call')).toBeNull();
    expect(nextMeetingStatus('failed', 'ended')).toBeNull();
    expect(nextMeetingStatus('in_call', 'failed')).toBe('failed');
    expect(nextMeetingStatus('scheduled', 'joining')).toBe('joining');
  });

  it('maps the backend states and knows which are final', () => {
    expect(recallStatus('bot.joining_call')).toBe('joining');
    expect(recallStatus('in_waiting_room')).toBe('waiting');
    expect(recallStatus('bot.in_call_recording')).toBe('in_call');
    expect(recallStatus('bot.call_ended')).toBe('ended');
    expect(recallStatus('bot.fatal')).toBe('failed');
    expect(recallStatus('bot.breakout_room_entered')).toBeNull();
    expect(recallFinal('bot.call_ended')).toBe(false);
    expect(recallFinal('bot.done')).toBe(true);
    expect(attendeeStatus('joined_recording')).toBe('in_call');
    expect(attendeeStatus('waiting_room')).toBe('waiting');
    expect(attendeeStatus('post_processing')).toBe('ended');
    expect(attendeeStatus('leaving')).toBeNull();
    expect(attendeeFinal('post_processing')).toBe(false);
    expect(attendeeFinal('ended')).toBe(true);
    expect(attendeeFinal('fatal_error')).toBe(true);
  });
});

describe('who the bot is spoken to', () => {
  const words = wakeWords('Wizard', ['Asistan Wizard']);

  it('answers a spoken question that starts or ends with its name', () => {
    expect(addressed('Wizard, hata oranı nedir?', words, 'speech')).toBe('question');
    expect(addressed('Hey Wizard what is the error rate', words, 'speech')).toBe('question');
    expect(addressed('Peki asistan wizard son deploy ne zaman', words, 'speech')).toBe('question');
    expect(addressed('Bugünkü hata oranı ne, Wizard?', words, 'speech')).toBe('question');
    expect(addressed('Wizard?', words, 'speech')).toBe('wake');
    expect(addressed('Tamam Wizard', words, 'speech')).toBe('wake');
  });

  it('ignores the name in the middle of speech but not in chat', () => {
    expect(addressed('Dün Wizard ile konuştuk ve karar verdik', words, 'speech')).toBeNull();
    expect(addressed('Bugünkü hata oranı ne Wizard', words, 'speech')).toBeNull();
    expect(addressed('dün wizard ile konuştuk, sence ne yapalım', words, 'chat')).toBe('question');
    expect(addressed('Toplantı başlasın', words, 'chat')).toBeNull();
  });

  it('folds case, accents and the Turkish dotless i', () => {
    expect(wakeWords('IŞIK', [])).toEqual([['isik']]);
    expect(addressed('Işık, durum ne?', wakeWords('Işık', []), 'speech')).toBe('question');
    expect(sameSpeaker('İLKER Bot', 'ilker bot')).toBe(true);
    expect(sameSpeaker('', '')).toBe(false);
  });
});

describe('transcripts', () => {
  const start = Date.UTC(2026, 11, 19, 10);
  const entries = [
    { kind: 'event', speaker: '', text: '', at: start },
    { kind: 'speech', speaker: 'Ayşe', text: 'Deploy  yarın.', at: start + 5_000 },
    { kind: 'chat', speaker: 'Mehmet', text: 'Wizard, hata oranı?', at: start + 65_000 },
    { kind: 'bot', speaker: 'Wizard', text: 'Yüzde 0,2.', at: start + 70_000 },
    { kind: 'speech', speaker: '', text: 'Tamam.', at: start + 3_725_000 },
  ];

  it('builds the recent context within its budget, newest kept', () => {
    expect(recentTranscript(entries, 'Wizard')).toBe('Ayşe: Deploy yarın.\n[chat] Mehmet: Wizard, hata oranı?\nWizard (you): Yüzde 0,2.\nSomeone: Tamam.');
    expect(recentTranscript(entries, 'Wizard', 43)).toBe('Wizard (you): Yüzde 0,2.\nSomeone: Tamam.');
  });

  it('stamps the full transcript and keeps head and tail when it is too long', () => {
    const full = fullTranscript(entries, 'Wizard', start);
    expect(full.truncated).toBe(false);
    expect(full.text.split('\n')).toEqual(['[00:05] Ayşe: Deploy yarın.', '[01:05] [chat] Mehmet: Wizard, hata oranı?', '[01:10] Wizard (you): Yüzde 0,2.', '[1:02:05] Someone: Tamam.']);
    const long = Array.from({ length: 50 }, (_, index) => ({ kind: 'speech', speaker: 'A', text: `line ${index}`, at: start + index * 1000 }));
    const cut = fullTranscript(long, 'Wizard', start, 200);
    expect(cut.truncated).toBe(true);
    expect(cut.text).toContain('line 0');
    expect(cut.text).toContain('line 49');
    expect(cut.text).toMatch(/lines from the middle of the meeting are left out/);
    expect(participantsOf(entries)).toEqual(['Ayşe', 'Mehmet']);
  });
});

describe('meet events', () => {
  const recallBot = { id: 'rb-1', metadata: { wizmoni_meeting: 'm-1' } };

  it('reads Recall status, transcript and chat webhooks', () => {
    const now = Date.UTC(2026, 11, 19, 10);
    expect(recallEvents({ event: 'bot.in_waiting_room', data: { data: { code: 'in_waiting_room', sub_code: null, updated_at: '2026-12-19T10:00:05Z' }, bot: recallBot } }, now)).toEqual([
      { kind: 'status', botId: 'rb-1', meetingId: 'm-1', status: 'waiting', final: false, detail: null, at: Date.parse('2026-12-19T10:00:05Z') },
    ]);
    expect(recallEvents({ event: 'bot.done', data: { data: { code: 'done' }, bot: recallBot } }, now)[0]).toMatchObject({ status: 'ended', final: true });
    const speech = recallEvents(
      {
        event: 'transcript.data',
        data: {
          data: {
            words: [
              { text: 'Wizard', start_timestamp: { relative: 12.5, absolute: '2026-12-19T10:00:12.500Z' } },
              { text: ',', start_timestamp: null },
              { text: 'durum', start_timestamp: null },
              { text: 'ne?', start_timestamp: null },
            ],
            participant: { id: 100, name: 'Ayşe ' },
          },
          bot: recallBot,
        },
      },
      now,
    );
    expect(speech).toEqual([{ kind: 'speech', botId: 'rb-1', meetingId: 'm-1', id: 'speech:100:12500', speaker: 'Ayşe', text: 'Wizard, durum ne?', at: Date.parse('2026-12-19T10:00:12.500Z'), offsetMs: 12500, toBot: false }]);
    const chat = recallEvents({ event: 'participant_events.chat_message', data: { data: { participant: { id: 7, name: 'Mehmet' }, timestamp: { relative: 3, absolute: null }, data: { text: 'hello', to: 'only_bot' } }, bot: recallBot } }, now);
    expect(chat[0]).toMatchObject({ kind: 'chat', id: 'chat:7:3000', toBot: true, at: now });
    expect(recallEvents({ event: 'transcript.partial_data', data: { data: {}, bot: recallBot } })).toEqual([]);
    expect(recallEvents({ nope: true })).toEqual([]);
  });

  it('reads Attendee state, transcript and chat webhooks', () => {
    const now = 1_000;
    const base = { idempotency_key: 'k', bot_id: 'bot_x', bot_metadata: { wizmoni_meeting: 'm-2' } };
    expect(attendeeEvents({ ...base, trigger: 'bot.state_change', data: { new_state: 'ended', old_state: 'post_processing', created_at: null, event_type: 'post_processing_completed', event_sub_type: null } }, now)).toEqual([
      { kind: 'status', botId: 'bot_x', meetingId: 'm-2', status: 'ended', final: true, detail: 'post_processing_completed', at: now },
    ]);
    expect(attendeeEvents({ ...base, trigger: 'bot.state_change', data: { new_state: 'leaving' } }, now)).toEqual([]);
    expect(attendeeEvents({ ...base, trigger: 'transcript.update', data: { speaker_name: 'Ayşe', speaker_uuid: 'u1', timestamp_ms: 4200, duration_ms: 900, transcription: { transcript: ' Merhaba  ekip ', words: null } } }, now)[0]).toMatchObject({
      kind: 'speech',
      id: 'speech:u1:4200',
      text: 'Merhaba ekip',
      speaker: 'Ayşe',
    });
    expect(attendeeEvents({ ...base, trigger: 'transcript.update', data: { speaker_name: 'A', transcription: 'plain text' } }, now)[0]).toMatchObject({ text: 'plain text' });
    expect(attendeeEvents({ ...base, trigger: 'chat_messages.update', data: { id: 'msg_1', to: 'specific_user', text: 'selam', sender_name: 'Mehmet', timestamp_ms: 5 } }, now)[0]).toMatchObject({ kind: 'chat', id: 'chat:msg_1', toBot: true });
    expect(attendeeEvents({ ...base, trigger: 'participant_events.join_leave', data: {} }, now)).toEqual([]);
  });
});

describe('meet text', () => {
  it('turns markdown into plain chat text', () => {
    expect(toPlain('## Durum\n\n**Hata** oranı `0,2%`. [Panel](https://x.test/p)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode\n```\n---\n> alıntı')).toBe('Durum\n\nHata oranı 0,2%. Panel (https://x.test/p)\n\na · b\n1 · 2\n\ncode\nalıntı');
    expect(meetChatParts('x'.repeat(9000)).length).toBe(3);
  });

  it('keeps spoken answers short and free of links and bullets', () => {
    expect(spokenText('- Bir: [log](https://x.test)\n- İki https://y.test bitti')).toBe('Bir: log İki bitti');
    const long = `${'Bu cümle uzun. '.repeat(120)}`;
    const spoken = spokenText(long);
    expect(spoken.length).toBeLessThanOrEqual(MEET_SPEECH_LIMIT);
    expect(spoken.endsWith('.')).toBe(true);
  });
});

describe('meeting reports', () => {
  it('has a JSON schema the model can follow and cleans what comes back', () => {
    expect(JSON.parse(MEETING_REPORT_JSON_SCHEMA)).toMatchObject({ type: 'object' });
    const report = meetingReportSchema.parse({
      summary: ' Özet. ',
      topics: [
        { title: '  Deploy ', notes: [' yarın ', ''] },
        { title: '', notes: [] },
      ],
      decisions: ['  karar  ', ''],
      actionItems: [
        { text: ' Testleri yaz ', owner: ' Ayşe ', due: ' Cuma ' },
        { text: '  ', owner: '', due: '' },
      ],
      openQuestions: [],
    });
    expect(cleanReport(report)).toEqual({ summary: 'Özet.', topics: [{ title: 'Deploy', notes: ['yarın'] }], decisions: ['karar'], actionItems: [{ text: 'Testleri yaz', owner: 'Ayşe', due: 'Cuma' }], openQuestions: [] });
    const context = reportContext({ title: 'Sync', startedAt: null, endedAt: null, participants: [], transcript: 'x', truncated: true });
    expect(context).toContain('Participants: unknown');
    expect(context).toContain('part of its middle is left out');
  });
});

describe('meet signatures', () => {
  it('checks Recall signatures with a five minute window and any listed secret', () => {
    const body = '{"event":"bot.done"}';
    const now = 1_766_140_000_000;
    const timestamp = String(Math.floor(now / 1000));
    const signature = `v1,${recallSign(body, 'msg_1', timestamp)}`;
    const raw = Buffer.from(body);
    expect(recallSignatureValid(raw, { id: 'msg_1', timestamp, signature }, [RECALL_SECRET], now)).toBe(true);
    expect(recallSignatureValid(raw, { id: 'msg_1', timestamp, signature: `v1,bad v1,${recallSign(body, 'msg_1', timestamp)}` }, [RECALL_SECRET], now)).toBe(true);
    expect(recallSignatureValid(Buffer.from('{"event":"bot.fatal"}'), { id: 'msg_1', timestamp, signature }, [RECALL_SECRET], now)).toBe(false);
    expect(recallSignatureValid(raw, { id: 'msg_2', timestamp, signature }, [RECALL_SECRET], now)).toBe(false);
    expect(recallSignatureValid(raw, { id: 'msg_1', timestamp, signature }, [RECALL_SECRET], now + 6 * 60_000)).toBe(false);
    const other = `whsec_${Buffer.from('another-endpoint-secret-32bytes!').toString('base64')}`;
    expect(recallSignatureValid(raw, { id: 'msg_1', timestamp, signature: `v1,${recallSign(body, 'msg_1', timestamp, other)}` }, [RECALL_SECRET, other], now)).toBe(true);
    expect(recallSignatureValid(raw, { id: null, timestamp, signature }, [RECALL_SECRET], now)).toBe(false);
  });

  it('matches the Python reference for Attendee signatures', () => {
    const body =
      '{"idempotency_key": "k1", "bot_id": "bot_1", "bot_metadata": {"wizmoni_meeting": "m1"}, "trigger": "transcript.update", "data": {"speaker_name": "Ay\\u015fe", "timestamp_ms": 1200, "duration_ms": 800, "transcription": {"transcript": "Merhaba \\"d\\u00fcnya\\"\\n", "words": [{"word": "x", "start": 1.0, "end": 2.5}]}}}';
    const secret = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
    expect(canonicalJson(body)).toBe(
      '{"bot_id":"bot_1","bot_metadata":{"wizmoni_meeting":"m1"},"data":{"duration_ms":800,"speaker_name":"Ayşe","timestamp_ms":1200,"transcription":{"transcript":"Merhaba \\"dünya\\"\\n","words":[{"end":2.5,"start":1.0,"word":"x"}]}},"idempotency_key":"k1","trigger":"transcript.update"}',
    );
    expect(attendeeSignatureValid(Buffer.from(body), 'SC8/ctpv3EUqPEzot7V8pPA/hrjQau8Eze+K5IkyJg8=', secret)).toBe(true);
    expect(attendeeSignatureValid(Buffer.from(body.replace('Ay', 'Ai')), 'SC8/ctpv3EUqPEzot7V8pPA/hrjQau8Eze+K5IkyJg8=', secret)).toBe(false);
    expect(attendeeSignatureValid(Buffer.from('not json'), 'x', secret)).toBe(false);
    expect(attendeeSignatureValid(Buffer.from(body), null, secret)).toBe(false);
  });
});

describe('meet clients', () => {
  const recall = meetSettingsSchema.parse({ backend: 'recall', region: 'eu-central-1', replies: 'voice', ttsCredentialId: 'cred-1', voiceName: 'tr-TR-Wavenet-A' });
  const attendee = meetSettingsSchema.parse({ backend: 'attendee', baseUrl: 'https://attendee.example.test', language: 'en', transcription: 'speech' });
  const request = { meetingId: 'm-1', meetingUrl: 'https://meet.google.com/abc-defg-hij', botName: 'Wizard', webhookUrl: 'https://panel.example.test/api/bots/meet/c1', greeting: 'Merhaba, ben Wizard.', voice: true, joinAt: Date.UTC(2026, 11, 20, 9) };

  function stub(...responses: { status?: number; body: unknown }[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const next = responses.shift() ?? { body: {} };
        return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), { status: next.status ?? 200 });
      }),
    );
    return calls;
  }

  it('creates a Recall bot with captions, the webhook, greeting, audio and auto leave', async () => {
    const calls = stub({ body: { id: 'rb-1', status_changes: [{ code: 'ready' }] } });
    const created = await meetClient(recall, 'recall-key').createBot(request);
    expect(created).toEqual({ id: 'rb-1', status: null });
    expect(calls[0].url).toBe('https://eu-central-1.recall.ai/api/v1/bot/');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('recall-key');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      meeting_url: 'https://meet.google.com/abc-defg-hij',
      bot_name: 'Wizard',
      metadata: { wizmoni_meeting: 'm-1' },
      join_at: '2026-12-20T09:00:00.000Z',
      recording_config: { transcript: { provider: { meeting_captions: { language_code: 'tr' } } }, realtime_endpoints: [{ type: 'webhook', url: request.webhookUrl, events: ['transcript.data', 'participant_events.chat_message'] }] },
      chat: { on_bot_join: { send_to: 'everyone', message: 'Merhaba, ben Wizard.' } },
      automatic_audio_output: { in_call_recording: { data: { kind: 'mp3', b64_data: SILENT_MP3 } } },
      automatic_leave: { waiting_room_timeout: 600, everyone_left_timeout: { timeout: 60 }, in_call_recording_timeout: 14400 },
    });
  });

  it('speaks through Google Text-to-Speech on Recall and reads the final transcript', async () => {
    vi.mocked(gcpFetch).mockResolvedValue({ audioContent: 'QUJD' });
    const calls = stub(
      { body: {} },
      { body: { id: 'rb-1', recordings: [{ media_shortcuts: { transcript: { data: { download_url: 'https://files.example.test/t.json' } } } }] } },
      {
        body: [
          { participant: { name: 'Ayşe' }, words: [{ text: 'Merhaba', start_timestamp: { relative: 1.25 } }, { text: 'ekip', start_timestamp: null }, { text: '.', start_timestamp: null }] },
          { participant: { name: 'Mehmet' }, words: [] },
        ],
      },
      { body: { id: 'rb-1', status_changes: [{ code: 'in_call_recording' }, { code: 'done', sub_code: null }] } },
    );
    const client = meetClient(recall, 'recall-key');
    await client.speak('rb-1', 'Yüzde 0,2.');
    expect(vi.mocked(gcpFetch).mock.calls[0][0]).toBe('cred-1');
    expect(vi.mocked(gcpFetch).mock.calls[0][2]).toMatchObject({ method: 'POST', body: { input: { text: 'Yüzde 0,2.' }, voice: { languageCode: 'tr-TR', name: 'tr-TR-Wavenet-A' }, audioConfig: { audioEncoding: 'MP3' } } });
    expect(calls[0].url).toBe('https://eu-central-1.recall.ai/api/v1/bot/rb-1/output_audio/');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ kind: 'mp3', b64_data: 'QUJD' });
    expect(await client.transcript('rb-1')).toEqual([{ speaker: 'Ayşe', text: 'Merhaba ekip.', offsetMs: 1250 }]);
    expect(await client.state('rb-1')).toEqual({ status: 'ended', final: true, detail: null });
  });

  it('drives Attendee with its token, Deepgram and its own speech', async () => {
    const calls = stub({ body: { id: 'bot_x', state: 'joining' } }, { body: {} }, { body: {} }, { status: 400, body: { detail: 'Bot is not in the meeting' } });
    const client = meetClient(attendee, 'att-key');
    expect(await client.createBot({ ...request, voice: false, joinAt: null })).toEqual({ id: 'bot_x', status: 'joining' });
    expect(calls[0].url).toBe('https://attendee.example.test/api/v1/bots');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Token att-key');
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      webhooks: [{ url: request.webhookUrl, triggers: ['bot.state_change', 'transcript.update', 'chat_messages.update'] }],
      transcription_settings: { deepgram: { language: 'en' } },
      bot_chat_message: { to: 'everyone', message: 'Merhaba, ben Wizard.' },
      automatic_leave_settings: { waiting_room_timeout_seconds: 600, only_participant_in_meeting_timeout_seconds: 60, max_uptime_seconds: 14400 },
    });
    await client.chat('bot_x', 'selam');
    expect(calls[1].url).toBe('https://attendee.example.test/api/v1/bots/bot_x/send_chat_message');
    await client.speak('bot_x', 'hello');
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ text: 'hello', text_to_speech_settings: { google: { voice_language_code: 'en-US' } } });
    await expect(client.leave('bot_x')).rejects.toEqual(new MeetError(400, 'Bot is not in the meeting'));
  });

  it('sends each service the code it expects for the other meeting languages', async () => {
    const recallSpeech = stub({ body: { id: 'rb-2' } });
    await meetClient({ ...recall, language: 'de', transcription: 'speech', replies: 'chat', voiceName: '' }, 'recall-key').createBot({ ...request, voice: false });
    expect(JSON.parse(String(recallSpeech[0].init.body)).recording_config.transcript.provider).toEqual({ recallai_streaming: { mode: 'prioritize_accuracy', language_code: 'de' } });
    const captions = stub({ body: { id: 'bot_c', state: 'joining' } });
    await meetClient({ ...attendee, language: 'pt', transcription: 'captions' }, 'att-key').createBot({ ...request, voice: false, joinAt: null });
    expect(JSON.parse(String(captions[0].init.body)).transcription_settings).toEqual({ meeting_closed_captions: { google_meet_language: 'pt-BR', merge_consecutive_captions: true } });
    const arabic = stub({ body: { id: 'bot_a', state: 'joining' } }, { body: {} });
    const client = meetClient({ ...attendee, language: 'ar' }, 'att-key');
    await client.createBot({ ...request, voice: false, joinAt: null });
    expect(JSON.parse(String(arabic[0].init.body)).transcription_settings).toEqual({ deepgram: { language: 'ar' } });
    await client.speak('bot_a', 'مرحبا');
    expect(JSON.parse(String(arabic[1].init.body)).text_to_speech_settings).toEqual({ google: { voice_language_code: 'ar-XA' } });
  });

  it('turns network failures into a readable error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(meetClient(attendee, 'att-key').ping()).rejects.toMatchObject({ status: 0 });
    const broken = meetSettingsSchema.parse({ backend: 'attendee', baseUrl: 'nope' });
    await expect(meetClient(broken, 'k').ping()).rejects.toMatchObject({ message: 'The Attendee address is not valid.' });
  });
});
