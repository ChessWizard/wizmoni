import { describe, expect, it } from 'vitest';
import { isCardNumber, isIban, isNationalId, maskMeta, maskPersonal } from '@/core/bots/mask';
import { DEFAULT_STORAGE, keepsLess, storagePlan, storageSchema } from '@/core/bots/storage';
import type { StoredMessage } from '@/core/bots/stores/model';
import { markText, mergedPage, missingColumns, readMark, storeFormSchema, storePlace, writesOf } from '@/core/bots/stores/model';
import * as clickhouse from '@/core/bots/stores/clickhouse';
import * as postgres from '@/core/bots/stores/postgres';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2027, 0, 15, 12);

describe('how long a bot keeps its conversations', () => {
  it('keeps everything here unless told otherwise', () => {
    expect(storagePlan(DEFAULT_STORAGE, false, NOW)).toEqual({ forgetQuiet: null, forgetOlder: null, moveOut: null });
  });

  it('moves older messages out only when another database holds them', () => {
    expect(storagePlan(DEFAULT_STORAGE, true, NOW).moveOut).toBe(NOW - 30 * DAY);
    expect(storagePlan({ ...DEFAULT_STORAGE, days: 20 }, true, NOW)).toEqual({ forgetQuiet: null, forgetOlder: NOW - 20 * DAY, moveOut: null });
    expect(storagePlan({ ...DEFAULT_STORAGE, days: 365 }, true, NOW)).toEqual({ forgetQuiet: null, forgetOlder: NOW - 365 * DAY, moveOut: NOW - 30 * DAY });
  });

  it('forgets a conversation once it has been quiet long enough', () => {
    expect(storagePlan({ ...DEFAULT_STORAGE, keep: 'needed', quietHours: 6, days: 90 }, true, NOW)).toEqual({ forgetQuiet: NOW - 6 * HOUR, forgetOlder: null, moveOut: null });
  });

  it('knows when a change deletes something', () => {
    const all = DEFAULT_STORAGE;
    expect(keepsLess(all, { ...all, days: 90 })).toBe(true);
    expect(keepsLess({ ...all, days: 90 }, { ...all, days: 365 })).toBe(false);
    expect(keepsLess({ ...all, days: 90 }, all)).toBe(false);
    expect(keepsLess(all, { ...all, keep: 'needed' })).toBe(true);
    expect(keepsLess({ ...all, keep: 'needed', quietHours: 24 }, { ...all, keep: 'needed', quietHours: 2 })).toBe(true);
    expect(keepsLess({ ...all, keep: 'needed' }, all)).toBe(false);
  });

  it('refuses numbers out of range', () => {
    expect(storageSchema.safeParse({ days: -1 }).success).toBe(false);
    expect(storageSchema.safeParse({ localDays: 1 }).success).toBe(false);
    expect(storageSchema.safeParse({ keep: 'needed', quietHours: 0 }).success).toBe(false);
  });
});

describe('what is hidden before a message is stored', () => {
  it('recognises real numbers only', () => {
    expect(isCardNumber('4242424242424242')).toBe(true);
    expect(isCardNumber('4242424242424241')).toBe(false);
    expect(isIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isIban('DE88 3704 0044 0532 0130 00')).toBe(false);
    expect(isNationalId('10000000146')).toBe(true);
    expect(isNationalId('10000000147')).toBe(false);
  });

  it('hides cards, accounts, identity numbers, passwords and keys', () => {
    const key = ['sk-ant', 'api03', 'a'.repeat(30)].join('-');
    const stored = maskPersonal(`Card 4242 4242 4242 4242, account DE89 3704 0044 0532 0130 00, id 10000000146, 078-05-1120, my password is hunter2!, şifrem: gizli42 and ${key}`);
    for (const word of ['4242 4242 4242 4242', '3704 0044', '10000000146', '078-05', 'hunter2', 'gizli42', key]) expect(stored).not.toContain(word);
    expect(stored).toContain('•••• 4242');
    expect(stored).toContain('my password is');
  });

  it('leaves ordinary words, order numbers and phone numbers alone', () => {
    const said = 'Order 1029384756 from +90 532 123 45 67 arrived on 2027-01-15. The password page does not open.';
    expect(maskPersonal(said)).toBe(said);
  });

  it('goes through what is kept beside a message, but not through ids', () => {
    const meta = { quote: { text: 'My card is 4242424242424242', role: 'user' }, from: '4242424242424242', out: { type: 'text', options: ['4242424242424242'] }, held: true };
    expect(maskMeta(meta)).toEqual({ quote: { text: 'My card is •••• •••• •••• 4242', role: 'user' }, from: '4242424242424242', out: { type: 'text', options: ['•••• •••• •••• 4242'] }, held: true });
  });
});

const message = (id: string, createdAt: number, text = 'Hello'): StoredMessage => ({ id, conversationId: 'c1', botId: 'b1', role: 'user', author: 'Wizard', text, externalId: null, meta: null, createdAt });

describe('pages that come from two databases', () => {
  const markOf = (row: StoredMessage) => ({ at: row.createdAt, id: row.id });

  it('puts them in one order and tells where the next page starts', () => {
    const here = [message('m5', 5), message('m4', 4)];
    const there = [message('m4', 4, 'an older copy'), message('m3', 3), message('m2', 2)];
    const page = mergedPage([here, there], markOf, 'desc', 3);
    expect(page.rows.map((row) => row.id)).toEqual(['m5', 'm4', 'm3']);
    expect(page.rows[1].text).toBe('Hello');
    expect(readMark(page.next)).toEqual({ at: 3, id: 'm3' });
    expect(mergedPage([here, there], markOf, 'asc', 10)).toMatchObject({ next: null });
  });

  it('orders messages of the same moment by id', () => {
    const page = mergedPage([[message('b', 1), message('a', 1)]], markOf, 'asc', 5);
    expect(page.rows.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('reads only marks it wrote', () => {
    expect(readMark(markText({ at: NOW, id: 'cmx_1-2' }))).toEqual({ at: NOW, id: 'cmx_1-2' });
    for (const text of ['', null, 'cmx123', 'zz.', `${'z'.repeat(12)}.a`, "1.a'b"]) expect(readMark(text)).toBeNull();
  });
});

describe('what goes to the other database', () => {
  const conversation = { id: 'c1', botId: 'b1', bot: 'Wizard', channel: 'web', externalKey: 'k', title: 'Hi', contactName: 'Wizard', contactKey: 'web:user:1', status: 'open', messageCount: 1, meta: { page: { title: "It's" } }, createdAt: NOW - DAY, lastMessageAt: NOW };

  it('splits a large write into parts', () => {
    const rows = Array.from({ length: 2500 }, (_, index) => message(`m${index}`, index));
    const parts = writesOf({ conversations: [conversation], messages: rows, at: NOW });
    expect(parts.map((part) => part.conversations.length + part.messages.length)).toEqual([1000, 1000, 501]);
    const long = writesOf({ conversations: [], messages: [message('a', 1, 'x'.repeat(5_000_000)), message('b', 2, 'x'.repeat(5_000_000))], at: NOW });
    expect(long.map((part) => part.messages.length)).toEqual([1, 1]);
    expect(writesOf({ conversations: [], messages: [], at: NOW })).toEqual([]);
  });

  it('writes to PostgreSQL with values apart from the statement and never replaces something newer', () => {
    const [talks, messages] = postgres.writes('support', { conversations: [conversation], messages: [message('m1', NOW)], at: NOW });
    expect(talks.text).toContain('"support"."wizmoni_conversations"');
    expect(talks.text).toContain('WHERE known."written_at" <= excluded."written_at"');
    expect(JSON.parse(String(talks.values[0]))[0]).toMatchObject({ id: 'c1', contact_key: 'web:user:1', meta: { page: { title: "It's" } } });
    expect(messages.text).toContain('ON CONFLICT ("id") DO UPDATE');
    expect(messages.values).toHaveLength(2);
  });

  it('writes to ClickHouse as rows of JSON', () => {
    const [talks, messages] = clickhouse.writes('default', { conversations: [conversation], messages: [message('m1', NOW, 'line\n"two"')], at: NOW });
    expect(talks.startsWith('INSERT INTO `default`.`wizmoni_conversations` FORMAT JSONEachRow\n')).toBe(true);
    const row = JSON.parse(messages.split('\n').slice(1).join('\n'));
    expect(row).toMatchObject({ id: 'm1', text: 'line\n"two"', created_at: '2027-01-15 12:00:00.000', meta: '', external_id: '' });
  });

  it('keeps names and words out of the statements', () => {
    const search = { query: "50%_'); DROP TABLE x;--", contacts: ["o'neil"] };
    const statement = postgres.searchConversations('public', 'b1', search, null, 10);
    expect(statement.text).not.toContain('DROP');
    expect(statement.values).toContain("%50\\%\\_'); DROP TABLE x;--%");
    const text = clickhouse.searchConversations('default', 'b1', search, { after: { at: 5, id: 'c1' }, down: null, take: 10, textIndex: true });
    expect(text).toContain("'o\\'neil'");
    expect(text).toContain("'%50\\\\%\\\\_\\'); DROP TABLE x;--%'");
    expect(postgres.tablesIn('we"ird').messages).toBe('"we""ird"."wizmoni_messages"');
  });

  it('asks for a page of messages in either direction', () => {
    const page = { after: { at: 10, id: 'm1' }, before: 20, order: 'desc' as const, take: 5, roles: ['user'] };
    const statement = postgres.selectMessages('public', 'b1', 'c1', page);
    expect(statement.text).toMatch(/\("created_at", "id"\) < \([\s\S]*ORDER BY "created_at" DESC, "id" DESC LIMIT \$7/);
    expect(statement.values).toEqual(['c1', 'b1', 10, 'm1', 20, ['user'], 5]);
    expect(clickhouse.selectMessages('default', 'b1', 'c1', { ...page, order: 'asc' })).toMatch(/\(`created_at`, `id`\) > [\s\S]*ORDER BY `created_at` ASC, `id` ASC LIMIT 5/);
  });

  it('removes by conversation, person, age or bot', () => {
    for (const removal of [{ kind: 'conversations' as const, ids: ['c1'] }, { kind: 'contacts' as const, ids: ['p1'], before: NOW }, { kind: 'older' as const, before: NOW }, { kind: 'bot' as const }]) {
      const statements = postgres.removals('public', 'b1', removal);
      expect(statements).toHaveLength(2);
      for (const { text, values } of statements) {
        expect(text).toMatch(/^DELETE FROM .* WHERE .*"bot_id" = \$\d/);
        expect(values).toContain('b1');
      }
      for (const text of clickhouse.removals('default', 'b1', removal)) expect(text).toMatch(/^DELETE FROM .* WHERE `bot_id` = 'b1'/);
    }
  });

  it('notices tables that lack something', () => {
    expect(missingColumns({ conversations: [], messages: [] })).toEqual(['wizmoni_conversations', 'wizmoni_messages']);
    expect(missingColumns({ conversations: ['id'], messages: [] })).toContain('wizmoni_conversations.bot_id');
  });
});

describe('the address of another database', () => {
  it('takes both kinds and says where they are without the password', () => {
    const one = storeFormSchema.parse({ name: 'Archive', config: { kind: 'postgres', address: 'db.acme.example', database: 'support', username: 'wizmoni', schema: 'chat' }, password: 'x' });
    expect(one.config).toMatchObject({ port: 5432, sslMode: 'require' });
    expect(storePlace(one.config)).toBe('db.acme.example:5432/support.chat');
    const two = storeFormSchema.parse({ name: 'Analytics', config: { kind: 'clickhouse', url: 'https://ch.acme.example:8443/' } });
    expect(storePlace(two.config)).toBe('ch.acme.example:8443/default');
  });

  it('refuses addresses that carry a password or another scheme', () => {
    for (const url of ['ftp://ch.acme.example', 'https://user:pass@ch.acme.example', 'ch.acme.example']) expect(storeFormSchema.safeParse({ name: 'A', config: { kind: 'clickhouse', url } }).success).toBe(false);
    for (const address of ['', 'postgres://db', 'a b']) expect(storeFormSchema.safeParse({ name: 'A', config: { kind: 'postgres', address, database: 'a', username: 'b' } }).success).toBe(false);
  });
});
