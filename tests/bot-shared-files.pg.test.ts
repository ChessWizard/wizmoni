import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlowDefinition } from '@/core/botflow/model';
import { flowDefinitionSchema } from '@/core/botflow/model';
import type { WhatsAppIncoming } from '@/core/whatsapp/events';
import type { EngineFile } from '@/core/files/claude';
import type { ChatChunk, HistoryTurn } from '@/services/claude/engines';
import type * as EnginesModule from '@/services/claude/engines';
import type { prisma as Client } from '@/services/db/client';
import type * as SettingsModule from '@/services/settings/settings';
import type { SlackClient } from '@/services/slack/api';
import type { WhatsAppClient } from '@/services/whatsapp/api';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

interface Asked {
  question: string;
  files: string[];
  history: { content: string; files: string[] }[];
}

const fake = vi.hoisted(() => ({ asked: [] as Asked[] }));

vi.mock('@/services/settings/settings', async (importOriginal) => ({ ...(await importOriginal<typeof SettingsModule>()), anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })) }));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (input: { question: string; files?: readonly EngineFile[]; history: HistoryTurn[] }): AsyncGenerator<ChatChunk> {
    const names = (files: readonly EngineFile[] | undefined) => (files ?? []).map((file) => `${file.name}:${file.kind}`);
    fake.asked.push({ question: input.question, files: names(input.files), history: input.history.map((turn) => ({ content: turn.content, files: names(turn.files) })) });
    yield { kind: 'done', text: 'Seen.', meta: { model: 'claude-test', inputTokens: 1, outputTokens: 1 } };
  },
}));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PHONE = '905551112233';

describe.skipIf(!url)('files sent to bots on PostgreSQL', () => {
  let prisma: typeof Client;
  const bots: string[] = [];
  const texts: string[] = [];
  const asked: { id: string; number: string }[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let ids = 0;

  const client: WhatsAppClient = {
    sendText: async ({ text }) => {
      texts.push(text);
      return `wamid.f.${suffix}.${(ids += 1)}`;
    },
    send: async (_to, payload) => {
      texts.push(JSON.stringify(payload));
      return { id: `wamid.f.${suffix}.${(ids += 1)}`, held: false };
    },
    markRead: async () => undefined,
    media: async ({ id, number }) => {
      asked.push({ id, number });
      if (id === 'gone') throw new Error('the media is gone');
      return id.startsWith('pdf') ? Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF') : PNG;
    },
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    const { tempo } = await import('@/features/bots/whatsapp/pace');
    tempo.scale = 0;
  });

  beforeEach(async () => {
    const { forgetSharedFiles } = await import('@/services/bots/shared-files');
    forgetSharedFiles();
    fake.asked.length = 0;
    texts.length = 0;
    asked.length = 0;
  });

  afterAll(async () => {
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    await prisma.$disconnect();
  });

  async function whatsapp(config: object = {}) {
    const { botConfigSchema } = await import('@/core/bots/model');
    const { whatsappStoredSchema } = await import('@/core/whatsapp/model');
    const { handleWhatsAppMessage } = await import('@/features/bots/whatsapp/handle');
    const bot = await prisma.bot.create({ data: { name: `Files ${suffix} ${bots.length}`, purpose: 'support', audience: 'external', enabled: true, config: botConfigSchema.parse({ language: 'en', ...config }) } });
    bots.push(bot.id);
    const settings = whatsappStoredSchema.parse({ via: 'meta', phoneNumberId: '106540352242922', displayPhone: '+90 555 123 45 67' });
    const channel = await prisma.botChannel.create({ data: { botId: bot.id, provider: 'whatsapp', enabled: true, config: settings, externalId: `files:${suffix}:${bots.length}`, status: 'connected', secret: '' } });
    const say = async (change: Partial<WhatsAppIncoming> & Pick<WhatsAppIncoming, 'type'>) =>
      handleWhatsAppMessage(
        { channelId: channel.id, botId: bot.id, settings, client },
        { id: `wamid.in.${suffix}.${(ids += 1)}`, kind: change.type === 'text' ? 'text' : 'media', text: '', from: PHONE, waId: PHONE, userId: null, name: 'Ayşe', username: null, at: Date.now(), group: false, number: '106540352242922', ...change },
      );
    const photo = (id: string, caption = '', change: object = {}) => say({ type: 'image', reply: { type: 'media', media: 'image', id, caption, name: '', mediaType: 'image/png', ...change } });
    const messages = async () => prisma.botMessage.findMany({ where: { conversation: { botId: bot.id } }, orderBy: { createdAt: 'asc' } });
    return { bot, say, photo, messages };
  }

  it('reads a photo with its words, remembers it for the next question and keeps no copy', async () => {
    const before = await prisma.claudeFile.count();
    const { say, photo, messages } = await whatsapp();
    await photo('p1', 'How much is this?');
    expect(asked).toEqual([{ id: 'p1', number: '106540352242922' }]);
    expect(fake.asked[0]).toMatchObject({ question: 'How much is this?', files: ['photo.png:image'] });
    await say({ type: 'text', text: 'And in blue?' });
    expect(fake.asked[1]).toMatchObject({ question: 'And in blue?', files: [], history: [{ content: 'Ayşe: [photo.png] How much is this?', files: ['photo.png:image'] }, { content: 'Seen.', files: [] }] });
    expect(asked).toHaveLength(1);
    const [first] = await messages();
    expect(first).toMatchObject({ text: '[photo.png] How much is this?', meta: { type: 'image', files: [{ id: 'p1', mediaType: 'image/png', number: '106540352242922' }] } });
    expect(await prisma.claudeFile.count()).toBe(before);
  });

  it('asks about a file without words and says what it cannot read', async () => {
    const { FILE_WITHOUT_WORDS } = await import('@/core/bots/files');
    const { say, photo, messages } = await whatsapp();
    await say({ type: 'document', reply: { type: 'media', media: 'document', id: 'pdf1', caption: '', name: 'offer.pdf', mediaType: 'application/pdf' } });
    expect(fake.asked[0]).toMatchObject({ question: FILE_WITHOUT_WORDS, files: ['offer.pdf:pdf'] });
    await say({ type: 'audio', reply: { type: 'media', media: 'audio', id: 'v1', caption: '', name: '', mediaType: 'audio/ogg; codecs=opus' } });
    await photo('gone', 'What is this?');
    expect(fake.asked).toHaveLength(1);
    expect(texts.slice(1)).toEqual(['I can read text, photos, PDF files and documents. Please write your question.', 'I could not open this file. Please send it again or write your question.']);
    const notes = (await messages()).filter((message) => message.role === 'note');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ text: 'the media is gone', meta: { event: 'fileRefused', problem: 'failed', name: 'photo.png' } });
  });

  it('puts a place, a contact card, an order and form answers into words', async () => {
    const { say, messages } = await whatsapp();
    await say({ type: 'location', reply: { type: 'location', lat: 40.99, lng: 29.02, address: 'Acme Store, Istanbul' } });
    await say({ type: 'contacts', reply: { type: 'contact', name: 'Mehmet', phone: '+90 555 000 11 22' } });
    await say({ type: 'order', reply: { type: 'order', items: '2 × MUG-1', total: '20 USD', note: 'Gift wrap please' } });
    await say({ type: 'interactive', reply: { type: 'form', token: 'x', values: { flow_token: 'x', size: 'L', gift: true } } });
    const words = ['Location: Acme Store, Istanbul (40.99, 29.02)', 'Contact card: Mehmet, +90 555 000 11 22', 'Order: 2 × MUG-1\nTotal: 20 USD\nGift wrap please', 'Form answers:\n- size: L\n- gift: Yes'];
    expect(fake.asked.map((call) => call.question)).toEqual(words);
    expect((await messages()).filter((message) => message.role === 'user').map((message) => message.text)).toEqual(words);
    await say({ type: 'unsupported' });
    expect(fake.asked).toHaveLength(4);
    expect(texts.at(-1)).toBe('I can read text, photos, PDF files and documents. Please write your question.');
  });

  it('never opens a file when the bot is told not to', async () => {
    const { photo, say } = await whatsapp({ files: false });
    await photo('p1', 'How much is this?');
    expect(texts).toEqual(['I can only read text messages for now. Please write your question.']);
    await say({ type: 'text', text: 'Hello' });
    expect(asked).toEqual([]);
    expect(fake.asked).toHaveLength(1);
    expect(fake.asked[0].history.every((turn) => !turn.files.length)).toBe(true);
  });

  it('shows Claude the photo a question of a flow asked for', async () => {
    const { FILE_WITHOUT_WORDS } = await import('@/core/bots/files');
    const { createFlows, publishFlow, setFlowEnabled } = await import('@/services/bots/flows');
    const { bot, say, photo } = await whatsapp({ outside: 'flows' });
    const definition: FlowDefinition = flowDefinitionSchema.parse({
      start: 'ask',
      settings: { words: ['damage'] },
      steps: [
        { id: 'ask', kind: 'ask', text: 'Send a photo.', type: 'photo', saveAs: 'photo', next: 'look' },
        { id: 'look', kind: 'claude', use: 'answer', instruction: 'Describe the damage.', next: 'done' },
        { id: 'done', kind: 'end' },
      ],
    });
    const [flow] = await createFlows(bot.id, [{ name: 'Damage', description: '', definition }], 'tester');
    await publishFlow(bot.id, flow.id, flow.revision);
    await setFlowEnabled(bot.id, flow.id, true);
    await say({ type: 'text', text: 'damage' });
    expect(texts.at(-1)).toContain('Send a photo.');
    await photo('p7');
    expect(fake.asked).toHaveLength(1);
    expect(fake.asked[0]).toMatchObject({ question: FILE_WITHOUT_WORDS, files: ['photo.png:image'] });
    expect(texts.at(-1)).toContain('Seen.');
  });

  it('reads files in Slack and tells the team when the permission is missing', async () => {
    const { SlackError } = await import('@/services/slack/api');
    const { handleSlackMessage, forgetSlackIdentities } = await import('@/features/bots/slack/handle');
    const { botConfigSchema } = await import('@/core/bots/model');
    const { slackStoredSchema } = await import('@/core/slack/model');
    forgetSlackIdentities();
    const updates: string[] = [];
    const slack: SlackClient = {
      postMessage: async () => ({ ts: `1.${(ids += 1)}` }),
      updateMessage: async ({ text }) => void updates.push(text),
      postEphemeral: async () => undefined,
      userEmail: async () => ({ email: null, deleted: false, bot: false }),
      file: async (address) => {
        if (address.endsWith('denied.pdf')) throw new SlackError('files', 'missing_scope');
        return Buffer.from('Order 42 leaves on Monday.');
      },
    };
    const bot = await prisma.bot.create({ data: { name: `Files ${suffix} slack`, purpose: 'support', audience: 'external', enabled: true, config: botConfigSchema.parse({ language: 'en' }) } });
    bots.push(bot.id);
    const settings = slackStoredSchema.parse({ askers: 'anyone', allowDms: true, teamId: `T-${suffix}`, teamName: 'Team', botUserId: 'UBOT' });
    const channel = await prisma.botChannel.create({ data: { botId: bot.id, provider: 'slack', enabled: true, config: settings, externalId: `slack:${suffix}`, status: 'connected', secret: '' } });
    const say = (text: string, name: string) =>
      handleSlackMessage(
        { channelId: channel.id, botId: bot.id, settings, client: slack },
        { kind: 'message', eventId: `f-${(ids += 1)}`, channel: 'D1', channelType: 'im', user: 'U1', text, ts: `5.${ids}`, threadTs: '5.0', mention: false, files: [{ id: name, name, mediaType: name.endsWith('.pdf') ? 'application/pdf' : 'text/plain', size: 20, url: `https://files.slack.com/${name}` }] },
      );
    await say('When does it leave?', 'orders.txt');
    expect(fake.asked[0]).toMatchObject({ question: 'When does it leave?', files: ['orders.txt:text'] });
    await say('', 'denied.pdf');
    expect(fake.asked).toHaveLength(1);
    expect(updates.at(-1)).toBe('I am not allowed to open files here yet. Please write your question.');
    const rows = await prisma.botMessage.findMany({ where: { conversation: { botId: bot.id } }, orderBy: { createdAt: 'asc' } });
    expect(rows[0]).toMatchObject({ role: 'user', text: '[orders.txt] When does it leave?' });
    expect(rows.find((row) => row.role === 'note')).toMatchObject({ meta: { event: 'fileRefused', problem: 'scope', name: 'denied.pdf' } });
  });
});
