import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wantsDocument } from '@/core/claude/sandbox';
import type { EngineFile } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import type { ChatChunk, ChatTools } from '@/services/claude/engines';
import { apiChat } from '@/services/claude/engines';
import type { FakeAnthropic } from './helpers/fake-anthropic';
import { fakeAnthropic } from './helpers/fake-anthropic';

let api: FakeAnthropic;
const kept: { name: string; data: Buffer }[] = [];

beforeEach(async () => {
  api = await fakeAnthropic();
  vi.stubEnv('ANTHROPIC_BASE_URL', api.url);
  kept.length = 0;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await api.close();
});

const keep = async (file: { name: string; data: Buffer }) => {
  kept.push(file);
  return { file: { id: `kept-${kept.length}`, name: file.name } as FileView };
};

const run = (id: string, command: string) => ({ type: 'server_tool_use', id, name: 'bash_code_execution', input: { command } });
const result = (id: string, files: string[] = []) => ({
  type: 'bash_code_execution_tool_result',
  tool_use_id: id,
  content: { type: 'bash_code_execution_result', stdout: '', stderr: '', return_code: 0, content: files.map((file) => ({ type: 'bash_code_execution_output', file_id: file })) },
});

async function ask(options: { container?: string | null; documents?: boolean; sandbox?: boolean; files?: EngineFile[]; tools?: ChatTools } = {}): Promise<ChatChunk[]> {
  const out: ChatChunk[] = [];
  const source = apiChat({
    apiKey: 'test',
    model: 'claude-opus-5-6',
    effort: 'low',
    fallbacks: false,
    history: [],
    context: 'state',
    question: 'draw the load',
    ...(options.files ? { files: options.files } : {}),
    ...(options.tools ? { tools: options.tools } : {}),
    ...(options.sandbox === false ? {} : { sandbox: { container: options.container ?? null, documents: options.documents ?? false, keep } }),
  });
  for await (const chunk of source) out.push(chunk);
  return out;
}

const kinds = (chunks: readonly ChatChunk[]) => chunks.map((chunk) => chunk.kind);
const last = (chunks: readonly ChatChunk[]) => chunks[chunks.length - 1];

describe("Claude's sandbox in a conversation", () => {
  it('asks without the tool when the sandbox is off', async () => {
    api.replies.push({ content: [{ type: 'text', text: 'Fine.' }] });
    const chunks = await ask({ sandbox: false });
    expect(last(chunks)).toMatchObject({ kind: 'done', text: 'Fine.' });
    expect(api.asked[0]).not.toHaveProperty('tools');
    expect(api.asked[0]).not.toHaveProperty('container');
    expect(JSON.stringify(api.asked[0].system)).not.toContain('OUTPUT_DIR');
  });

  it('runs code, brings the last version of each file over and deletes them at Anthropic', async () => {
    api.files.set('file_a', { name: 'load.png', data: Buffer.from('first') });
    api.files.set('file_b', { name: 'load.png', data: Buffer.from('second') });
    api.files.set('file_c', { name: 'load.csv', data: Buffer.from('a,b') });
    api.replies.push({
      container: 'container_1',
      content: [{ type: 'text', text: 'Drawing.' }, run('s1', 'python a.py'), result('s1', ['file_a']), run('s2', 'python b.py'), result('s2', ['file_b', 'file_c']), { type: 'text', text: 'Here it is.' }],
    });
    const chunks = await ask();
    expect(kinds(chunks).filter((kind) => kind === 'status')).toHaveLength(2);
    expect(chunks.find((chunk) => chunk.kind === 'session')).toEqual({ kind: 'session', id: 'container_1' });
    expect(chunks.filter((chunk) => chunk.kind === 'file')).toHaveLength(2);
    expect(kept.map((file) => [file.name, file.data.toString()])).toEqual([
      ['load.png', 'second'],
      ['load.csv', 'a,b'],
    ]);
    expect(last(chunks)).toMatchObject({ kind: 'done', text: 'Drawing.\n\nHere it is.', meta: { codeRuns: 2 } });
    expect([...api.deleted].sort()).toEqual(['file_a', 'file_b', 'file_c']);
    expect((api.asked[0].tools as { type: string }[])[0].type).toBe('code_execution_20250825');
    expect(api.asked[0]).not.toHaveProperty('container');
  });

  it('goes on in the same container after a pause, with the document skills when they are wanted', async () => {
    api.replies.push({ stop: 'pause_turn', container: 'container_2', content: [run('s1', 'sleep 1'), result('s1')] }, { container: 'container_2', content: [{ type: 'text', text: 'Done.' }] });
    const chunks = await ask({ documents: true });
    expect(last(chunks)).toMatchObject({ kind: 'done', text: 'Done.' });
    expect(api.asked).toHaveLength(2);
    expect(api.asked[0].container).toEqual({ skills: ['pdf', 'docx', 'xlsx', 'pptx'].map((id) => ({ type: 'anthropic', skill_id: id, version: 'latest' })) });
    expect(api.asked[1].container).toMatchObject({ id: 'container_2' });
    expect(api.asked[1].messages as unknown[]).toHaveLength(2);
    expect(chunks.filter((chunk) => chunk.kind === 'session')).toHaveLength(1);
  });

  it("answers only wizmoni's own tools when both kinds are called", async () => {
    api.replies.push(
      { stop: 'tool_use', container: 'container_3', content: [run('s1', 'ls'), { type: 'tool_use', id: 't1', name: 'read', input: { of: 'x' } }] },
      { container: 'container_3', content: [result('s1'), { type: 'text', text: 'Read.' }] },
    );
    const tools: ChatTools = { definitions: [{ name: 'read', input_schema: { type: 'object' } }], status: () => 'reading', run: async () => ({ content: 'value' }) };
    const chunks = await ask({ tools });
    expect(last(chunks)).toMatchObject({ kind: 'done', text: 'Read.' });
    const answered = (api.asked[1].messages as { content: { type: string; tool_use_id?: string }[] }[])[2].content;
    expect(answered.map((block) => [block.type, block.tool_use_id])).toEqual([['tool_result', 't1']]);
  });

  it('asks again without a container that has expired', async () => {
    api.replies.push({ error: 'container: container_old has expired and cannot be used' }, { container: 'container_new', content: [{ type: 'text', text: 'New.' }] });
    const chunks = await ask({ container: 'container_old' });
    expect(api.asked[0].container).toEqual({ id: 'container_old' });
    expect(api.asked[1]).not.toHaveProperty('container');
    expect(api.asked[1].tools).toBeDefined();
    expect(chunks).toContainEqual({ kind: 'session', id: 'container_new' });
    expect(last(chunks)).toMatchObject({ kind: 'done', text: 'New.' });
  });

  it('answers without the sandbox where the API does not offer it, and says other refusals as they are', async () => {
    api.replies.push({ error: "tools.0: Input tag 'code_execution_20250825' is not supported" }, { content: [{ type: 'text', text: 'Plain.' }] });
    expect(last(await ask({ files: [{ name: 'load.csv', kind: 'text', mediaType: 'text/csv', size: 3, width: null, height: null, data: '', text: 'a,b' }] }))).toMatchObject({ kind: 'done', text: 'Plain.' });
    expect(api.asked[1]).not.toHaveProperty('tools');
    expect(JSON.stringify(api.asked[0].messages)).toContain('container_upload');
    expect(JSON.stringify(api.asked[1].messages)).not.toContain('container_upload');
    api.replies.push({ error: 'messages: roles must alternate' });
    expect(last(await ask())).toMatchObject({ kind: 'error' });
  });

  it('puts attached files into the sandbox for an hour and removes them after the answer', async () => {
    api.replies.push({ container: 'container_4', content: [{ type: 'text', text: 'Read.' }] });
    await ask({ files: [{ name: 'load.csv', kind: 'text', mediaType: 'text/csv', size: 7, width: null, height: null, data: '', text: 'a,b\n1,2' }] });
    expect(api.uploads).toHaveLength(1);
    expect(api.uploads[0].name).toBe('load.csv');
    expect(api.uploads[0].body).toContain('a,b\n1,2');
    expect(api.uploads[0].body).toMatch(/expires_in_seconds"\r\n\r\n3600/);
    const content = (api.asked[0].messages as { content: { type: string }[] }[])[0].content;
    expect(content.map((block) => block.type)).toEqual(['container_upload', 'text']);
    await vi.waitFor(() => expect(api.deleted).toEqual(['file_in_1']));
  });

  it('keeps the answer when a file cannot be fetched and says which one is missing', async () => {
    api.replies.push({ container: 'container_5', content: [run('s1', 'x'), result('s1', ['file_gone']), { type: 'text', text: 'Ready.' }] });
    expect(last(await ask())).toMatchObject({ kind: 'done', text: 'Ready.', meta: { fileErrors: [expect.any(String)] } });
  });

  it('knows when an office document is wanted, in both languages', () => {
    expect(wantsDocument(['Bunu PDF olarak hazırla'])).toBe(true);
    expect(wantsDocument(['bir sunum hazırlar mısın'])).toBe(true);
    expect(wantsDocument(['make a slide deck'])).toBe(true);
    expect(wantsDocument(['kapasite.xlsx dosyasını güncelle'])).toBe(true);
    expect(wantsDocument(['CPU neden yüksek?', 'why is the queue growing'])).toBe(false);
  });
});
