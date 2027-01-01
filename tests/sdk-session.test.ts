import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LabCall, Order, Showing } from '@/core/sdk/protocol';
import { HELLO, LAB_PAGE } from '@/core/sdk/protocol';
import type { SdkProduct } from '@/core/sdk/manifest';
import { LabSession } from '@/features/sdk/lib/session';

const READY = { type: 'ready', protocol: 1, version: '1.2.3', products: { bots: ['chat'] }, pages: ['shop'] };
const SHOWING: Showing = { product: 'bots', part: 'chat', language: 'en', page: { kind: 'shop', mode: 'light' }, settings: { title: 'Acme' } };
const LIVE = { apiUrl: 'https://api.example.com', bot: 'b1', publishableKey: 'wzpk_1' };
const CALL: LabCall = { on: 'bot', path: 'ask', args: ['Hello'], gives: 'value' };

function stage({ first = READY as unknown, load = async () => ({ chat: 'chat()', lab: 'lab()' }), heard: answered = (_: unknown): unknown => undefined } = {}) {
  const home = new EventTarget();
  const orders: Order[] = [];
  const booted: unknown[] = [];
  let port: MessagePort | null = null;
  const inside = {
    postMessage(data: { scripts: string[] }, _to: string, [given]: MessagePort[]) {
      booted.push(data.scripts);
      answered(data);
      port = given;
      given.onmessage = (event: MessageEvent<Order>) => void orders.push(event.data);
      if (first) given.postMessage(first);
    },
  };
  const pages: string[] = [];
  const frame = Object.assign(new EventTarget(), { ownerDocument: { defaultView: home }, contentWindow: inside });
  Object.defineProperty(frame, 'srcdoc', { set: (page: string) => pages.push(page) });
  const session = new LabSession(() => 1000);
  const leave = session.attach(frame as unknown as HTMLIFrameElement, load);
  const greet = (source: unknown = inside, data: unknown = { type: HELLO }) => home.dispatchEvent(Object.assign(new Event('message'), { source, data }));
  const say = (news: unknown) => port?.postMessage(news);
  const heard = <T extends Order['type']>(type: T) => vi.waitFor(() => {
    const found = orders.filter((order): order is Extract<Order, { type: T }> => order.type === type).at(-1);
    if (!found) throw new Error(`no ${type}`);
    return found;
  });
  const ready = async () => {
    greet();
    await vi.waitFor(() => expect(session.read().phase).toBe('ready'));
  };
  opened.push(() => {
    leave();
    port?.close();
  });
  return { session, frame: frame as unknown as HTMLIFrameElement, pages, orders, booted, greet, say, heard, ready, leave };
}

const opened: (() => void)[] = [];
afterEach(() => {
  for (const close of opened.splice(0)) close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the frame a version of the SDK runs in', () => {
  it('gets its scripts only after it asked, and then what is to be shown', async () => {
    const { session, pages, booted, greet, heard, ready, orders } = stage();
    expect(pages).toEqual([LAB_PAGE]);
    session.show(SHOWING);
    session.act('open');
    greet({}, { type: HELLO });
    greet(undefined, { type: 'something' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(booted).toEqual([]);
    await ready();
    expect(booted).toEqual([['chat()', 'lab()']]);
    expect((await heard('act')).act).toBe('open');
    expect(orders.map((order) => order.type)).toEqual(['show', 'act']);
    expect(session.read()).toMatchObject({ version: '1.2.3', pages: ['shop'], problem: null });
  });

  it('starts again when the frame got a fresh page before the first one was ready', async () => {
    const { session, booted, greet, heard, ready, orders } = stage();
    session.show(SHOWING);
    session.act('open');
    greet();
    greet();
    await ready();
    expect(booted.at(-1)).toEqual(['chat()', 'lab()']);
    expect((await heard('show')).showing).toEqual(SHOWING);
    await heard('act');
    expect(orders.map((order) => order.type)).toEqual(['show', 'act']);
  });

  it('never puts a page in the place of one that is still loading, for Chrome would not draw it', async () => {
    const { session, frame, pages, leave, greet, booted } = stage();
    const load = async () => ({ chat: 'other chat()', lab: 'other lab()' });
    const arrived = () => frame.dispatchEvent(new Event('load'));
    leave();
    const leaveAgain = session.attach(frame, load);
    expect(pages).toHaveLength(1);
    greet();
    await vi.waitFor(() => expect(booted).toEqual([['other chat()', 'other lab()']]));
    leaveAgain();
    session.attach(frame, load)();
    const last = session.attach(frame, load);
    expect(pages).toHaveLength(1);
    arrived();
    expect(pages).toHaveLength(2);
    arrived();
    last();
    opened.push(session.attach(frame, load));
    expect(pages).toHaveLength(3);
  });

  it('answers each page by the name it gave itself, and a page takes no answer that was meant for another', async () => {
    const answers: unknown[] = [];
    const { session, greet } = stage({ heard: (answer) => answers.push(answer) });
    greet(undefined, { type: HELLO, page: 'first' });
    greet(undefined, { type: HELLO, page: 'second' });
    await vi.waitFor(() => expect(session.read().phase).toBe('ready'));
    expect(answers).toMatchObject([{ type: 'boot', page: 'second' }]);
    const script = /<script>([\s\S]*)<\/script>/.exec(LAB_PAGE)?.[1] ?? '';
    const home = new EventTarget();
    const said: { type: string; page: string }[] = [];
    const parent = { postMessage: (data: { type: string; page: string }) => said.push(data) };
    const begun: unknown[] = [];
    const inside = { parent, addEventListener: home.addEventListener.bind(home), removeEventListener: home.removeEventListener.bind(home), document: { createElement: () => ({}), head: { append: () => undefined } }, window: { WizmoniLab: { start: (port: unknown) => begun.push(port) } } };
    runInNewContext(script, inside);
    expect(said).toMatchObject([{ type: HELLO }]);
    const boot = (page: string, port: string, source: unknown = parent) => home.dispatchEvent(Object.assign(new Event('message'), { source, data: { type: 'boot', page, scripts: ['chat()'] }, ports: [port] }));
    boot('another', 'line of another page');
    boot(said[0].page, 'line of a stranger', {});
    expect(begun).toEqual([]);
    boot(said[0].page, 'own line');
    boot(said[0].page, 'own line again');
    expect(begun).toEqual(['own line']);
  });

  it('starts again when its page is replaced while it runs, and lets go of what was running', async () => {
    const { session, greet, ready, orders } = stage();
    await ready();
    session.show(SHOWING);
    const { outcome } = session.call(CALL);
    await vi.waitFor(() => expect(orders.map((order) => order.type)).toEqual(['show', 'call']));
    greet();
    expect(session.read().phase).toBe('starting');
    expect(await outcome).toEqual({ kind: 'done', count: 0 });
    await vi.waitFor(() => expect(session.read().phase).toBe('ready'));
    await vi.waitFor(() => expect(orders.map((order) => order.type)).toEqual(['show', 'call', 'show']));
  });

  it('is told only what has changed', async () => {
    const { session, ready, heard, orders } = stage();
    await ready();
    session.show(SHOWING);
    session.show({ ...SHOWING, settings: { ...SHOWING.settings } });
    session.show({ ...SHOWING, settings: { title: 'Ours' } });
    session.act('open');
    await heard('act');
    expect(orders.filter((order) => order.type === 'show')).toHaveLength(2);
  });

  it('hears which phones a version draws, and none from one that knows no phones', async () => {
    const older = stage();
    await older.ready();
    expect(older.session.read().phones).toEqual([]);
    const newer = stage({ first: { ...READY, phones: ['plain', 'iphone'] } });
    await newer.ready();
    expect(newer.session.read().phones).toEqual(['plain', 'iphone']);
    const odd = stage({ first: { ...READY, phones: 'iphone' } });
    await odd.ready();
    expect(odd.session.read()).toMatchObject({ phase: 'ready', phones: [] });
  });

  it('writes in the typeface of the console, also when that was read before the frame was ready', async () => {
    const { session, ready, heard, orders } = stage();
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    session.write({ family: '"Plex", sans-serif', letters: [{ family: 'Plex', weight: '400', range: 'U+0-FF', bytes }] });
    session.show(SHOWING);
    await ready();
    expect(await heard('letters')).toMatchObject({ family: '"Plex", sans-serif', letters: [{ family: 'Plex', weight: '400' }] });
    await heard('show');
    expect(orders.map((order) => order.type)).toEqual(['letters', 'show']);
    session.write({ family: 'Georgia', letters: [] });
    await vi.waitFor(() => expect(orders.filter((order) => order.type === 'letters')).toHaveLength(2));
  });

  it('says so when a version needs a newer console, cannot start, or stays silent', async () => {
    const newer = stage({ first: { ...READY, protocol: 99 } });
    newer.greet();
    await vi.waitFor(() => expect(newer.session.read()).toMatchObject({ phase: 'failed', problem: 'newer' }));
    const broken = stage({ first: { type: 'problem', message: 'lab is not defined' } });
    broken.greet();
    await vi.waitFor(() => expect(broken.session.read()).toMatchObject({ phase: 'failed', problem: 'broken', detail: 'lab is not defined' }));
    const lost = stage({ load: () => Promise.reject(new Error('no network')) });
    lost.greet();
    await vi.waitFor(() => expect(lost.session.read()).toMatchObject({ phase: 'failed', problem: 'broken', detail: 'no network' }));
    vi.useFakeTimers();
    const silent = stage({ first: null });
    vi.advanceTimersByTime(20_001);
    expect(silent.session.read()).toMatchObject({ phase: 'failed', problem: 'silent' });
  });

  it('keeps what happened, and lays the answer to a request beside it', async () => {
    const { session, say, ready } = stage();
    await ready();
    say({ type: 'request', id: 'q1', request: { method: 'GET', path: '/v1/x', body: null, headers: {} } });
    say({ type: 'event', name: 'open', detail: null });
    say({ type: 'nonsense', id: 1 });
    say({ type: 'requested', id: 'q1', status: 200, ms: 12, answer: { ok: true } });
    say({ type: 'link', href: 'https://example.com' });
    say({ type: 'state', state: { isOpen: true, phase: 'ready', activity: null, unread: 0, messages: 2, status: 'active', signedIn: false, problem: null } });
    await vi.waitFor(() => expect(session.read().state?.isOpen).toBe(true));
    expect(session.read().log).toMatchObject([{ kind: 'request', status: 200, ms: 12, answer: { ok: true } }, { kind: 'event', name: 'open' }, { kind: 'link', href: 'https://example.com' }]);
    session.clear();
    expect(session.read().log).toEqual([]);
  });
});

describe('calls in the simulator', () => {
  it('gives one value, several, or what went wrong', async () => {
    const { session, say, ready, heard } = stage();
    await ready();
    const one = session.call(CALL);
    await heard('call');
    say({ type: 'result', id: one.id, kind: 'value', value: { text: 'Hi' } });
    expect(await one.outcome).toEqual({ kind: 'value', value: { text: 'Hi' } });
    const items: unknown[] = [];
    const many = session.call({ ...CALL, gives: 'list' }, (item) => items.push(item));
    say({ type: 'result', id: many.id, kind: 'item', value: 1 });
    say({ type: 'result', id: many.id, kind: 'item', value: 2 });
    say({ type: 'result', id: many.id, kind: 'done' });
    expect(await many.outcome).toEqual({ kind: 'done', count: 2 });
    expect(items).toEqual([1, 2]);
    const bad = session.call(CALL);
    say({ type: 'result', id: bad.id, kind: 'failed', error: { message: 'No', code: 'not_found', status: 404 } });
    expect(await bad.outcome).toEqual({ kind: 'failed', error: { message: 'No', code: 'not_found', status: 404 } });
  });

  it('asks for the requests of a call without sending them', async () => {
    const { session, say, ready, heard } = stage();
    await ready();
    const asked = session.requestsOf(CALL);
    const order = await heard('call');
    expect(order.isDry).toBe(true);
    const request = { method: 'POST', path: '/v1/bots/b1/ask', body: { message: 'Hello' }, headers: {} };
    say({ type: 'result', id: order.id, kind: 'request', requests: [request] });
    expect(await asked).toEqual([request]);
  });

  it('ends what is still running when the frame goes away', async () => {
    const { session, ready, leave } = stage();
    await ready();
    const running = session.call(CALL);
    const checks = session.check({ id: 'bots' } as SdkProduct, { begun: () => undefined, checked: () => undefined });
    leave();
    expect(await running.outcome).toEqual({ kind: 'done', count: 0 });
    await checks.done;
  });

  it('hands on the checks a version makes of itself', async () => {
    const { session, say, ready, heard } = stage();
    await ready();
    const seen: unknown[] = [];
    const checks = session.check({ id: 'bots' } as SdkProduct, { begun: (count) => seen.push(count), checked: (check) => seen.push(check.ok) });
    await heard('check');
    say({ type: 'checking', id: checks.id, count: 2 });
    say({ type: 'check', id: checks.id, check: { group: { en: 'A' }, name: { en: 'one' }, ok: true, ms: 1 } });
    say({ type: 'check', id: checks.id, check: { group: { en: 'A' }, name: { en: 'two' }, ok: false, detail: 'why', ms: 1 } });
    say({ type: 'checked', id: checks.id });
    await checks.done;
    expect(seen).toEqual([2, true, false]);
  });

  it('lets somebody watch a check: chapter by chapter, slower, standing still, or straight to its end', async () => {
    const { session, say, ready, heard } = stage();
    await ready();
    const seen: unknown[] = [];
    const chapters = [{ name: { en: 'Layouts' }, about: { en: 'How it stands' }, checks: [{ name: { en: 'Corner' } }] }];
    const checks = session.check({ id: 'bots' } as SdkProduct, { begun: (count, told) => seen.push(count, told), trying: (index) => seen.push(index), checked: (check, index) => seen.push([check.ok, index]) }, { speed: 1, language: 'tr', only: [4] });
    expect(await heard('check')).toEqual({ type: 'check', id: checks.id, product: { id: 'bots' }, speed: 1, language: 'tr', only: [4] });
    say({ type: 'checking', id: checks.id, count: 1, chapters });
    say({ type: 'trying', id: checks.id, index: 4 });
    say({ type: 'trying', id: checks.id, index: -1 });
    say({ type: 'check', id: checks.id, index: 4, check: { group: { en: 'Layouts' }, name: { en: 'Corner' }, ok: true, ms: 1 } });
    for (const speed of [0, 2, null]) {
      session.pace(checks.id, speed);
      await vi.waitFor(async () => expect((await heard('speed')).speed).toBe(speed));
    }
    say({ type: 'checked', id: checks.id });
    await checks.done;
    expect(seen).toEqual([1, chapters, 4, [true, 4]]);
  });
});

describe('the way out to a real bot', () => {
  it('carries a request of the chat to the API and its answer back', async () => {
    const fetched = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetched);
    const { session, say, ready, heard, orders } = stage();
    await ready();
    session.show({ ...SHOWING, live: LIVE });
    say({ type: 'relay', id: 'r1', method: 'POST', url: 'https://api.example.com/v1/chat/messages', headers: [['x-wizmoni-key', 'wzpk_1'], ['cookie', 'a=b'], ['content-type', 'application/json']], body: '{"text":"Hi"}' });
    await heard('end');
    expect(fetched).toHaveBeenCalledTimes(1);
    const [address, init] = fetched.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(address)).toBe('https://api.example.com/v1/chat/messages');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', body: '{"text":"Hi"}', headers: [['x-wizmoni-key', 'wzpk_1'], ['content-type', 'application/json']] });
    expect(orders.filter((order) => order.type === 'answer')).toMatchObject([{ id: 'r1', status: 200 }]);
    const pieces = orders.filter((order): order is Extract<Order, { type: 'piece' }> => order.type === 'piece').map(({ bytes }) => new TextDecoder().decode(bytes));
    expect(pieces.join('')).toBe('{"ok":true}');
  });

  it('reaches nothing else, and nothing at all while no real bot is shown', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { session, say, ready, orders } = stage();
    await ready();
    session.show(SHOWING);
    say({ type: 'relay', id: 'r1', method: 'GET', url: 'https://api.example.com/v1/chat/b1/config', headers: [] });
    await vi.waitFor(() => expect(orders.filter((order) => order.type === 'end')).toHaveLength(1));
    session.show({ ...SHOWING, live: LIVE });
    for (const [index, url] of ['https://evil.example.com/v1/chat/b1/config', 'https://api.example.com/v1/bots', 'https://api.example.com/v1/chat/b2/config', 'javascript:alert(1)'].entries()) say({ type: 'relay', id: `x${index}`, method: 'GET', url, headers: [] });
    await vi.waitFor(() => expect(orders.filter((order) => order.type === 'end')).toHaveLength(5));
    expect(orders.filter((order): order is Extract<Order, { type: 'end' }> => order.type === 'end').every(({ error }) => Boolean(error))).toBe(true);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('stops a request the chat no longer wants', async () => {
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal('fetch', (_: URL, init: RequestInit) => new Promise((_resolve, reject) => {
      signal = init.signal;
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const { session, say, ready, orders } = stage();
    await ready();
    session.show({ ...SHOWING, live: LIVE });
    say({ type: 'relay', id: 'r1', method: 'GET', url: 'https://api.example.com/v1/chat/b1/config', headers: [] });
    await vi.waitFor(() => expect(signal).toBeTruthy());
    say({ type: 'forget', id: 'r1' });
    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(orders.some((order) => order.type === 'end')).toBe(false);
  });
});
