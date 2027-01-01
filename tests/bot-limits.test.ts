import { describe, expect, it } from 'vitest';
import type { Caller } from '@/api/auth';
import { JSON_LIMIT, bodyLimits } from '@/api/body';
import { BOT_LIMIT_RANGE, BOT_TEXT_MAX, DEFAULT_BOT_LIMITS, botRoom, sharedLimits, sharedSizes } from '@/core/bots/limits';
import { botConfigSchema, botTextSize } from '@/core/bots/model';
import { CLAUDE_TEXT_MAX } from '@/core/claude/limits';
import { fittingTurns } from '@/core/claude/turns';
import type { EngineFile } from '@/core/files/claude';
import { WEB_MESSAGE_DEFAULT, webSettingsSchema } from '@/core/webchat/model';

const picture = (name: string, change: Partial<EngineFile> = {}): EngineFile => ({ name, kind: 'image', mediaType: 'image/png', size: 1_000_000, data: Buffer.alloc(0), text: null, ...change }) as EngineFile;

describe('the limits of a bot', () => {
  it('are there for bots saved before there were any, and stay within what Claude takes', () => {
    expect(botConfigSchema.parse({}).limits).toEqual({ files: 10, fileMb: 20, turns: 20 });
    expect(botConfigSchema.parse({ limits: { files: 50 } }).limits).toEqual({ files: 50, fileMb: 20, turns: 20 });
    expect(botConfigSchema.safeParse({ limits: { files: BOT_LIMIT_RANGE.files.max + 1 } }).success).toBe(false);
    expect(botConfigSchema.safeParse({ limits: { fileMb: BOT_LIMIT_RANGE.fileMb.max + 1 } }).success).toBe(false);
    expect(botConfigSchema.safeParse({ limits: { turns: -1 } }).success).toBe(false);
    expect(BOT_LIMIT_RANGE).toMatchObject({ files: { max: 600 }, fileMb: { max: 90 } });
  });

  it('never read a larger picture than Claude takes, and never more together than one request holds', () => {
    expect(sharedLimits(DEFAULT_BOT_LIMITS)).toEqual({ files: 10, image: 7_500_000, file: 20_000_000, total: 90_000_000, again: 4 });
    expect(sharedLimits({ files: 2, fileMb: 5, turns: 20 })).toMatchObject({ image: 5_000_000, file: 5_000_000, total: 10_000_000 });
    expect(sharedSizes(DEFAULT_BOT_LIMITS)).toEqual({ image: 7.5, file: 20 });
  });

  it('leave room beside the texts that go with every message', () => {
    expect(BOT_TEXT_MAX).toBe(2_000_000);
    expect(botRoom('claude-opus-5-6')).toBe(2_000_000);
    expect(botRoom('claude-haiku-4-5')).toBe(480_000);
    expect(botTextSize({ persona: 'abc', avoid: 'de' }, [{ title: 'T', content: 'four', enabled: true }, { title: 'Off', content: 'x'.repeat(100), enabled: false }])).toBe(10);
  });

  it('hold a message of the web chat to what its owner allows', () => {
    expect(webSettingsSchema.parse({}).messageMax).toBe(WEB_MESSAGE_DEFAULT);
    expect(webSettingsSchema.safeParse({ messageMax: CLAUDE_TEXT_MAX }).success).toBe(true);
    expect(webSettingsSchema.safeParse({ messageMax: CLAUDE_TEXT_MAX + 1 }).error?.issues[0].message).toBe('web.error.messageMax');
    const chat = { kind: 'session', chat: { settings: { messageMax: 1_000 }, bot: { config: { limits: { files: 2, fileMb: 5, turns: 20 } } } } } as unknown as Caller;
    const server = { kind: 'secret' } as unknown as Caller;
    expect(bodyLimits({ files: true, long: true }, chat)).toEqual({ json: JSON_LIMIT + 4_000, files: JSON_LIMIT + 4_000 + 10_000_000 });
    expect(bodyLimits({ long: true }, server)).toEqual({ json: JSON_LIMIT + CLAUDE_TEXT_MAX * 4, files: null });
    expect(bodyLimits({}, server)).toEqual({ json: JSON_LIMIT, files: null });
  });
});

describe('the earlier turns of a conversation', () => {
  const turn = (role: 'user' | 'assistant', content: string, files?: EngineFile[]) => ({ role, content, files });

  it('all go along while they fit', () => {
    const turns = [turn('user', 'a'), turn('assistant', 'b'), turn('user', 'c'), turn('assistant', 'd')];
    expect(fittingTurns(turns, { model: 'claude-opus-5-6', asked: 10, files: [] })).toEqual(turns);
    expect(fittingTurns([], { model: '', asked: 10, files: [] })).toEqual([]);
  });

  it('lose the oldest ones first and start with the person', () => {
    const long = 'x'.repeat(700_000);
    const turns = [turn('user', long), turn('assistant', long), turn('user', long), turn('assistant', 'short'), turn('user', 'last')];
    const kept = fittingTurns(turns, { model: 'claude-opus-5-6', asked: 10_000, files: [] });
    expect(kept.map((item) => item.content.length)).toEqual([700_000, 5, 4]);
    expect(kept[0].role).toBe('user');
    expect(fittingTurns(turns, { model: 'claude-opus-5-6', asked: 2_400_000, files: [] })).toEqual([]);
    expect(fittingTurns(turns, { model: 'claude-haiku-4-5', asked: 100, files: [] }).map((item) => item.content)).toEqual(['last']);
  });

  it('leave out files that would not fit, the oldest first', () => {
    const books = Array.from({ length: 3 }, (_, index) => picture(`${index}.pdf`, { kind: 'pdf', mediaType: 'application/pdf', pages: 80 }));
    const turns = [turn('user', 'one', [books[0]]), turn('assistant', 'ok'), turn('user', 'two', [books[1], picture('p.png')]), turn('assistant', 'ok')];
    const kept = fittingTurns(turns, { model: 'claude-opus-5-6', asked: 100, files: [books[2]] });
    expect(kept.map((item) => item.files?.map((file) => file.name) ?? [])).toEqual([['0.pdf'], [], ['1.pdf', 'p.png'], []]);
    const small = fittingTurns(turns, { model: 'claude-haiku-4-5', asked: 100, files: [] });
    expect(small.map((item) => item.files?.map((file) => file.name) ?? [])).toEqual([[], [], ['p.png'], []]);
    const full = fittingTurns(turns, { model: 'claude-opus-5-6', asked: 100, files: Array.from({ length: 9 }, (_, index) => picture(`big-${index}.pdf`, { kind: 'pdf', mediaType: 'application/pdf', pages: 1, size: 10_000_000 })) });
    expect(full.every((item) => !item.files)).toBe(true);
    expect(full.map((item) => item.content)).toEqual(['one', 'ok', 'two', 'ok']);
  });
});
