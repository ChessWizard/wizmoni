import type { PrismaClient } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FileView } from '@/core/files/model';
import type { chatHistory as ChatHistory } from '@/services/claude/chat-history';
import { connect } from './helpers/api';

const LARGE = 'claude-opus-5-6';
const SMALL = 'claude-haiku-4-5';
let prisma: PrismaClient;
let chatHistory: typeof ChatHistory;

beforeAll(async () => {
  prisma = await connect();
  ({ chatHistory } = await import('@/services/claude/chat-history'));
});

function talk(turns: number, size = 20) {
  return Array.from({ length: turns * 2 }, (_, index) => ({ id: `m${index}`, role: index % 2 ? 'assistant' : 'user', content: `${index % 2 ? 'answer' : 'question'} ${index} `.padEnd(size, 'x') }));
}

async function file(id: string, over: Partial<FileView> = {}): Promise<FileView> {
  const view: FileView = { id, name: `${id}.md`, kind: 'text', mediaType: 'text/markdown', size: 5, width: null, height: null, pages: null, origin: 'person', masked: 0, ...over };
  await prisma.claudeFile.create({ data: { ...view, place: 'chat', sha256: '', data: new Uint8Array(Buffer.from('hello')) } });
  return view;
}

const none = async () => new Map<string, FileView[]>();

describe('what Claude sees of an earlier conversation', () => {
  it('is the whole conversation while it fits', async () => {
    const history = await chatHistory(talk(80), [], { model: LARGE, asked: 100, filesOf: none });
    expect(history.left).toBe(0);
    expect(history.turns).toHaveLength(160);
    expect(history.turns[0]).toEqual({ role: 'user', content: 'question 0 xxxxxxxxx' });
    expect(history.lead).toBe('');
  });

  it('leaves out the oldest messages, starts with a question and says so', async () => {
    const messages = talk(10, 100_000);
    const history = await chatHistory(messages, [], { model: SMALL, asked: 0, filesOf: none });
    expect(history.left).toBeGreaterThan(0);
    expect(history.turns[0].role).toBe('user');
    expect(history.turns).toHaveLength(20 - history.left);
    expect(history.turns[0].content.startsWith(`(The first ${history.left} messages of this conversation are not repeated here.)\n\nquestion ${history.left}`)).toBe(true);
    expect(history.turns.reduce((sum, turn) => sum + turn.content.length, 0)).toBeLessThan(120_000 * 2.5 + 200);
    expect((await chatHistory(messages.slice(0, 14), [], { model: LARGE, asked: 0, filesOf: none })).left).toBe(0);
  });

  it('keeps its beginning for a while when it grows, so that Anthropic can reuse what it has read', async () => {
    const starts = new Set<number>();
    for (let turns = 30; turns < 42; turns += 1) starts.add((await chatHistory(talk(turns, 10_000), [], { model: SMALL, asked: 0, filesOf: none })).left);
    expect(starts.size).toBeLessThanOrEqual(5);
  });

  it('says that messages are missing even when no question is left to say it in', async () => {
    const history = await chatHistory(talk(1, 900_000), [], { model: SMALL, asked: 500_000, filesOf: none });
    expect(history).toEqual({ turns: [], lead: '(The first 2 messages of this conversation are not repeated here.)', left: 2 });
  });

  it('sends files again while there is room and names the ones it leaves out', async () => {
    const note = await file('note');
    const book = await file('book', { kind: 'pdf', name: 'book.pdf', mediaType: 'application/pdf', size: 40_000_000, pages: 500 });
    const plan = await file('plan', { origin: 'claude' });
    const byMessage = new Map([
      ['m0', [note, book]],
      ['m1', [plan]],
    ]);
    const history = await chatHistory(talk(2), [], { model: LARGE, asked: 0, filesOf: async () => byMessage });
    expect(history.turns[0].files?.map((item) => item.name)).toEqual(['note.md']);
    expect(history.turns[0].content).toContain('(Attached here earlier and no longer sent: book.pdf)');
    expect(history.turns[2].content).toContain('<files_you_handed_over>\n<attached_file name="plan.md">\nhello\n</attached_file>');
  });
});
