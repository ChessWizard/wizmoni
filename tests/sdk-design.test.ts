import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_PLAN_SHAPE, LOOK_PLAN_SHAPE, PROGRAM_PLAN_SHAPE, START_PLAN_SHAPE, applyLook, cleanFiles, codeContext, codeInstruction, codePlanSchema, jsonSchemaOf, lookContext, lookInstruction, lookPlanSchema, pageTechnology, programContext, programInstruction, programPlanSchema, serverTechnology, sessionServer, startContext, startInstruction, startPlanSchema } from '@/core/sdk/design';
import { PAGE_TECHNOLOGIES, SERVER_TECHNOLOGIES } from '@/core/sdk/integrate';
import { ALLOW, LAB_PAGE, SANDBOX, bodyOf, chatAddress, passedOn, readNews } from '@/core/sdk/protocol';
import { readAnswer, sendReally } from '@/features/sdk/lib/real-call';
import { chat, manifest, own, serverPart } from './helpers/sdk';

const set = (rows: Record<string, string>, clear: string[] = []) => ({ set: Object.entries(rows).map(([name, value]) => ({ name, value })), clear });

describe('what Claude is told', () => {
  it('names every option, color, text and place of this version, without the connection', () => {
    const context = lookContext({ part: chat, settings: {}, technology: 'html', bot: null });
    for (const { name } of chat.options) expect(context.includes(`\n- ${name}: `), name).toBe(!chat.connection.includes(name));
    for (const { name } of chat.theme.tokens) expect(context, name).toContain(`- theme.${name}: `);
    for (const name of Object.keys(chat.texts.languages[0].texts)) expect(context, name).toContain(`- texts.${name}: `);
    for (const { name } of chat.slots) expect(context, name).toContain(`- slots.${name}: `);
    expect(context).toContain('Counts only while layout is bubble or popup or sidebar.');
    expect(context).not.toContain('<bot>');
  });

  it('says where a picture may come from, and what a set of choices looks like', () => {
    const asked = (attached?: string[]) => lookContext({ part: chat, settings: { avatarUrl: 'picture:abcdefghijklmnopqrstuvwx.gif' }, technology: 'html', bot: null, attached });
    expect(asked()).toContain('<pictures>');
    expect(asked()).toContain('one complete <svg> element');
    expect(asked()).not.toContain('came with the request:');
    expect(asked(['logo.gif', 'Our shop.png'])).toContain('attachment:1 (logo.gif), attachment:2 (Our shop.png)');
    expect(asked()).toMatch(/\n- hide: .*JSON array with any of /);
    expect(asked()).toMatch(/\n- position: .*such as 72% 40%/);
    const old = { ...chat, options: chat.options.filter((option) => option.kind !== 'picture') };
    expect(lookContext({ part: old, settings: {}, technology: 'html', bot: null })).not.toContain('<pictures>');
  });

  it('names everything code of your own can use, and every call of a server', () => {
    const code = codeContext({ part: own, code: 'x', css: 'y', technology: 'html', bot: null });
    for (const { name } of [...own.state, ...own.methods]) expect(code, name).toContain(name);
    const parts = manifest.products[0].parts.flatMap((part) => (part.kind === 'server' ? [part] : []));
    const program = programContext({ parts, open: 'slack', files: [], technology: 'python', module: '@wizmoni/sdk', bot: null });
    for (const { call, http } of parts.flatMap((part) => part.operations)) {
      expect(program, call).toContain(`.${call}(`);
      expect(program, call).toContain(`${http.method} ${http.path}`);
    }
    expect(program).toContain(serverPart('slack').snippets[0].code.split('\n')[0]);
    expect(program).not.toContain(serverPart('meet').snippets[0]?.code ?? 'no such text');
  });

  it('offers only what the console can write', () => {
    for (const technology of PAGE_TECHNOLOGIES) expect([lookInstruction(), codeInstruction(), startInstruction()].every((text) => text.includes(technology)), technology).toBe(true);
    for (const technology of SERVER_TECHNOLOGIES) expect(programInstruction(), technology).toContain(technology);
    expect(startContext({ parts: [{ id: 'bots/chat', kind: 'widget', name: 'Chat', about: 'On your site.' }], bots: [] })).toBe('<parts>\n- bots/chat: Chat. On your site. (a finished look with settings)\n</parts>');
  });

  it('asks for the shape it reads', () => {
    for (const [schema, shape] of [[lookPlanSchema, LOOK_PLAN_SHAPE], [codePlanSchema, CODE_PLAN_SHAPE], [programPlanSchema, PROGRAM_PLAN_SHAPE], [startPlanSchema, START_PLAN_SHAPE]] as const) {
      const { properties = {}, required = [] } = JSON.parse(jsonSchemaOf(schema)) as { properties?: Record<string, unknown>; required?: string[] };
      expect(Object.keys(properties).sort()).toEqual([...required].sort());
      for (const name of required) expect(shape, name).toContain(`"${name}"`);
    }
  });
});

describe('a plan for the chat', () => {
  it('sets, changes and clears by name, each value in its own kind', () => {
    const before = { title: 'Acme', open: true, theme: { radius: '4px', text: '#111' }, texts: { send: 'Go' } };
    const { settings, unknown } = applyLook(chat, before, set({ accent: '#0f766e', sound: 'true', resumeHours: '48', starters: '["Where is it?", "Hours"]', teaser: 'off', 'theme.radius': '16px', 'texts.write': 'Ask us', 'slots.header': '<b>Acme</b>' }, ['open', 'theme.text']));
    expect(settings).toEqual({ title: 'Acme', accent: '#0f766e', sound: true, resumeHours: 48, starters: ['Where is it?', 'Hours'], teaser: false, theme: { radius: '16px' }, texts: { send: 'Go', write: 'Ask us' }, slots: { header: '<b>Acme</b>' } });
    expect(unknown).toEqual([]);
  });

  it('puts the chat anywhere, with a picture of its own', () => {
    const { settings, unknown } = applyLook(chat, { hide: ['menu'] }, set({ position: '10% 90%', draggable: 'true', snap: 'side', avatarUrl: 'picture:abcdefghijklmnopqrstuvwx.svg', avatarShape: 'free', hide: '["size", "sparkle"]', pages: '["/help/*"]' }));
    expect(settings).toEqual({ position: '10% 90%', draggable: true, snap: 'side', avatarUrl: 'picture:abcdefghijklmnopqrstuvwx.svg', avatarShape: 'free', hide: ['size'], pages: ['/help/*'] });
    expect(unknown).toEqual([]);
    expect(applyLook(chat, {}, set({ position: 'top left', avatarUrl: '<svg></svg>', hide: 'the menu' })).unknown).toEqual(['position', 'avatarUrl', 'hide']);
  });

  it('reads a list that is no JSON', () => {
    expect(applyLook(chat, {}, set({ starters: 'Where is it?\nHours' })).settings).toEqual({ starters: ['Where is it?', 'Hours'] });
    expect(applyLook(chat, {}, set({ starters: 'Where is it? | Hours' })).settings).toEqual({ starters: ['Where is it?', 'Hours'] });
  });

  it('says what this version has no setting for, and never touches the connection', () => {
    const { settings, unknown } = applyLook(chat, { title: 'Acme' }, set({ sparkle: 'yes', layout: 'floating', 'theme.glow': '1px', 'texts.nothing': 'x', bot: 'other', apiUrl: 'https://evil.test', preset: 'candy' }, ['wings']));
    expect(settings).toEqual({ title: 'Acme', preset: 'candy' });
    expect(unknown).toEqual(['wings', 'sparkle', 'layout', 'theme.glow', 'texts.nothing', 'bot', 'apiUrl']);
  });

  it('names a technology only when it is one', () => {
    expect([pageTechnology(' Next ', 'html'), pageTechnology('cobol', 'html'), serverTechnology('GO', 'node'), serverTechnology('', 'node'), sessionServer('fastapi'), sessionServer('')]).toEqual(['next', 'html', 'go', 'node', 'fastapi', null]);
  });

  it('writes files into one folder only, each once', () => {
    const file = (path: string, content = 'x') => ({ path, about: '', content });
    const kept = cleanFiles([file('./src/a.ts'), file('src/a.ts'), file('.env.example'), file('/etc/passwd'), file('../up.ts'), file('src/../../up.ts'), file('~/x'), file('C:\\x'), file('empty.ts', '  '), file('a\0b'), file('src/..hidden/ok.ts')]);
    expect(kept.map((row) => row.path)).toEqual(['src/a.ts', '.env.example', 'src/..hidden/ok.ts']);
    expect(cleanFiles(Array.from({ length: 60 }, (_, index) => file(`f${index}.ts`)))).toHaveLength(40);
  });
});

describe('the page a version runs in', () => {
  it('has no origin, reaches no address and knows nothing of the console', () => {
    expect(SANDBOX).not.toContain('allow-same-origin');
    expect(SANDBOX).not.toContain('allow-top-navigation');
    expect(SANDBOX).not.toContain('allow-popups');
    for (const rule of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'"]) expect(LAB_PAGE).toContain(rule);
    expect(LAB_PAGE).not.toContain('unsafe-eval');
    expect(ALLOW).not.toMatch(/camera|microphone|geolocation/);
  });

  it('is only believed when it says something it can say', () => {
    expect(readNews({ type: 'state', state: { isOpen: true, unread: 'many', phase: 'ready' } })).toMatchObject({ state: { isOpen: true, unread: 0, phase: 'ready', messages: null } });
    expect(readNews({ type: 'result', id: 'a', kind: 'failed', error: { message: 'no' } })).toMatchObject({ kind: 'failed' });
    for (const odd of [null, 'ready', { type: 'boom' }, { type: 'relay', id: 'a', method: 'GET', url: 'x'.repeat(9_000), headers: [] }, { type: 'request', id: 'a', request: { method: 'GET' } }]) expect(readNews(odd)).toBeNull();
  });
});

describe('a real bot in the simulator', () => {
  const live = { apiUrl: 'https://api.acme.test/chat-api', bot: 'bot_1' };
  const address = (method: string, url: string) => chatAddress(live, method, url)?.pathname ?? null;

  it('reaches the chat of this one bot and nothing else', () => {
    const home = 'https://api.acme.test/chat-api/v1';
    expect(address('GET', `${home}/chat/bot_1/config`)).toBe('/chat-api/v1/chat/bot_1/config');
    expect(address('POST', `${home}/chat/bot_1/sessions`)).toBe('/chat-api/v1/chat/bot_1/sessions');
    expect(address('GET', `${home}/chat/conversations/c1/events?after=2`)).toBe('/chat-api/v1/chat/conversations/c1/events');
    for (const url of [`${home}/chat/bot_2/config`, `${home}/chat/bot_1/other`, `${home}/bots/bot_1`, `${home}/chat/../bots/bot_1`, 'https://api.acme.test/v1/chat/bot_1/config', 'https://evil.test/chat-api/v1/chat/bot_1/config', 'https://me:pw@api.acme.test/chat-api/v1/chat/session', '/v1/chat/session', 'nonsense', `${home}/chat/%E0%A4%A/config`]) expect(address('GET', url), url).toBeNull();
    expect(address('PUT', `${home}/chat/session`)).toBeNull();
  });

  it('sends the headers a page may send, and forms piece by piece', () => {
    expect(passedOn([['Authorization', 'Bearer x'], ['cookie', 'a=b'], ['X-Wizmoni-Key', 'k'], ['host', 'evil'], ['content-type', 'text/plain']])).toEqual([['Authorization', 'Bearer x'], ['X-Wizmoni-Key', 'k'], ['content-type', 'text/plain']]);
    expect([bodyOf('{"a":1}'), bodyOf(undefined), bodyOf({ a: 1 })]).toEqual(['{"a":1}', undefined, undefined]);
    const form = bodyOf([['text', 'Hi'], ['file', new File(['x'], 'a.txt')], ['photo', new Blob(['y'])], ['odd', 7], 'odd', [1, 2]]) as FormData;
    expect([...form.keys()]).toEqual(['text', 'file', 'photo']);
    expect((form.get('file') as File).name).toBe('a.txt');
  });
});

describe('the answer of a real call', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is read as one value, as events or line by line', () => {
    expect([readAnswer(''), readAnswer('{"a":1}'), readAnswer('plain words')]).toEqual([null, { a: 1 }, 'plain words']);
    expect(readAnswer('event: delta\ndata: {"text":"Hi"}\n\n: ping\n\ndata: {"done":\ndata: true}\n\n')).toEqual([{ text: 'Hi' }, { done: true }]);
    expect(readAnswer('{"type":"conversation"}\n{"type":"done"}\n')).toEqual([{ type: 'conversation' }, { type: 'done' }]);
  });

  const request = { method: 'POST', path: '/v1/bots/bot_1/ask', body: { question: 'Hi' }, headers: {} };

  it('comes in pieces, words of several bytes whole', async () => {
    const bytes = new TextEncoder().encode('Günaydın');
    const asked: unknown[] = [];
    vi.stubGlobal('fetch', async (address: string, init: RequestInit) => {
      asked.push([address, JSON.parse(String(init.body))]);
      return new Response(new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(bytes.slice(0, 2)); stream.enqueue(bytes.slice(2)); stream.close(); } }), { status: 201, headers: { 'x-request-id': 'req_1' } });
    });
    const seen: unknown[] = [];
    expect(await sendReally({ bot: 'bot_1', request, signal: new AbortController().signal, onAnswer: (answer) => seen.push(answer), onText: (text) => seen.push(text) })).toBeNull();
    expect(seen[0]).toEqual({ status: 201, requestId: 'req_1' });
    expect(seen.slice(1).join('')).toBe('Günaydın');
    expect(asked).toEqual([['/api/sdk/relay', { bot: 'bot_1', method: 'POST', path: '/v1/bots/bot_1/ask', body: { question: 'Hi' } }]]);
  });

  it('says when the console did not let it through', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ refused: 'sdk.error.scope' }, { status: 403, headers: { 'x-wizmoni-refused': '1' } }));
    expect(await sendReally({ bot: 'bot_1', request, signal: new AbortController().signal, onAnswer: () => undefined, onText: () => undefined })).toEqual({ refused: 'sdk.error.scope' });
  });
});
