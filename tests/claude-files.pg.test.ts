import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { EngineFile } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import type * as SessionModule from '@/services/auth/session';
import type * as EnginesModule from '@/services/claude/engines';
import type { ChatChunk, HistoryTurn } from '@/services/claude/engines';
import type { prisma as Client } from '@/services/db/client';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  chats: [] as { question: string; files: EngineFile[]; history: HistoryTurn[] }[],
  analyses: [] as { instruction: string; files: EngineFile[] }[],
  answer: 'Done.',
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));
vi.mock('@/services/panel/locale', () => ({ getLocale: vi.fn(async () => 'en'), getTheme: vi.fn(async () => 'dark') }));
vi.mock('@/services/claude/context', () => ({ buildContext: vi.fn(async () => 'LIVE CONTEXT') }));
vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' })),
  };
});
vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: vi.fn(async function* (input: { question: string; files?: readonly EngineFile[]; history: HistoryTurn[] }): AsyncGenerator<ChatChunk> {
    fake.chats.push({ question: input.question, files: [...(input.files ?? [])], history: input.history });
    yield { kind: 'delta', text: fake.answer };
    yield { kind: 'done', text: fake.answer, meta: { engine: 'api', model: 'claude-test' } };
  }),
  apiAnalysis: vi.fn(async (input: { instruction: string; files?: readonly EngineFile[] }) => {
    fake.analyses.push({ instruction: input.instruction, files: [...(input.files ?? [])] });
    return { result: { summary: 'ok', risk: 'low', causes: [], actions: [], watch: [] }, text: '', model: 'claude-test' };
  }),
}));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAUCAYAAAC07w7bAAAAE0lEQVR42mNk+M9QzzCKRjEMTwAAVLcCAd3zxZQAAAAASUVORK5CYII=', 'base64');

describe.skipIf(!url)('files for and from Claude on PostgreSQL', () => {
  let prisma: typeof Client;
  let projectId = '';
  let developer: NonNullable<typeof fake.user>;
  let colleague: NonNullable<typeof fake.user>;
  let viewer: NonNullable<typeof fake.user>;
  let outsider: NonNullable<typeof fake.user>;
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  async function person(name: string, role: Role, allProjects = true) {
    const row = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name, passwordHash: 'x', allProjects, role } });
    users.push(row.id);
    return { id: row.id, email: row.email, name, role, locale: null };
  }

  async function upload(name: string, data: Buffer | string, place = 'chat', project: string | null = projectId) {
    const { POST } = await import('@/app/api/claude/files/route');
    const query = new URLSearchParams({ place, ...(project ? { project } : {}) });
    const body = new Uint8Array(typeof data === 'string' ? Buffer.from(data) : data);
    const response = await POST(new Request(`http://localhost/api/claude/files?${query}`, { method: 'POST', headers: { 'x-file-name': encodeURIComponent(name) }, body }));
    return { status: response.status, body: (await response.json()) as { file?: FileView; error?: string; params?: Record<string, unknown> } };
  }

  async function open(id: string, download = false) {
    const { GET } = await import('@/app/api/claude/files/[id]/route');
    return GET(new Request(`http://localhost/api/claude/files/${id}${download ? '?download=1' : ''}`), { params: Promise.resolve({ id }) });
  }

  async function ask(chatId: string, message: string, files: string[] = []): Promise<ChatChunk[]> {
    const { replyStream } = await import('@/services/claude/chat');
    const chunks: ChatChunk[] = [];
    for await (const chunk of replyStream(chatId, message, fake.user!.id, files)) chunks.push(chunk);
    return chunks;
  }

  async function settled(id: string): Promise<string> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const row = await prisma.analysis.findUnique({ where: { id }, select: { status: true } });
      if (row && row.status !== 'RUNNING') return row.status;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('still running');
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    const project = await prisma.project.create({ data: { slug: `files-${suffix}`, name: `Files ${suffix}`, restricted: false } });
    projectId = project.id;
    developer = await person('developer', 'DEVELOPER');
    colleague = await person('colleague', 'DEVELOPER');
    viewer = await person('viewer', 'VIEWER');
    outsider = await person('outsider', 'DEVELOPER', false);
  });

  beforeEach(() => {
    fake.user = developer;
    fake.chats = [];
    fake.analyses = [];
    fake.answer = 'Done.';
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.claudeFile.deleteMany({ where: { ownerId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('takes an upload only from people who may send files there', async () => {
    const saved = await upload('graf ş.png', PNG);
    expect(saved).toMatchObject({ status: 200, body: { file: { name: 'graf ş.png', kind: 'image', width: 10, height: 20, origin: 'person' } } });
    expect(await upload('a.bin', Buffer.from([0, 1, 2, 0, 0]))).toMatchObject({ status: 422, body: { error: 'files.error.type', params: { name: 'a.bin' } } });
    expect(await upload('a.txt', 'hi', 'elsewhere')).toMatchObject({ status: 400, body: { error: 'files.error.place' } });
    expect(await upload('a.txt', 'hi', 'bots')).toMatchObject({ status: 403 });
    expect(await upload('a.txt', 'hi', 'chat', null)).toMatchObject({ status: 403 });
    fake.user = viewer;
    expect(await upload('a.txt', 'hi')).toMatchObject({ status: 403, body: { error: 'files.error.forbidden' } });
    fake.user = outsider;
    expect(await upload('a.txt', 'hi')).toMatchObject({ status: 403 });
    fake.user = null;
    expect(await upload('a.txt', 'hi')).toMatchObject({ status: 403 });
  });

  it('keeps a file private until it is sent, and serves it harmlessly', async () => {
    const { body } = await upload('page.html', '<script>alert(1)</script>');
    const id = body.file!.id;
    const shown = await open(id);
    expect(shown.status).toBe(200);
    expect(shown.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(shown.headers.get('content-security-policy')).toContain('sandbox');
    expect(shown.headers.get('x-content-type-options')).toBe('nosniff');
    const saved = await open(id, true);
    expect(saved.headers.get('content-type')).toBe('application/octet-stream');
    expect(saved.headers.get('content-disposition')).toContain('attachment');
    fake.user = colleague;
    expect((await open(id)).status).toBe(404);
    const { DELETE } = await import('@/app/api/claude/files/[id]/route');
    expect(await (await DELETE(new Request('http://localhost'), { params: Promise.resolve({ id }) })).json()).toEqual({ ok: false });
    fake.user = developer;
    expect(await (await DELETE(new Request('http://localhost'), { params: Promise.resolve({ id }) })).json()).toEqual({ ok: true });
    expect((await open(id)).status).toBe(404);
  });

  it('hides keys before a text file is stored', async () => {
    const { body } = await upload('config.env', 'API_TOKEN=abcdef123456\nPORT=8080\n');
    expect(body.file!.masked).toBe(1);
    const text = await (await open(body.file!.id)).text();
    expect(text).not.toContain('abcdef123456');
    expect(text).toContain('PORT=8080');
  });

  it('sends files with a question, repeats them later and keeps what Claude writes', async () => {
    const picture = (await upload('graph.png', PNG)).body.file!;
    const notes = (await upload('notes.md', '# Notes\nbacklog grew')).body.file!;
    const chat = await prisma.chatSession.create({ data: { projectId, title: '…', engine: 'api', createdById: developer.id } });
    fake.answer = 'Here it is.\n\n~~~~wizmoni-file name="plan.md"\n# Plan\n1. Scale\n~~~~';
    const chunks = await ask(chat.id, '', [picture.id, notes.id]);
    expect(chunks.map((chunk) => chunk.kind)).toEqual(['delta', 'file', 'done']);
    expect(fake.chats[0].question).toContain('Read the attached files');
    expect(fake.chats[0].files.map((file) => [file.name, file.kind, file.data.length > 0, file.text])).toEqual([['graph.png', 'image', true, null], ['notes.md', 'text', false, '# Notes\nbacklog grew']]);

    const { filesOfMessages } = await import('@/services/files/store');
    const messages = await prisma.chatMessage.findMany({ where: { sessionId: chat.id }, orderBy: { createdAt: 'asc' } });
    expect(messages.map((message) => [message.role, message.content])).toEqual([['user', ''], ['assistant', 'Here it is.']]);
    const files = await filesOfMessages(messages.map((message) => message.id));
    expect(files.get(messages[0].id)?.map((file) => file.name).sort()).toEqual(['graph.png', 'notes.md']);
    const plan = files.get(messages[1].id)![0];
    expect(plan).toMatchObject({ name: 'plan.md', origin: 'claude', mediaType: 'text/markdown' });
    expect((await prisma.chatSession.findUniqueOrThrow({ where: { id: chat.id } })).title).toBe('graph.png, notes.md');

    fake.user = viewer;
    expect(await (await open(plan.id)).text()).toBe('# Plan\n1. Scale');
    expect((await open(picture.id)).status).toBe(200);
    fake.user = outsider;
    expect((await open(picture.id)).status).toBe(404);
    fake.user = developer;

    fake.answer = 'Again.';
    expect(await ask(chat.id, 'again', [picture.id])).toEqual([{ kind: 'error', message: 'files.error.gone', params: {} }]);
    await ask(chat.id, 'And now?');
    const { history, question } = fake.chats[1];
    expect(history[0]).toMatchObject({ role: 'user', files: [{ name: 'graph.png' }, { name: 'notes.md' }] });
    expect(question).toContain('<files_you_handed_over>');
    expect(question).toContain('1. Scale');
  });

  it('refuses a file of somebody else and one sent from another place', async () => {
    const mine = (await upload('a.md', 'mine', 'dashboard')).body.file!;
    const chat = await prisma.chatSession.create({ data: { projectId, title: 'x', engine: 'api', createdById: developer.id } });
    expect(await ask(chat.id, 'look', [mine.id])).toMatchObject([{ kind: 'error', message: 'files.error.gone' }]);
    fake.user = colleague;
    const other = (await upload('b.md', 'theirs')).body.file!;
    fake.user = developer;
    expect(await ask(chat.id, 'look', [other.id])).toMatchObject([{ kind: 'error', message: 'files.error.gone' }]);
    expect(await prisma.chatMessage.count({ where: { sessionId: chat.id } })).toBe(0);
  });

  it('gives a follow-up its files, the next one the earlier files, and a retry its own', async () => {
    const { followUpAction, retryAnalysisAction } = await import('@/features/insights/claude-actions');
    const { analysisDetail } = await import('@/services/claude/detail');
    const root = await prisma.analysis.create({ data: { projectId, engine: 'api', kind: 'project', trigger: 'manual', status: 'SUCCEEDED', finishedAt: new Date(), summary: 'fine', input: {}, createdById: developer.id } });
    const first = (await upload('graph.png', PNG, 'analysis')).body.file!;
    const started = await followUpAction(root.id, '', {}, [first.id]);
    if (!('id' in started)) throw new Error(JSON.stringify(started));
    expect(await settled(started.id)).toBe('SUCCEEDED');
    expect(fake.analyses[0].files.map((file) => file.name)).toEqual(['graph.png']);
    expect(fake.analyses[0].instruction).toContain('Read the attached files');
    expect((await analysisDetail(started.id))?.files).toMatchObject([{ name: 'graph.png', kind: 'image' }]);
    expect(await followUpAction(root.id, 'again', {}, [first.id])).toEqual({ error: 'One of the files is no longer there. Remove it and add it again.' });

    const second = (await upload('notes.md', 'more', 'analysis')).body.file!;
    const next = await followUpAction(started.id, 'And with these notes?', {}, [second.id]);
    if (!('id' in next)) throw new Error(JSON.stringify(next));
    await settled(next.id);
    expect(fake.analyses[1].files.map((file) => file.name)).toEqual(['notes.md', 'graph.png']);

    const retried = await retryAnalysisAction(started.id);
    if (!('id' in retried)) throw new Error(JSON.stringify(retried));
    await settled(retried.id);
    expect(fake.analyses[2].files[0].name).toBe('graph.png');
    expect(await prisma.claudeFile.count({ where: { analysisId: { in: [started.id, retried.id] } } })).toBe(2);
    expect(await followUpAction(root.id, ' ', {}, [])).toEqual({ error: 'claudeAsk.error.empty' });
  });

  it('forgets files nobody sent after a day', async () => {
    const { sweepFiles, WAITING_MS } = await import('@/services/files/store');
    const waiting = (await upload('old.md', 'old')).body.file!;
    const before = await prisma.claudeFile.count({ where: { projectId, NOT: [{ messageId: null, analysisId: null }] } });
    await prisma.claudeFile.update({ where: { id: waiting.id }, data: { createdAt: new Date(Date.now() - WAITING_MS - 60_000) } });
    expect(await sweepFiles()).toBeGreaterThanOrEqual(1);
    expect(await prisma.claudeFile.findUnique({ where: { id: waiting.id } })).toBeNull();
    expect(await prisma.claudeFile.count({ where: { projectId, NOT: [{ messageId: null, analysisId: null }] } })).toBe(before);
  });
});
