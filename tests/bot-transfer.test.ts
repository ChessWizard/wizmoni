import { describe, expect, it } from 'vitest';
import { flowDefinitionSchema } from '@/core/botflow/model';
import { botConfigSchema } from '@/core/bots/model';
import type { BotFile } from '@/core/bots/transfer';
import { BOT_FILE_VERSION, BOT_PARTS, FILE_SECTIONS, botFileSchema, fileSecrets, freeName, matchProject, matchResources, onlyParts, partCounts, readBotFile, writeBotFile, writtenKeys } from '@/core/bots/transfer';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';
import { translateDynamic } from '@/shared/i18n/translate';

const request = (headers: { name: string; value: string }[], body = '') => ({ id: 'call', kind: 'request', name: 'Call the shop', url: 'https://shop.example.com/{{secret.SHOP_PATH}}', headers, body });

const flow = (name: string, steps: unknown[], published: unknown = false) => ({ name, definition: { start: 'call', steps }, published, timing: {} });

function file(change: Record<string, unknown> = {}): BotFile {
  return botFileSchema.parse({
    kind: 'wizmoni-bot',
    version: 1,
    bot: { name: 'Shop helper', audience: 'external', purpose: 'support', config: botConfigSchema.parse({ persona: 'You help shoppers.' }) },
    knowledge: [{ title: 'Returns', content: 'Within 14 days.' }],
    flows: [flow('Order', [request([{ name: 'Authorization', value: 'Bearer {{secret.SHOP_KEY}}' }])], true)],
    channels: [
      { provider: 'whatsapp', label: '+90 555 000 00 00', settings: { phoneNumberId: '106540352242922', contacts: 'list', allowList: ['905550000001', '905550000002'] } },
      { provider: 'slack', label: 'Acme', limited: true, people: ['wizard@example.com'], settings: {} },
    ],
    access: [{ project: { slug: 'shop', name: 'Shop' }, scopes: ['status'], resources: [] }],
    testNumbers: [{ name: 'Wizard', phone: '+90 555 000 00 09' }],
    ...change,
  });
}

describe('the file of a bot', () => {
  it('reads what it wrote', () => {
    const before = file();
    const read = readBotFile(`\uFEFF${writeBotFile(before)}`);
    expect(read).toEqual({ file: before });
    expect(partCounts(before)).toEqual({ knowledge: 1, sources: 0, flows: 1, channels: 2, access: 1, people: 4 });
  });

  it('reads a file with the least a bot needs', () => {
    const bare = { ...flow('Order', [request([])]), timing: undefined };
    const small = readBotFile(JSON.stringify({ kind: 'wizmoni-bot', version: 1, bot: { name: 'Small', audience: 'external', purpose: 'support', config: {} }, flows: [bare] }));
    expect(small).toMatchObject({ file: { bot: { name: 'Small' }, knowledge: [], channels: [], flows: [{ published: false, enabled: false }] } });
  });

  it('says what is wrong with a file', () => {
    expect(readBotFile('not json')).toEqual({ error: 'bots.transfer.error.file' });
    expect(readBotFile('[]')).toEqual({ error: 'bots.transfer.error.file' });
    expect(readBotFile('{"kind":"other"}')).toEqual({ error: 'bots.transfer.error.file' });
    expect(readBotFile('{"kind":"wizmoni-flow","version":1,"flows":[]}')).toEqual({ error: 'bots.transfer.error.flowFile' });
    expect(readBotFile(JSON.stringify({ ...file(), version: BOT_FILE_VERSION + 1 }))).toEqual({ error: 'bots.transfer.error.newer' });
    const broken = readBotFile(JSON.stringify({ ...file(), knowledge: [{ title: 'Returns', content: 'x' }, { title: 'Empty', content: ' ' }] }));
    expect(broken).toMatchObject({ error: 'bots.transfer.error.itemReason', params: { number: 2 } });
    if (!('error' in broken)) throw new Error('read');
    expect(translateDynamic('en', broken.error, broken.params, '')).toBe(`This part of the file could not be read: Knowledge, item 2. ${en['bots.error.knowledgeContent']}`);
    expect(translateDynamic('tr', broken.error, broken.params, '')).toContain('Bilgi bankası, 2. öğe');
    expect(readBotFile(JSON.stringify({ ...file(), channels: 'all' }))).toMatchObject({ error: 'bots.transfer.error.section' });
  });

  it('has a sentence for every part and problem in both languages', () => {
    for (const catalogue of [en, tr] as Record<string, string>[]) {
      for (const part of BOT_PARTS) for (const key of [`bots.transfer.part.${part}`, `bots.transfer.partHint.${part}`]) expect(catalogue[key], key).toBeTruthy();
      for (const section of FILE_SECTIONS) expect(catalogue[`bots.transfer.section.${section}`], section).toBeTruthy();
    }
  });

  it('never lets an outside bot change things, whatever the file says', () => {
    const read = file({ bot: { name: 'X', audience: 'external', config: { actions: 'propose', unknownPolicy: 'handoff' } } });
    expect(read.bot.config).toMatchObject({ actions: 'none', unknownPolicy: 'say' });
  });

  it('leaves out the parts that were not chosen', () => {
    const kept = onlyParts(file(), ['channels', 'flows']);
    expect(partCounts(kept)).toEqual({ knowledge: 0, sources: 0, flows: 1, channels: 2, access: 0, people: 0 });
    expect(JSON.stringify(kept)).not.toMatch(/905550000001|wizard@example\.com|5550000009/);
    expect(kept.channels[0]).toMatchObject({ provider: 'whatsapp', limited: false, settings: { contacts: 'list', allowList: [] } });
  });

  it('takes the pictures of the web chat along with the channels', () => {
    const picture = { ref: 'picture:abcdefghijklmnopqrstuvwx.png', name: 'Logo.png', data: 'iVBORw0KGgo=' };
    const before = file({ channels: [{ provider: 'web', label: 'Site', settings: { appearance: { avatarUrl: picture.ref } } }], pictures: [picture] });
    expect(readBotFile(writeBotFile(before))).toEqual({ file: before });
    expect(onlyParts(before, ['channels']).pictures).toEqual([picture]);
    expect(onlyParts(before, ['flows']).pictures).toEqual([]);
    expect(readBotFile(JSON.stringify({ ...before, pictures: [{ ...picture, ref: 'https://acme.test/logo.png' }] }))).toHaveProperty('error');
    expect(readBotFile(JSON.stringify({ ...before, pictures: [{ ...picture, data: 'not base64!' }] }))).toHaveProperty('error');
  });

  it('names the keys the flows need, drafts and published versions both', () => {
    const older = flowDefinitionSchema.parse({ start: 'call', steps: [request([{ name: 'X-Key', value: '{{secret.OLD_KEY}}' }])] });
    const read = file({ flows: [flow('Order', [request([{ name: 'Authorization', value: 'Bearer {{ secret.SHOP_KEY }}' }])], older)] });
    expect(fileSecrets(read.flows)).toEqual(['OLD_KEY', 'SHOP_KEY', 'SHOP_PATH']);
  });

  it('notices keys that were typed into a step', () => {
    const read = file({
      flows: [
        flow('Order', [request([{ name: 'Authorization', value: 'Bearer abc123' }])]),
        flow('Track', [request([{ name: 'X-Api-Key', value: '{{secret.SHOP_KEY}}' }, { name: 'Accept', value: 'application/json' }])]),
        flow('Values', [{ id: 'keep', kind: 'set', name: '', values: [{ name: 'pin', value: '1234', secret: true }] }]),
      ],
    });
    expect(writtenKeys(read.flows)).toEqual([
      { flow: 'Order', step: 'Call the shop' },
      { flow: 'Values', step: 'keep' },
    ]);
  });

  it('finds the same project and resources in another place', () => {
    const projects = [
      { id: 'a', slug: 'shop-live', name: 'Shop' },
      { id: 'b', slug: 'other', name: 'Other' },
    ];
    expect(matchProject({ slug: 'other', name: 'Shop' }, projects)).toBe('b');
    expect(matchProject({ slug: 'shop', name: 'shop' }, projects)).toBe('a');
    expect(matchProject({ slug: 'shop', name: '' }, projects)).toBeNull();
    const resources = [
      { id: '1', name: 'orders', kind: 'api' },
      { id: '2', name: 'orders', kind: 'postgres' },
      { id: '3', name: 'cache', kind: 'redis' },
    ];
    expect(matchResources([{ name: 'Orders', kind: 'postgres' }, { name: 'cache', kind: 'worker' }, { name: 'orders', kind: 'worker' }], resources)).toEqual({ ids: ['2', '3'], missing: ['orders'] });
    expect(freeName('Shop helper', new Set(['shop helper', 'shop helper 2']))).toBe('Shop helper 3');
    expect(freeName('x'.repeat(90), new Set(['x'.repeat(80)]))).toBe(`${'x'.repeat(78)} 2`);
  });
});
