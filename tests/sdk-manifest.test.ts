import { describe, expect, it } from 'vitest';
import type { ApiChatConfig } from '@/core/api/contract';
import { ROUTE_NAMES, route } from '@/core/api/routes';
import { serverCall } from '@/core/sdk/calls';
import { joinModes, paintsOf, splitModes, usualTokens } from '@/core/sdk/colors';
import { SHIPPED_SDK } from '@/core/sdk/bundled';
import { breaks, compareManifests } from '@/core/sdk/compare';
import { inLanguage, shownDesign } from '@/core/sdk/faces';
import { keptOf, lookToKeep, withoutKept } from '@/core/sdk/kept';
import { sdkHref, sectionHref, studioHref } from '@/core/sdk/links';
import type { SdkManifest, SdkProduct, WidgetPart } from '@/core/sdk/manifest';
import { EFFECTS, groupsOf, languageIn, onPage, readManifest, readPart, said, sampleOf, seenWhen, settingName, unknownParts } from '@/core/sdk/manifest';
import { fittingKeys, openPoints, readyPoints } from '@/core/sdk/ready';
import { checkGroups, checkReport, differenceReport } from '@/core/sdk/report';
import { argumentsOf, changedNames, cleanSettings, cleanValue, counts, launcherOf, missingFields, readJson, readPlace, spoken, startValues, writePlace } from '@/core/sdk/settings';
import type { SdkSubject } from '@/core/sdk/setup';
import { EMPTY_CONTENT, isSameContent, readContent, setupInputSchema } from '@/core/sdk/setup';
import { WEB_CORNERS, WEB_LAYOUTS, WEB_MODES, WEB_PRESETS } from '@/core/webchat/model';
import { isIconName } from '@/shared/ui/icons';
import { chat, manifest, operationOf, own, rawManifest, serverPart } from './helpers/sdk';

const copy = (): SdkManifest => structuredClone(manifest);
const widget = (known: SdkManifest) => known.products[0].parts[0] as WidgetPart;
const optionOf = (name: string) => {
  const found = chat.options.find((option) => option.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};

describe('what a version says about itself', () => {
  it('is read, and a format of tomorrow is told apart from nonsense', () => {
    expect(manifest.products.map((product) => product.id)).toEqual(['bots']);
    expect(manifest.products[0].parts.map((part) => part.id)).toEqual(['chat', 'own', 'sessions', 'ask', 'whatsapp', 'slack', 'meet', 'conversations', 'events']);
    expect(readManifest({ ...rawManifest(), format: 2 })).toBe('newer');
    expect(readManifest({ format: 1 })).toBe('unreadable');
    expect(readManifest(null)).toBe('unreadable');
  });

  it('keeps what is known beside parts of a kind nobody knows yet', () => {
    const raw = rawManifest() as { products: { id: string; parts: unknown[] }[] };
    raw.products[0].parts.unshift({ kind: 'board', id: 'boards' });
    raw.products.push({ ...raw.products[0], id: 'boards', parts: [{ kind: 'canvas' }] });
    const read = readManifest(raw) as SdkManifest;
    expect(read.products.map((product) => product.parts.length)).toEqual([9, 0]);
    expect(unknownParts(raw, read)).toBe(2);
    expect(unknownParts('odd', read)).toBe(0);
    expect(readPart({ kind: 'widget' })).toBeNull();
    expect(readPart(structuredClone(chat))?.id).toBe('chat');
  });

  it('speaks both languages of the console everywhere', () => {
    const missing: string[] = [];
    const look = (value: unknown, path: string): void => {
      if (Array.isArray(value)) return value.forEach((row, index) => look(row, `${path}[${index}]`));
      if (typeof value !== 'object' || value === null) return;
      const row = value as Record<string, unknown>;
      if (typeof row.en === 'string' && Object.keys(row).every((key) => key === 'en' || key === 'tr') && !row.tr) missing.push(path);
      for (const [key, item] of Object.entries(row)) look(item, `${path}.${key}`);
    };
    look(manifest.products, 'products');
    expect(missing.filter((path) => !path.includes('.texts.'))).toEqual([]);
  });

  it('finds words, languages and names', () => {
    expect(said({ en: 'Send', tr: 'Gönder' }, 'tr')).toBe('Gönder');
    expect(said({ en: 'Send' }, 'tr')).toBe('Send');
    expect(said(null, 'en')).toBe('');
    const { languages } = chat.texts;
    expect([languageIn(languages, 'tr-TR'), languageIn(languages, 'TR'), languageIn(languages, 'xx'), languageIn(languages, null), languageIn([], 'tr')]).toEqual(['tr', 'tr', 'en', 'en', 'en']);
    expect([languageIn(languages, undefined, 'auto', 'tr'), languageIn(languages, 'en', 'auto', 'tr')]).toEqual(['tr', 'en']);
    expect(settingName(chat, 'accent', 'tr')).toBe('Ana renk');
    expect(settingName(chat, 'theme.accentText', 'en')).toBe('Text on the main color');
    expect(settingName(chat, 'texts.send', 'tr')).toBe(languages.find((item) => item.code === 'tr')?.texts.send);
    expect(settingName(chat, 'slots.header', 'en')).toBe('header');
    expect(settingName(chat, 'never', 'en')).toBe('never');
    expect(sampleOf({ sample: 'a', sampleIn: { tr: 'b' } }, 'tr')).toBe('b');
    expect(sampleOf({ sample: 'a' }, 'tr')).toBe('a');
  });

  it('says whether a change shows in the open chat or on a closed one', () => {
    expect(seenWhen(chat, ['title'])).toBe('open');
    expect(seenWhen(chat, ['theme.radius', 'accent'])).toBe('open');
    expect(seenWhen(chat, ['texts.write'])).toBe('open');
    expect(seenWhen(chat, ['slots.footer', 'teaser'])).toBe('open');
    expect(seenWhen(chat, ['teaser', 'launcherLabel'])).toBe('closed');
    expect(seenWhen(chat, ['theme.launcher', 'slots.launcher'])).toBe('closed');
    for (const names of [[], ['accent'], ['corner', 'teaser'], ['theme.offset'], ['nothing.like', 'this']]) expect(seenWhen(chat, names), names.join()).toBeNull();
    const silent = { ...chat, options: chat.options.map((option) => ({ ...option, seen: undefined })) };
    expect(seenWhen(silent, ['title', 'teaser'])).toBeNull();
  });

  it('agrees with what the console itself knows about the chat', () => {
    expect(chat.theme.presets.map((preset) => preset.value)).toEqual([...WEB_PRESETS]);
    expect(optionOf('layout').choices?.map((item) => item.value).sort()).toEqual([...WEB_LAYOUTS].sort());
    expect(optionOf('corner').choices?.map((item) => item.value).sort()).toEqual([...WEB_CORNERS].sort());
    expect(optionOf('mode').choices?.map((item) => item.value).sort()).toEqual([...WEB_MODES].sort());
  });
});

describe('the calls of the shipped version', () => {
  const operations = manifest.products.flatMap((product) => product.parts.flatMap((part) => (part.kind === 'server' ? part.operations : [])));
  const address = (path: string) => path.replace('{botId}', 'bot_1').replace(/\{\w+\}/g, 'x1');

  it('all lead to an address of the API, with the permission and the effect they name', () => {
    expect(operations).toHaveLength(44);
    for (const { id, http, scopes, effect } of operations) {
      const call = serverCall('bot_1', http.method, address(http.path));
      expect(call, id).not.toBeNull();
      if (call?.scope) expect(scopes, id).toContain(call.scope);
      else expect(scopes.length === 0 || id.startsWith('events'), id).toBe(true);
      if (call?.isRead) expect(effect, id).toBe('read');
      else expect(effect !== 'read' || call?.name === 'bots.ask', id).toBe(true);
      expect(call?.once, id).toBe(http.once);
      expect(EFFECTS).toContain(effect);
    }
  });

  it('leave no address for a secret key without a call', () => {
    const reached = new Set(operations.map(({ http }) => serverCall('bot_1', http.method, address(http.path))?.name));
    expect(ROUTE_NAMES.filter((name) => route(name).auth === 'secret' && !reached.has(name))).toEqual([]);
  });

  it('never leave the API, reach another bot or use the address of a page', () => {
    expect(serverCall('bot_1', 'GET', '/v1/bots/bot_1/conversations?limit=5')).toMatchObject({ name: 'conversations.list', path: '/v1/bots/bot_1/conversations?limit=5', isRead: true });
    for (const path of ['/v1/bots/bot_2/conversations', '/v1/bots/bot_1/../bot_2/conversations', '/v1/bots/bot%5F2/conversations', '/v1/nothing', '/health', '//evil.test/v1/bots', 'https://evil.test/v1/bots', `/v1/bots?x=${'a'.repeat(5_000)}`]) expect(serverCall('bot_1', 'GET', path), path).toBeNull();
    expect(serverCall('bot_1', 'POST', '/v1/chat/messages')).toBeNull();
    expect(serverCall('bot_1', 'PUT', '/v1/bots/bot_1')).toBeNull();
  });
});

describe('settings', () => {
  it('takes each value the way its option does', () => {
    const value = (name: string, given: unknown) => cleanValue(optionOf(name), given);
    expect([value('open', true), value('open', 'true'), value('resumeHours', '12'), value('resumeHours', -1), value('resumeHours', 'x')]).toEqual([true, undefined, 12, undefined, undefined]);
    expect([value('layout', 'sidebar'), value('layout', 'floating'), value('layout', '')]).toEqual(['sidebar', undefined, undefined]);
    expect([value('starters', ['Hi', ' ', 7]), value('starters', []), value('teaser', false), value('teaser', ' '), value('teaser', 'Hello')]).toEqual([['Hi'], undefined, false, undefined, 'Hello']);
    expect([value('accent', ' #fff '), value('accent', 'x'.repeat(300)), value('title', '  '), value('title', 'Acme ')]).toEqual(['#fff', undefined, undefined, 'Acme ']);
  });

  it('takes a place, a picture and a set of choices', () => {
    const value = (name: string, given: unknown) => cleanValue(optionOf(name), given);
    expect([value('position', ' 72.44% 40% '), value('position', '72 40'), value('position', '101% 0%'), value('position', '')]).toEqual(['72.4% 40%', undefined, undefined, undefined]);
    expect([readPlace('0% 100%'), readPlace('top left'), readPlace(undefined)]).toEqual([{ left: 0, top: 100 }, null, null]);
    expect([writePlace({ left: 33.333, top: 140 }), writePlace({ left: -4, top: 0 })]).toEqual(['33.3% 100%', '0% 0%']);
    for (const picture of ['https://acme.test/logo.gif', '/logo.svg', './logo.svg', 'logo.webm', 'data:image/png;base64,AAAA', 'picture:abcdefghijklmnop.gif']) expect(value('avatarUrl', ` ${picture} `), picture).toBe(picture);
    for (const picture of ['', '  ', 'a b.png', '"><img', 7]) expect(value('avatarUrl', picture), String(picture)).toBeUndefined();
    const [first, second] = optionOf('hide').choices?.map((choice) => choice.value) ?? [];
    expect([value('hide', [second, first, 'nothing', second]), value('hide', []), value('hide', first), value('hide', ['nothing'])]).toEqual([[first, second], [], undefined, undefined]);
  });

  it('keeps only what this version knows, never the connection', () => {
    const clean = cleanSettings(chat, { apiUrl: 'https://evil.test', bot: 'x', publishableKey: 'y', preset: 'candy', accent: '#123456', theme: { radius: '8px', nothing: '1px', text: ' ' }, texts: { send: 'Go', unknown: 'x' }, slots: { header: '<b>Acme</b>', side: 'x' }, tomorrow: 1 });
    expect(clean).toEqual({ preset: 'candy', accent: '#123456', theme: { radius: '8px' }, texts: { send: 'Go' }, slots: { header: '<b>Acme</b>' } });
    expect(cleanSettings(chat, 'odd')).toEqual({});
    expect(cleanSettings(chat, { preset: 'none', theme: {}, texts: [] })).toEqual({});
  });

  it('knows which options count beside the others', () => {
    expect(counts(chat, optionOf('corner'), {})).toBe(true);
    expect(counts(chat, optionOf('corner'), { layout: 'inline' })).toBe(false);
    expect(counts(chat, optionOf('snap'), { draggable: true })).toBe(true);
    expect(counts(chat, optionOf('snap'), { draggable: true, layout: 'sidebar' })).toBe(true);
    expect(counts(chat, optionOf('snap'), { draggable: true, layout: 'inline' })).toBe(false);
    expect(counts(chat, optionOf('snap'), {})).toBe(false);
    expect(counts(chat, optionOf('launcherLabel'), {})).toBe(false);
    expect(counts(chat, optionOf('launcherLabel'), { preset: 'paper' })).toBe(true);
    expect(launcherOf(chat, {})).toBe('face');
    expect(launcherOf(chat, { preset: 'paper' })).toBe('pill');
  });

  it('has a page say only what differs from what it gets anyway', () => {
    expect(spoken(chat, { layout: 'bubble', mode: 'auto', resumeHours: 24, title: 'Acme', corner: 'bottom-left' })).toEqual({ title: 'Acme', corner: 'bottom-left' });
    expect(spoken(chat, { layout: 'inline', corner: 'bottom-left' })).toEqual({ layout: 'inline' });
    expect(spoken(chat, { layout: 'bubble', preset: 'candy', accent: '#0f766e' }, { layout: 'sidebar', preset: 'candy' })).toEqual({ layout: 'bubble', accent: '#0f766e' });
    expect(spoken(chat, { corner: 'bottom-left' }, { layout: 'inline' })).toEqual({});
    expect(spoken(chat, { theme: {}, texts: { send: 'Go' }, slots: {} })).toEqual({ texts: { send: 'Go' } });
    expect(spoken(chat, { hide: [] })).toEqual({});
    expect(spoken(chat, { hide: [] }, { hide: ['menu'] })).toEqual({ hide: [] });
  });

  it('names what changed, down to one color or text', () => {
    expect(changedNames({ title: 'A', theme: { radius: '1px', text: '#000' } }, { title: 'A', layout: 'inline', theme: { radius: '2px', text: '#000' }, texts: { send: 'Go' } })).toEqual(['theme.radius', 'layout', 'texts.send']);
    expect(changedNames({}, {})).toEqual([]);
  });

  it('fills a call with examples in the language of the console, and names what is missing', () => {
    const send = operationOf('whatsapp', 'whatsapp.send');
    const values = { en: startValues(send.fields), tr: startValues(send.fields, 'tr') };
    expect(missingFields(send.fields, values.en)).toEqual([]);
    expect(missingFields(send.fields, {}).map((field) => field.name)).toEqual(['to', 'message']);
    expect(values.tr).not.toEqual(values.en);
    for (const part of manifest.products[0].parts) if (part.kind === 'server') for (const operation of part.operations) expect(missingFields(operation.fields, startValues(operation.fields, 'tr')).map((field) => field.name), operation.id).toEqual([]);
  });

  it('gives a call its arguments in order, without the empty ones', () => {
    const ask = operationOf('ask', 'ask');
    expect(argumentsOf(ask, { question: 'Hi', length: 'short', user: '', history: undefined })).toEqual(['Hi', { length: 'short' }]);
    expect(argumentsOf(ask, { question: 'Hi' })).toEqual(['Hi']);
    expect(argumentsOf(operationOf('slack', 'tickets.create'), { title: 'Broken', idempotencyKey: 'k1' })).toEqual([{ title: 'Broken' }, { idempotencyKey: 'k1' }]);
    expect(argumentsOf(operationOf('slack', 'tickets.create'), { idempotencyKey: 'k1' })).toEqual([{}, { idempotencyKey: 'k1' }]);
  });

  it('reads a field that takes JSON or plain words', () => {
    expect(readJson('{"a":1}')).toEqual({ value: { a: 1 } });
    expect(readJson('Hello there')).toEqual({ value: 'Hello there' });
    expect(readJson('  ')).toEqual({ value: undefined });
    expect(readJson('{"a":')).toHaveProperty('error');
  });
});

describe('colors of the editor', () => {
  it('takes a color for light and dark apart, also with commas inside', () => {
    expect(splitModes('light-dark(#fff, #000)')).toEqual(['#fff', '#000']);
    expect(splitModes('light-dark(rgb(1, 2, 3), color-mix(in srgb, red 10%, blue))')).toEqual(['rgb(1, 2, 3)', 'color-mix(in srgb, red 10%, blue)']);
    expect([splitModes('#fff'), splitModes('light-dark(#fff)'), splitModes('light-dark(a), b)')]).toEqual([null, null, null]);
    expect([joinModes('#fff', '#000'), joinModes('#fff', '#fff')]).toEqual(['light-dark(#fff, #000)', '#fff']);
  });

  it('shows what a color is while nobody changes it', () => {
    const aurora = chat.theme.presets[0];
    expect(usualTokens(chat, {}, false).accent).toBe(aurora.light.accent);
    expect(usualTokens(chat, {}, true).background).toBe(aurora.dark.background);
    expect(usualTokens(chat, { accent: '#123456' }, false).accent).toBe('#123456');
    const paints = paintsOf(chat, { theme: { background: 'light-dark(#fafafa, #111)' } }, true);
    expect(paints['--background']).toBe('#111');
    expect(paints['--accent-text']).toBe(aurora.dark.accentText);
    expect(Object.keys(paints)).toHaveLength(chat.theme.tokens.length);
  });
});

const CONFIG: ApiChatConfig = {
  bot: { id: 'bot_1', name: 'Wizard', description: '' },
  signIn: 'optional',
  language: 'en',
  greeting: 'Hello',
  starters: ['Where is my order?'],
  features: { files: true, rating: true, history: true, person: true },
  limits: { message: 4_000, files: 5, imageBytes: 1, fileBytes: 1, totalBytes: 1 },
  privacyUrl: null,
  appearance: { preset: 'candy', layout: 'sidebar', corner: 'bottom-left', mode: 'dark', accent: '#be185d', avatarUrl: '', title: 'Wizard', subtitle: '', teaser: '', draggable: false },
} as unknown as ApiChatConfig;

describe('what the bot keeps in the console', () => {
  it('is the ground a page builds on', () => {
    const kept = keptOf(chat, CONFIG);
    expect(kept).toEqual({ preset: 'candy', layout: 'sidebar', corner: 'bottom-left', mode: 'dark', accent: '#be185d', title: 'Wizard', starters: ['Where is my order?'], draggable: false });
    expect(spoken(chat, { preset: 'candy', layout: 'inline' }, kept)).toEqual({ layout: 'inline' });
  });

  it('is taken out of the settings when it moves there', () => {
    const settings = { preset: 'midnight', starters: ['Hi'], privacyUrl: 'https://acme.test/privacy', teaser: false, sound: true, theme: { radius: '4px' } };
    expect(lookToKeep(chat, settings)).toEqual({ appearance: { preset: 'midnight', teaser: '' }, starters: ['Hi'], privacyUrl: 'https://acme.test/privacy' });
    expect(withoutKept(chat, settings)).toEqual({ sound: true, theme: { radius: '4px' } });
    expect(lookToKeep(chat, { sound: true })).toBeNull();
  });
});

describe('designs of your own', () => {
  it('speak the chosen language and keep their code otherwise', () => {
    for (const face of own.faces) {
      expect(inLanguage(own, face, face.files.code, 'en'), face.id).toBe(face.files.code);
      expect(inLanguage(own, face, face.files.react, 'en'), face.id).toBe(face.files.react);
      const turkish = inLanguage(own, face, face.files.code, 'tr');
      const texts = own.languages.find((item) => item.code === 'tr')?.texts ?? {};
      for (const word of face.words) expect(turkish, `${face.id} ${word}`).toContain(texts[word].replace(/'/g, "\\'"));
      expect(inLanguage(own, face, 'export function mount() {}', 'tr')).toBe('export function mount() {}');
      expect(inLanguage(own, face, face.files.code, 'xx')).toBe(face.files.code);
    }
  });

  it('offer React only while the code was not changed', () => {
    const face = own.faces[0];
    expect(shownDesign(own, null, 'tr')).toMatchObject({ language: 'tr', isChanged: false });
    expect(shownDesign(own, null, 'tr').react).toContain('const words');
    const changed = shownDesign(own, { face: face.id, language: 'en', code: 'export const x = 1;', css: null }, 'tr');
    expect(changed).toMatchObject({ language: 'en', code: 'export const x = 1;', css: face.files.css, react: null, isChanged: true });
    expect(shownDesign(own, { face: 'gone', language: 'en', code: null, css: '.a{}' }, 'tr')).toMatchObject({ face: { id: face.id }, css: '.a{}', isChanged: true });
  });
});

describe('comparing two versions', () => {
  it('finds nothing between a version and itself', () => expect(compareManifests(manifest, copy())).toEqual([]));

  it('names what came, went and changed, and what may break a page', () => {
    const after = copy();
    const part = widget(after);
    part.options = part.options.filter((option) => option.name !== 'sound').map((option) => (option.name === 'resumeHours' ? { ...option, fallback: 48 } : option));
    part.options.push({ ...optionOf('sound'), name: 'vibrate' });
    part.theme.tokens[0] = { ...part.theme.tokens[0], fallback: '#000000' };
    part.texts.languages[0].texts.send = 'Send now';
    const server = after.products[0].parts.find((item) => item.id === 'ask');
    if (server?.kind === 'server') server.operations[0].fields[0] = { ...server.operations[0].fields[0], name: 'text' };
    after.products[0].parts = after.products[0].parts.filter((item) => item.id !== 'events');
    after.products[0].parts.push({ ...serverPart('events'), id: 'boards' });
    const rows = compareManifests(manifest, after);
    const say = (row: (typeof rows)[number]) => `${row.change} ${row.kind} ${row.name}`;
    expect(rows.map(say)).toEqual(['added part boards', 'added option vibrate', 'removed option sound', 'changed option resumeHours', 'changed token accent', 'changed text send', 'added field ask(text)', 'removed field ask(question)', 'removed part events']);
    expect(rows.find((row) => row.name === 'resumeHours')).toMatchObject({ from: 'number · 24', to: 'number · 48' });
    expect(breaks(rows).map(say)).toEqual(['removed option sound', 'removed field ask(question)', 'removed part events']);
    const table = differenceReport(rows, { from: '1.0.0', to: '1.1.0', locale: 'en', words: (row) => ({ change: row.change, kind: row.kind }) });
    expect(table).toContain('# 1.0.0 → 1.1.0');
    expect(table).toContain('| chat | **removed** | option | `sound` |');
    expect(table).toContain('| chat | changed | option | `resumeHours` |');
    expect(table.trim().split('\n')).toHaveLength(4 + rows.length);
  });
});

describe('the release checks', () => {
  const row = (group: string, name: string, ok: boolean, detail?: string) => ({ group: { en: group }, name: { en: name, tr: `${name} (tr)` }, ok, ms: 1, ...(detail ? { detail } : {}) });
  const rows = [row('Texts', 'Has all', true), row('Looks', 'Is readable', false, 'person | 1.7\nheader'), row('Looks', 'Opens', true)];

  it('stand by what they look at, the ones with a problem first', () => {
    expect(checkGroups(rows, 'en')).toMatchObject([{ name: 'Looks', failed: 1 }, { name: 'Texts', failed: 0 }]);
  });

  it('become a text to put beside a release', () => {
    const words = { title: 'Checks of', ok: 'fine', failed: 'broken', all: 'all', missed: 'not run' };
    const text = checkReport({ version: '1.2.3', at: 0, rows, missed: 0 }, 'tr', words);
    expect(text).toContain('# Checks of 1.2.3\n\n1970-01-01T00:00:00.000Z\n\nall: 3 · fine: 2 · broken: 1\n');
    expect(text).toContain('- **broken** · Is readable (tr): person \\| 1.7 header');
    expect(checkReport({ version: '1.2.3', at: 0, rows, missed: 4 }, 'tr', words)).toContain('broken: 1 · **not run: 4**\n');
  });
});

describe('getting ready for the real thing', () => {
  const api = { apiUrl: 'https://api.acme.test', servers: 1, strangers: 0, versions: [] };
  const bot = { id: 'bot_1', isOn: true, isWebOn: true } as SdkSubject;
  const subject = { pageKeys: [{ id: 'k1', name: 'Site', value: 'wzpk_1', origins: ['https://acme.test'] }], serverKeys: [{ id: 's1', name: 'Shop', hint: 'wzsk_…', scopes: ['bots:ask'] }], visits: null };
  const states = (...args: Parameters<typeof readyPoints>) => Object.fromEntries(readyPoints(...args).map((point) => [point.id, point.state]));

  it('lists what a page needs, in order', () => {
    expect(states({ api, bot, subject }, { page: true, scopes: null }, { pageKeyId: null, secretKey: null })).toEqual({ server: 'ok', address: 'ok', bot: 'ok', web: 'ok', pageKey: 'ok', visit: 'wait' });
    expect(states({ api: { ...api, servers: 0, apiUrl: null }, bot: { ...bot, isOn: false, isWebOn: false }, subject: null }, { page: true, scopes: null }, { pageKeyId: null, secretKey: null })).toEqual({ server: 'todo', address: 'todo', bot: 'todo', web: 'todo', pageKey: 'todo', visit: 'wait' });
    expect(states({ api, bot: null, subject: null }, { page: true, scopes: ['bots:ask'] }, { pageKeyId: null, secretKey: null })).toEqual({ server: 'ok', address: 'ok', bot: 'note' });
  });

  it('knows a secret key that can do what a call needs', () => {
    const needs = (scopes: string[]) => ({ page: false, scopes });
    const none = { pageKeyId: null, secretKey: null };
    expect(states({ api, bot, subject }, needs(['bots:ask']), none).secretKey).toBe('ok');
    expect(states({ api, bot, subject }, needs(['bots:ask', 'slack:send']), none).secretKey).toBe('todo');
    expect(states({ api, bot, subject }, needs(['slack:send']), { pageKeyId: null, secretKey: 'wzsk_x' }).secretKey).toBe('ok');
    expect(fittingKeys(null, [])).toEqual([]);
    expect(openPoints(readyPoints({ api, bot, subject }, needs(['slack:send']), none))).toBe(1);
  });
});

describe('setups', () => {
  it('open again with what is still understood', () => {
    expect(EMPTY_CONTENT).toMatchObject({ settings: {}, design: null, values: {}, operation: null, stage: { page: 'shop', mode: 'light', device: 'desktop', language: null }, target: { page: 'html', server: 'node', session: null, source: 'cdn', pinned: true, manager: 'npm' } });
    expect(readContent({ settings: { title: 'Acme' }, stage: { page: 'moon', mode: 'dark' }, target: { page: 'cobol', manager: 'yarn' }, design: { nothing: 1 } })).toMatchObject({ settings: { title: 'Acme' }, stage: { page: 'shop', mode: 'dark' }, target: { page: 'html', manager: 'yarn' }, design: null });
    expect(readContent('odd')).toEqual(EMPTY_CONTENT);
  });

  it('are the same whatever order the names come back in', () => {
    const left = readContent({ settings: { title: 'Acme', theme: { radius: '4px', text: '#000' } } });
    const right = readContent({ settings: { theme: { text: '#000', radius: '4px' }, title: 'Acme', layout: undefined } });
    expect(isSameContent(left, right)).toBe(true);
    expect(isSameContent(left, { ...right, operation: 'ask' })).toBe(false);
  });

  it('never hold a key, and say what is wrong otherwise', () => {
    const input = { name: ' Shop ', product: 'bots', part: 'chat', content: {} };
    const problems = (value: unknown) => setupInputSchema.safeParse(value).error?.issues.map((issue) => issue.message) ?? [];
    expect(setupInputSchema.parse(input)).toMatchObject({ name: 'Shop', subject: null, version: null, content: EMPTY_CONTENT });
    expect(problems({ ...input, name: ' ' })).toEqual(['sdk.error.name']);
    expect(problems({ ...input, content: { settings: { css: `/* wzsk_${'a'.repeat(32)} */` } } })).toEqual(['sdk.error.secret']);
    expect(problems({ ...input, content: { design: { face: 'x', code: 'x'.repeat(4_100_000) } } })).toEqual(['sdk.error.large']);
    expect(problems({ ...input, version: '../x' })).toHaveLength(1);
  });

  it('have an address that says what is open', () => {
    expect(studioHref('bots', 'chat', { version: '1.2.3', subject: { kind: 'bot', id: 'bot_1' }, technology: 'next' })).toBe('/sdk/bots/chat?v=1.2.3&bot=bot_1&for=next');
    expect(studioHref('bots', 'chat', { setup: 's1' })).toBe('/sdk/bots/chat?setup=s1');
    expect(sectionHref('bots', { version: '1.2.3', subject: { kind: 'bot', id: 'bot_1' } })).toBe('/sdk/bots?v=1.2.3&bot=bot_1');
    expect([sdkHref(), sdkHref('versions', { version: '1.2.3' })]).toEqual(['/sdk', '/sdk/versions?v=1.2.3']);
  });

  it('show the chat on pages and the calls elsewhere', () => {
    expect(manifest.products[0].parts.filter(onPage).map((part) => part.id)).toEqual(['chat', 'own']);
  });
});

describe('the sections', () => {
  it('sort every part into a group, in the order of the version', () => {
    for (const product of manifest.products) {
      const groups = groupsOf(product);
      expect(groups.every((group) => group.name && group.about), product.id).toBe(true);
      expect(groups.flatMap((group) => group.parts.map((part) => part.id)).sort()).toEqual(product.parts.map((part) => part.id).sort());
    }
    expect(groupsOf(manifest.products[0])[0].parts.map((part) => part.id)).toEqual(['chat', 'own', 'sessions']);
  });

  it('lose no part a version sorted into no group, and none twice', () => {
    const [bots] = manifest.products;
    const odd: SdkProduct = { ...bots, groups: [{ id: 'a', name: { en: 'A' }, about: { en: '' }, parts: ['chat', 'chat', 'gone'] }, { id: 'b', name: { en: 'B' }, about: { en: '' }, parts: ['chat'] }] };
    const groups = groupsOf(odd);
    expect(groups.map((group) => [group.id, group.name?.en ?? null])).toEqual([['a', 'A'], ['', null]]);
    expect(groups[0].parts.map((part) => part.id)).toEqual(['chat']);
    expect(groups[1].parts).toHaveLength(bots.parts.length - 1);
  });

  it('open from a version that says less about them', () => {
    const raw = rawManifest() as { products: Record<string, unknown>[] };
    for (const product of raw.products) for (const name of ['groups', 'asks', 'guide', 'icon']) delete product[name];
    const plain = readManifest(raw) as SdkManifest;
    expect(plain.products[0]).toMatchObject({ groups: [], asks: [], guide: '' });
    expect(groupsOf(plain.products[0])).toMatchObject([{ name: null }]);
  });

  it('are known to the tabs and the search before a version is open', () => {
    expect(SHIPPED_SDK.sections).toEqual(manifest.products.map(({ id, icon, name }) => ({ id, icon, name })));
  });

  it('carry signs this console has', () => {
    const icons = manifest.products.flatMap((product) => [product.icon, ...product.parts.map((part) => part.icon)]);
    expect(icons.filter((icon) => !icon || !isIconName(icon))).toEqual([]);
  });
});
