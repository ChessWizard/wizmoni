import type { PrismaClient, Project } from '@prisma/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import type { ExportSource } from '@/core/files/exports';
import { connect, makeBot } from './helpers/api';
import { pdfWords } from './helpers/documents';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null; claims: object } }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('@/services/panel/locale', async (original) => ({ ...(await original<object>()), getLocale: vi.fn(async () => 'en') }));

const AT = Date.UTC(2026, 11, 30, 9, 5);

describe("Claude's texts as documents", () => {
  let prisma: PrismaClient;
  let project: Project;
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    project = await prisma.project.create({ data: { name: 'Acme Shop', slug: 'acme-export' } });
  });

  async function as(role: Role, member = false) {
    const email = `${role.toLowerCase()}-export-${(count += 1)}@acme.test`;
    const user = await prisma.user.create({ data: { email, name: 'Robin', role, passwordHash: 'none' } });
    if (member) await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role } });
    fake.user = { id: user.id, email, name: user.name, role, locale: null, claims: {} };
    return user;
  }

  async function get(of: ExportSource | string, id: string, format = 'md', extra = ''): Promise<Response> {
    const { GET } = await import('@/app/api/claude/export/route');
    return GET(new Request(`https://console.acme.test/api/claude/export?of=${of}&id=${encodeURIComponent(id)}&as=${format}${extra}`));
  }

  const text = async (response: Response) => {
    expect(response.status).toBe(200);
    return response.text();
  };

  async function conversation() {
    const session = await prisma.chatSession.create({ data: { projectId: project.id, title: 'Why is checkout slow?', engine: 'api' } });
    const message = (role: string, content: string, minute: number, meta?: object) => prisma.chatMessage.create({ data: { sessionId: session.id, role, content, createdAt: new Date(AT + minute * 60_000), ...(meta ? { meta } : {}) } });
    const question = await message('user', 'Why is checkout slow?\n\nIt started after the last release.', 0);
    const answer = await message('assistant', '## Cause\n\nThe [pool](/p/acme-export/logs?q=pool) is too small.\n\n| Pool | Size |\n| --- | ---: |\n| api | 5 |', 1, { model: 'claude-opus-5-6' });
    await prisma.claudeFile.create({ data: { projectId: project.id, place: 'chat', origin: 'person', name: 'trace.log', kind: 'text', mediaType: 'text/plain', size: 3, sha256: 'x', data: Buffer.from('abc'), messageId: question.id } });
    await prisma.assistantAction.create({ data: { projectId: project.id, sessionId: session.id, messageId: answer.id, kind: 'resource.settings', payload: {}, refs: {}, preview: { target: 'api', changes: [{ field: 'Pool size', from: '5', to: '20' }], notes: [] }, status: 'PENDING' } });
    return { session, answer, question };
  }

  it('exports one answer and the whole conversation', async () => {
    await as('OWNER');
    const { session, answer } = await conversation();
    const single = await text(await get('answer', answer.id));
    expect(single).toContain('# Why is checkout slow?');
    expect(single).toContain('**Project:** Acme Shop');
    expect(single).toContain('**Model:** claude-opus-5-6');
    expect(single).toContain('(https://console.acme.test/p/acme-export/logs?q=pool)');
    expect(single).not.toContain('It started after');
    const whole = await text(await get('chat', session.id));
    expect(whole).toContain('## Why is checkout slow?');
    expect(whole).toContain('> It started after the last release.');
    expect(whole).toContain('Files: trace.log');
    expect(whole).toContain('#### Cause');
    expect(whole).toContain('Pool size: 5 → 20');
    expect(whole).toContain('**Questions:** 1');
  });

  it('names the file after the title and answers in every format', async () => {
    await as('OWNER');
    const { session } = await conversation();
    const pdf = await get('chat', session.id, 'pdf', '&tz=Europe%2FIstanbul');
    expect(pdf.headers.get('content-disposition')).toContain("filename*=UTF-8''Why%20is%20checkout%20slow.pdf");
    expect(pdf.headers.get('cache-control')).toBe('private, no-store');
    const words = pdfWords(Buffer.from(await pdf.arrayBuffer())).join(' ');
    expect(words).toContain('The pool is too small');
    expect(words).toContain('12:05');
    for (const format of ['docx', 'html']) expect((await get('chat', session.id, format)).status).toBe(200);
  });

  it('gives nothing to somebody who may not read it, and nothing for a wrong address', async () => {
    await as('OWNER');
    const { session, answer } = await conversation();
    await as('VIEWER');
    expect((await get('chat', session.id)).status).toBe(404);
    expect((await get('answer', answer.id)).status).toBe(404);
    await as('VIEWER', true);
    expect((await get('chat', session.id)).status).toBe(200);
    fake.user = null;
    expect((await get('chat', session.id)).status).toBe(404);
    await as('OWNER');
    for (const response of [await get('chat', 'nothing'), await get('nothing', session.id), await get('chat', session.id, 'exe'), await get('chat', ''), await get('chat', 'x'.repeat(80))]) expect(response.status).toBe(404);
  });

  it('exports an analysis with its actions and its follow-ups, in the language it was written in', async () => {
    await as('OWNER');
    const result = { summary: 'Havuz **dolu**.', risk: 'high', causes: ['Sınır düşük'], actions: [{ title: 'Havuzu büyüt', detail: '`max` 20 olsun.', urgency: 'now', kind: 'configuration', automatable: true }], watch: ['Bekleyen bağlantılar'] };
    const root = await prisma.analysis.create({ data: { projectId: project.id, engine: 'api', model: 'claude-opus-5-6', trigger: 'manual', kind: 'project', status: 'SUCCEEDED', summary: result.summary, actions: result, input: { language: 'tr', effort: 'high' }, createdAt: new Date(AT), finishedAt: new Date(AT) } });
    await prisma.analysis.create({ data: { projectId: project.id, engine: 'api', trigger: 'manual', kind: 'project', status: 'SUCCEEDED', text: '# Neden 20?\n\nTrafik iki katına çıktı.', input: { language: 'tr', followUp: { parentId: root.id, rootId: root.id, question: 'Neden 20?' } }, createdAt: new Date(AT + 1), finishedAt: new Date(AT + 1) } });
    const made = await text(await get('analysis', root.id));
    for (const part of ['**Risk:** Yüksek risk', 'Havuz **dolu**.', 'Sınır düşük', '1. Havuzu büyüt', '`max` 20 olsun.', '- Bekleyen bağlantılar', '## Neden 20?', 'Trafik iki katına çıktı.']) expect(made).toContain(part);
    expect(made).toContain('[Hemen]');
  });

  it('keeps a workflow Claude wrote as code', async () => {
    await as('OWNER');
    const row = await prisma.analysis.create({ data: { projectId: project.id, engine: 'api', trigger: 'manual', kind: 'workflow', status: 'SUCCEEDED', summary: 'Builds the image.', text: 'name: build\non: push\n# comment', actions: { content: 'name: build' }, input: { label: 'build.yml' }, createdAt: new Date(AT), finishedAt: new Date(AT) } });
    expect(await text(await get('analysis', row.id))).toContain('```yaml\nname: build\non: push\n# comment\n```');
  });

  it('gives no analysis that is still running', async () => {
    await as('OWNER');
    const row = await prisma.analysis.create({ data: { projectId: project.id, engine: 'api', trigger: 'manual', kind: 'project', status: 'RUNNING', input: {} } });
    expect((await get('analysis', row.id)).status).toBe(404);
  });

  it('gives advice about bots only to the person who asked for it', async () => {
    const owner = await as('OWNER');
    const mine = fake.user;
    const { bot } = await makeBot(prisma, { name: `Wizard ${(count += 1)}`, web: {} });
    const advice = await prisma.botAdvice.create({ data: { botId: bot.id, title: 'Friendlier tone', engine: 'api', createdById: owner.id } });
    await prisma.botAdviceMessage.create({ data: { adviceId: advice.id, role: 'user', content: 'Make it friendlier', createdAt: new Date(AT) } });
    const answer = await prisma.botAdviceMessage.create({ data: { adviceId: advice.id, role: 'assistant', content: 'I would change the **tone**.', createdAt: new Date(AT + 1) } });
    await prisma.botAdviceStep.create({ data: { adviceId: advice.id, messageId: answer.id, botId: bot.id, kind: 'task', payload: { input: { kind: 'task', title: 'Write a greeting', reason: 'It is empty' }, bot: { id: bot.id, name: bot.name }, changes: [] }, status: 'open' } });
    const whole = await text(await get('advice', advice.id));
    for (const part of ['## Make it friendlier', 'I would change the **tone**.', 'Write a greeting', 'Waiting for approval', bot.name]) expect(whole).toContain(part);
    expect(await text(await get('adviceAnswer', answer.id))).toContain('I would change the **tone**.');
    await as('OWNER');
    expect((await get('advice', advice.id)).status).toBe(404);
    fake.user = mine;
    expect((await get('advice', advice.id)).status).toBe(200);
  });

  it('exports the notes and the transcript of a meeting', async () => {
    await as('OWNER');
    const { bot } = await makeBot(prisma, { name: `Mia ${(count += 1)}`, meet: {} });
    const report = { summary: 'We chose the date.', topics: [{ title: 'Launch', notes: ['On Monday'] }], decisions: ['Go live'], actionItems: [], openQuestions: ['Who tells support?'], model: 'claude-opus-5-6' };
    const meeting = await prisma.botMeeting.create({ data: { botId: bot.id, meetingUrl: 'https://meet.google.com/abc-defg-hij', title: 'Launch / plan', status: 'ended', projectId: project.id, startedAt: new Date(AT), endedAt: new Date(AT + 65 * 60_000), report, reportStatus: 'ready', reportAt: new Date(AT + 66 * 60_000) } });
    await prisma.botActionItem.create({ data: { meetingId: meeting.id, text: 'Write the note', owner: 'Robin', due: 'Friday', position: 0 } });
    await prisma.botUtterance.createMany({ data: [{ meetingId: meeting.id, kind: 'speech', speaker: 'Robin', text: 'Shall we start?', at: new Date(AT) }, { meetingId: meeting.id, kind: 'bot', speaker: '', text: 'Yes, **now**.', at: new Date(AT + 5_000) }] });
    const notes = await text(await get('meeting', meeting.id));
    for (const part of ['# Launch / plan', 'We chose the date.', '### Launch', '- Go live', 'Write the note', 'Robin', 'Friday', 'Who tells support?', '1 h 5 min']) expect(notes).toContain(part);
    const talk = await text(await get('transcript', meeting.id));
    expect(talk).toContain('**Robin**');
    expect(talk).toContain('Shall we start?');
    expect(talk).toContain('Yes, now.');
    const file = await get('transcript', meeting.id, 'docx');
    expect(file.headers.get('content-disposition')).toContain('Launch%20plan.docx');
  });

  it('exports a postmortem with the facts of its incident', async () => {
    await as('OWNER');
    const incident = await prisma.incident.create({ data: { projectId: project.id, number: 7, title: 'Checkout is down', severity: 'CRIT', status: 'RESOLVED', postmortem: '## What happened\n\nThe pool was empty.', postmortemStatus: 'final', startedAt: new Date(AT), resolvedAt: new Date(AT + 30 * 60_000) } });
    const made = await text(await get('postmortem', incident.id));
    for (const part of ['# \\#7 Checkout is down', '**Duration:** 30 min', 'The pool was empty.']) expect(made.replace('# #7', '# \\#7')).toContain(part);
    const empty = await prisma.incident.create({ data: { projectId: project.id, number: 8, severity: 'WARN', status: 'OPEN' } });
    expect((await get('postmortem', empty.id)).status).toBe(404);
  });
});
