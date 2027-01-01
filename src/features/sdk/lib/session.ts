import type { SdkProduct } from '@/core/sdk/manifest';
import type { LabCall, LabChapter, LabCheck, LabFailure, LabState, LiveChat, News, Order, Showing, ToldRequest } from '@/core/sdk/protocol';
import { HELLO, LAB_PROTOCOLS, bodyOf, chatAddress, passedOn, readNews } from '@/core/sdk/protocol';
import { fillFrame, takePage } from './fill-frame';
import type { SdkScripts } from './load';

export type LogRow = { id: string; at: number } & (
  | { kind: 'event'; name: string; detail: unknown }
  | { kind: 'request'; request: ToldRequest; status: number | null | undefined; ms: number | null; answer: unknown }
  | { kind: 'problem'; message: string }
  | { kind: 'link'; href: string }
);

export type StageProblem = 'silent' | 'newer' | 'broken';

export interface StageView {
  phase: 'starting' | 'ready' | 'failed';
  problem: StageProblem | null;
  /** What the version said about it, when it said something. */
  detail: string;
  version: string;
  pages: string[];
  phones: string[];
  state: LabState | null;
  log: LogRow[];
}

export type CallOutcome = { kind: 'value'; value: unknown } | { kind: 'done'; count: number } | { kind: 'failed'; error: LabFailure } | { kind: 'request'; requests: ToldRequest[] };

const LOG_MAX = 400;
const START_MS = 20_000;
const EMPTY: StageView = { phase: 'starting', problem: null, detail: '', version: '', pages: [], phones: [], state: null, log: [] };

interface Running {
  item: (value: unknown) => void;
  count: number;
  finish: (outcome: CallOutcome) => void;
}

interface CheckFollower {
  begun: (count: number, chapters: LabChapter[]) => void;
  trying?: (index: number) => void;
  checked: (check: LabCheck, index?: number) => void;
}

export type CheckShow = Pick<Extract<Order, { type: 'check' }>, 'speed' | 'language' | 'only'>;

/** One frame in which a version of the SDK runs. It talks to the version over a port, believes nothing it says, and gives it no way out but the chat of the bot that is shown. */
export class LabSession {
  private view: StageView = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly followers = new Set<(name: string, detail: unknown) => void>();
  private port: MessagePort | null = null;
  private waiting: Order[] = [];
  private shown: Showing | null = null;
  private written: Extract<Order, { type: 'letters' }> | null = null;
  private live: LiveChat | null = null;
  private readonly calls = new Map<string, Running>();
  private readonly checks = new Map<string, CheckFollower & { finish: () => void }>();
  private readonly relays = new Map<string, AbortController>();
  private count = 0;

  constructor(private readonly now: () => number = Date.now) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly read = (): StageView => this.view;

  follow(follower: (name: string, detail: unknown) => void): () => void {
    this.followers.add(follower);
    return () => void this.followers.delete(follower);
  }

  /** Starts a version in a frame. What it gives back takes the version down again. */
  attach(frame: HTMLIFrameElement, load: () => Promise<SdkScripts>): () => void {
    const home = frame.ownerDocument.defaultView ?? window;
    const scripts = load();
    let isGone = false;
    let line: MessagePort | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (problem: StageProblem, detail = '') => {
      if (!isGone && this.view.phase !== 'ready') this.update({ phase: 'failed', problem, detail });
    };
    const begin = () => {
      line?.close();
      line = null;
      if (this.port) this.end();
      this.update({ ...EMPTY, log: this.view.log });
      clearTimeout(timer);
      timer = setTimeout(() => fail('silent'), START_MS);
    };
    const boot = (page: unknown) => {
      begin();
      const { port1, port2 } = new MessageChannel();
      line = port1;
      port1.onmessage = ({ data }) => {
        const news = readNews(data);
        if (!news || line !== port1) return;
        if (news.type === 'ready') {
          clearTimeout(timer);
          if (!LAB_PROTOCOLS.includes(news.protocol)) return fail('newer');
          this.port = port1;
          this.update({ phase: 'ready', version: news.version, pages: news.pages, phones: news.phones });
          if (this.written) this.send(this.written);
          if (this.shown) this.send({ type: 'show', showing: this.shown });
          for (const order of this.waiting.splice(0)) this.send(order);
        } else if (news.type === 'problem' && this.view.phase === 'starting') fail('broken', news.message);
        else this.hear(news);
      };
      scripts.then(
        ({ chat, lab }) => line === port1 && frame.contentWindow?.postMessage({ type: 'boot', page, scripts: [chat, lab] }, '*', [port2]),
        (error: unknown) => fail('broken', error instanceof Error ? error.message : String(error)),
      );
    };
    const greet = (event: MessageEvent) => {
      const said = event.data as { type?: unknown; page?: unknown } | null;
      if (event.source !== frame.contentWindow || said?.type !== HELLO) return;
      takePage(frame);
      boot(said.page);
    };
    this.end();
    begin();
    home.addEventListener('message', greet);
    const callOff = fillFrame(frame);
    return () => {
      isGone = true;
      callOff();
      clearTimeout(timer);
      home.removeEventListener('message', greet);
      line?.close();
      line = null;
      this.end();
    };
  }

  show(showing: Showing): void {
    if (JSON.stringify(showing) === JSON.stringify(this.shown)) return;
    this.shown = showing;
    this.live = showing.live ?? null;
    if (this.port) this.send({ type: 'show', showing });
  }

  write(typeface: Omit<Extract<Order, { type: 'letters' }>, 'type'>): void {
    this.written = { type: 'letters', ...typeface };
    if (this.port) this.send(this.written);
  }

  act(act: string, text?: string): void {
    this.order({ type: 'act', act, ...(text === undefined ? {} : { text }) });
  }

  /** Makes a call of the SDK in the simulator. */
  call(call: LabCall, item: (value: unknown) => void = () => undefined): { id: string; outcome: Promise<CallOutcome> } {
    return this.begin({ call, item, isDry: false });
  }

  /** The requests a call would send, as this very version writes them. Nothing is sent. */
  async requestsOf(call: LabCall): Promise<ToldRequest[] | LabFailure> {
    const outcome = await this.begin({ call, item: () => undefined, isDry: true }).outcome;
    if (outcome.kind === 'request') return outcome.requests;
    return outcome.kind === 'failed' ? outcome.error : [];
  }

  stop(id: string): void {
    if (this.port) this.send({ type: 'stop', id });
  }

  /** Lets the version check itself against what its manifest says. */
  check(product: SdkProduct, on: CheckFollower, show: CheckShow = {}): { id: string; done: Promise<void> } {
    const id = this.nextId('k');
    const done = new Promise<void>((resolve) => this.checks.set(id, { ...on, finish: resolve }));
    this.order({ type: 'check', id, product, ...show });
    return { id, done };
  }

  pace(id: string, speed: number | null): void {
    this.order({ type: 'speed', id, speed });
  }

  clear(): void {
    this.update({ log: [] });
  }

  private nextId(kind: string): string {
    this.count += 1;
    return `${kind}${this.count}`;
  }

  private begin({ call, item, isDry }: { call: LabCall; item: (value: unknown) => void; isDry: boolean }): { id: string; outcome: Promise<CallOutcome> } {
    const id = this.nextId('c');
    const outcome = new Promise<CallOutcome>((resolve) => this.calls.set(id, { item, count: 0, finish: resolve }));
    this.order({ type: 'call', id, call, ...(isDry ? { isDry } : {}) });
    return { id, outcome };
  }

  private order(order: Order): void {
    if (this.port) this.send(order);
    else this.waiting.push(order);
  }

  private send(order: Order): void {
    this.port?.postMessage(order);
  }

  private update(change: Partial<StageView>): void {
    this.view = { ...this.view, ...change };
    for (const listener of this.listeners) listener();
  }

  private note(row: LogRow): void {
    this.update({ log: [...this.view.log, row].slice(-LOG_MAX) });
  }

  private hear(news: Exclude<News, { type: 'ready' }>): void {
    const at = this.now();
    switch (news.type) {
      case 'state':
        return this.update({ state: news.state });
      case 'event':
        for (const follower of this.followers) follower(news.name, news.detail);
        return this.note({ id: this.nextId('e'), at, kind: 'event', name: news.name, detail: news.detail });
      case 'request':
        return this.note({ id: news.id, at, kind: 'request', request: news.request, status: undefined, ms: null, answer: undefined });
      case 'requested':
        return this.update({ log: this.view.log.map((row) => (row.id === news.id && row.kind === 'request' ? { ...row, status: news.status, ms: news.ms, answer: news.answer } : row)) });
      case 'problem':
        return this.note({ id: this.nextId('p'), at, kind: 'problem', message: news.message });
      case 'link':
        return this.note({ id: this.nextId('l'), at, kind: 'link', href: news.href });
      case 'result':
        return this.result(news);
      case 'checking':
        return this.checks.get(news.id)?.begun(news.count, news.chapters);
      case 'trying':
        return this.checks.get(news.id)?.trying?.(news.index);
      case 'check':
        return this.checks.get(news.id)?.checked(news.check, news.index);
      case 'checked':
        this.checks.get(news.id)?.finish();
        return void this.checks.delete(news.id);
      case 'relay':
        return void this.relay(news);
      case 'forget':
        this.relays.get(news.id)?.abort();
        return void this.relays.delete(news.id);
    }
  }

  private result(news: Extract<News, { type: 'result' }>): void {
    const running = this.calls.get(news.id);
    if (!running) return;
    if (news.kind === 'item') {
      running.count += 1;
      return running.item(news.value);
    }
    this.calls.delete(news.id);
    if (news.kind === 'failed') running.finish({ kind: 'failed', error: news.error });
    else if (news.kind === 'request') running.finish({ kind: 'request', requests: news.requests });
    else running.finish(news.kind === 'value' ? { kind: 'value', value: news.value } : { kind: 'done', count: running.count });
  }

  /** Carries a request of the chat to the API of the real bot, and nowhere else. */
  private async relay({ id, method, url, headers, body }: Extract<News, { type: 'relay' }>): Promise<void> {
    const address = this.live ? chatAddress(this.live, method, url) : null;
    if (!address) return this.send({ type: 'end', id, error: 'The simulator may reach only the chat of this bot.' });
    const control = new AbortController();
    this.relays.set(id, control);
    const sent = bodyOf(body);
    const passed = passedOn(headers).filter(([name]) => !(sent instanceof FormData) || name.toLowerCase() !== 'content-type');
    try {
      const response = await fetch(address, { method, headers: passed, body: sent, credentials: 'omit', cache: 'no-store', signal: control.signal });
      this.send({ type: 'answer', id, status: response.status, headers: [...response.headers] });
      const reader = response.body?.getReader();
      for (let part = await reader?.read(); reader && part && !part.done; part = await reader.read()) this.send({ type: 'piece', id, bytes: part.value });
      this.send({ type: 'end', id });
    } catch (error) {
      if (!control.signal.aborted) this.send({ type: 'end', id, error: error instanceof Error ? error.message : String(error) });
    } finally {
      this.relays.delete(id);
    }
  }

  private end(): void {
    this.port = null;
    for (const control of this.relays.values()) control.abort();
    this.relays.clear();
    for (const running of this.calls.values()) running.finish({ kind: 'done', count: running.count });
    this.calls.clear();
    for (const checking of this.checks.values()) checking.finish();
    this.checks.clear();
  }
}
