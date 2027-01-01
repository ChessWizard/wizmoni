import { Duplex } from 'node:stream';
import type { RemoteState } from '@/core/remote/model';
import { FRAME, WINDOW, readState, readableAddress, remoteTarget } from '@/core/remote/model';
import type { RemoteCaller, RemotePurpose } from './context';
import { callerOf, remoteContext } from './context';
import type { Frame } from './wire';
import { decodeFrames, decodeRecords, encodeFrame, encodeRecord, seal, unseal } from './wire';

const CHUNK = 64 * 1024;
const RECORD_LIMIT = 256 * 1024;
const PULL_LIMIT = 1024 * 1024;
const QUEUE_LIMIT = 4 * 1024 * 1024;
const HOLD_MS = 25_000;
const LOST_AFTER_MS = 75_000;
const UNPROVEN_MS = 30_000;
const UNPROVEN_MAX = 3;
const ACCEPT_MS = 20_000;
const MAX_CHANNELS = 90;
const READ_LIMIT = 256 * 1024 * 1024;
const NOTHING = Buffer.alloc(0);

export class RemoteError extends Error {
  constructor(
    readonly reason: 'away' | 'refused' | 'lost',
    message: string,
  ) {
    super(message);
    this.name = 'RemoteError';
  }

  get code(): string {
    return `REMOTE_${this.reason.toUpperCase()}`;
  }
}

function size32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value, 0);
  return out;
}

export class RemoteSocket extends Duplex {
  readonly connecting = false;
  pending = true;
  remoteAddress = '';
  remotePort = 0;
  timeout = 0;
  bytesRead = 0;
  bytesWritten = 0;
  private session: RemoteSession | null = null;
  private stream = 0;
  private credit = WINDOW;
  private returned = 0;
  private resume_: (() => void) | null = null;
  private over = false;
  private heard = false;
  private limit = READ_LIMIT;
  private idle: NodeJS.Timeout | null = null;
  private patience: NodeJS.Timeout | null = null;
  private held = true;
  private opening = false;

  constructor() {
    super({ allowHalfOpen: false });
  }

  get readyState(): string {
    if (this.opening) return 'opening';
    if (this.destroyed || this.pending) return 'closed';
    return this.writable ? (this.readable ? 'open' : 'writeOnly') : 'readOnly';
  }

  connect(port: number, host: string): this {
    this.remoteAddress = host;
    this.remotePort = port;
    this.opening = true;
    this.pending = true;
    const target = remoteTarget(host);
    const session = target ? sessionForKey(target.key) : null;
    if (!target || !session) {
      queueMicrotask(() => this.destroy(new RemoteError('away', 'The agent on the customer’s server is not connected.')));
      return this;
    }
    const { by, purpose, projectId } = remoteContext();
    if (projectId !== null && projectId !== session.link.projectId) {
      queueMicrotask(() => this.destroy(new RemoteError('refused', 'This server belongs to another project.')));
      return this;
    }
    if (!session.link.confirmed) {
      queueMicrotask(() => this.destroy(new RemoteError('away', 'The check code of this server is not confirmed yet.')));
      return this;
    }
    if (purpose === 'export') this.limit = Number.POSITIVE_INFINITY;
    this.patience = setTimeout(() => this.destroy(new RemoteError('lost', `No answer from ${readableAddress(host)}:${port} through the agent.`)), ACCEPT_MS);
    void callerOf(by).then((caller) => this.begin(session, { service: target.service, port, by: caller, purpose }));
    return this;
  }

  private begin(session: RemoteSession, request: OpenRequest): void {
    if (this.destroyed) return;
    try {
      this.stream = session.open(this, request);
      this.session = session;
      this.wake();
    } catch (error) {
      this.destroy(error as Error);
    }
  }

  accepted(): void {
    if (!this.opening) return;
    if (this.patience) clearTimeout(this.patience);
    this.patience = null;
    this.opening = false;
    this.pending = false;
    this.stir();
    this.emit('connect');
    this.emit('ready');
  }

  granted(bytes: number): void {
    this.credit += bytes;
    this.wake();
  }

  wake(): void {
    const next = this.resume_;
    this.resume_ = null;
    next?.();
  }

  hears(data: Buffer): void {
    this.accepted();
    this.bytesRead += data.length;
    this.stir();
    if (this.bytesRead > this.limit) this.destroy(new RemoteError('refused', 'The answer from the customer’s server is too large.'));
    else if (this.bytesRead - this.returned > WINDOW * 2) this.destroy(new RemoteError('refused', 'The customer’s server sent more than it may.'));
    else this.push(data);
  }

  hearsEnd(): void {
    this.heard = true;
    this.push(null);
  }

  cut(message: string, reason: 'refused' | 'lost' = 'refused'): void {
    this.over = true;
    if (message) this.destroy(new RemoteError(reason, message));
    else if (this.heard) {
      this.wake();
      this.end();
    } else if (this.opening) this.destroy(new RemoteError('lost', 'The customer’s server closed the connection.'));
    else {
      this.push(null);
      this.wake();
      this.end();
    }
  }

  setTimeout(ms: number, listener?: () => void): this {
    this.timeout = ms;
    if (listener) {
      if (ms) this.once('timeout', listener);
      else this.off('timeout', listener);
    }
    this.stir();
    return this;
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }

  address(): Record<string, never> {
    return {};
  }

  ref(): this {
    this.held = true;
    this.idle?.ref();
    return this;
  }

  unref(): this {
    this.held = false;
    this.idle?.unref();
    return this;
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.bytesWritten += chunk.length;
    this.stir();
    this.pump(chunk, done);
  }

  override _final(done: (error?: Error | null) => void): void {
    if (this.opening && !this.session && !this.over) {
      this.resume_ = () => this._final(done);
      return;
    }
    if (!this.over) this.session?.send(FRAME.end, this.stream);
    done();
  }

  override _read(): void {
    const used = this.bytesRead - this.readableLength - this.returned;
    if (used < WINDOW / 4 || this.over) return;
    this.returned += used;
    this.session?.send(FRAME.credit, this.stream, size32(used));
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    if (this.idle) clearTimeout(this.idle);
    if (this.patience) clearTimeout(this.patience);
    this.idle = null;
    this.patience = null;
    this.opening = false;
    if (!this.over) {
      this.over = true;
      if (!this.readableEnded || !this.writableFinished || error) this.session?.send(FRAME.reset, this.stream);
    }
    this.wake();
    this.session?.forget(this.stream);
    done(error);
  }

  private stir(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (!this.timeout || this.destroyed) return;
    this.idle = setTimeout(() => this.emit('timeout'), this.timeout);
    if (!this.held) this.idle.unref();
  }

  private pump(chunk: Buffer, done: (error?: Error | null) => void): void {
    let rest = chunk;
    if (this.opening && !this.session && !this.over) {
      this.resume_ = () => this.pump(rest, done);
      return;
    }
    while (rest.length) {
      if (this.over || !this.session) {
        done();
        return;
      }
      if (!this.credit || this.session.full()) {
        this.resume_ = () => this.pump(rest, done);
        return;
      }
      const part = rest.subarray(0, Math.min(CHUNK, this.credit));
      this.credit -= part.length;
      this.session.send(FRAME.data, this.stream, part);
      rest = rest.subarray(part.length);
    }
    done();
  }
}

export interface LinkRef {
  id: string;
  serverId: string;
  projectId: string;
  key: string;
  confirmed: boolean;
}

export interface SessionEvents {
  proven(session: RemoteSession): void;
  told(session: RemoteSession, before: RemoteState): void;
  ended(session: RemoteSession, reason: string): void;
}

interface OpenRequest {
  service: string;
  port: number;
  by: RemoteCaller;
  purpose: RemotePurpose;
}

export class RemoteSession {
  readonly startedAt = Date.now();
  seenAt = Date.now();
  proven = false;
  closed: string | null = null;
  bytesIn = 0;
  bytesOut = 0;
  private received = 0;
  private nextOut = 0;
  private queue: Buffer[] = [];
  private queued = 0;
  private unacked: { counter: number; bytes: Buffer }[] = [];
  private waiter: (() => void) | null = null;
  private turn = 0;
  private nextStream = 1;
  private readonly channels = new Map<number, RemoteSocket>();
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly id: string,
    readonly link: LinkRef,
    readonly address: string | null,
    public state: RemoteState,
    private readonly up: Buffer,
    private readonly down: Buffer,
    private readonly events: SessionEvents,
  ) {}

  get streams(): number {
    return this.channels.size;
  }

  full(): boolean {
    return this.queued > QUEUE_LIMIT;
  }

  news(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const heard = () => {
        clearTimeout(timer);
        this.listeners.delete(heard);
        resolve();
      };
      const timer = setTimeout(heard, ms);
      this.listeners.add(heard);
    });
  }

  open(socket: RemoteSocket, request: OpenRequest): number {
    if (this.closed) throw new RemoteError('away', 'The agent on the customer’s server is not connected.');
    if (this.channels.size >= MAX_CHANNELS) throw new RemoteError('lost', 'Too many connections to this server are open.');
    const stream = this.nextStream++;
    this.channels.set(stream, socket);
    this.send(FRAME.open, stream, Buffer.from(JSON.stringify(request)));
    return stream;
  }

  forget(stream: number): void {
    this.channels.delete(stream);
  }

  send(type: number, stream: number, payload: Buffer = NOTHING): void {
    if (this.closed) return;
    const frame = encodeFrame(type, stream, payload);
    this.queue.push(frame);
    this.queued += frame.length;
    this.release();
  }

  async pull(after: number, signal?: AbortSignal): Promise<Buffer> {
    this.seenAt = Date.now();
    this.unacked = this.unacked.filter((item) => item.counter >= after);
    this.turn += 1;
    const turn = this.turn;
    this.release();
    if (!this.unacked.length && !this.queue.length) await this.something(signal);
    if (this.queue.length) await new Promise((resolve) => setImmediate(resolve));
    if (this.closed || turn !== this.turn || signal?.aborted) return NOTHING;
    let size = this.unacked.reduce((total, item) => total + item.bytes.length, 0);
    while (this.queue.length && size < PULL_LIMIT) size += this.record();
    if (!this.full()) for (const channel of [...this.channels.values()]) channel.wake();
    const body = Buffer.concat(this.unacked.map((item) => item.bytes));
    this.bytesOut += body.length;
    this.seenAt = Date.now();
    return body;
  }

  push(body: Buffer): number {
    for (const { counter, sealed } of decodeRecords(body)) {
      if (counter < this.received) continue;
      if (counter > this.received) break;
      const plain = unseal(this.up, counter, sealed);
      this.received += 1;
      this.seenAt = Date.now();
      this.bytesIn += sealed.length;
      if (!this.proven) prove(this);
      for (const frame of decodeFrames(plain)) this.dispatch(frame);
    }
    return this.received;
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = reason;
    for (const channel of [...this.channels.values()]) channel.cut('The connection to the customer’s server was lost.', 'lost');
    this.queue = [];
    this.unacked = [];
    this.release();
    drop(this);
    if (this.proven) this.events.ended(this, reason);
  }

  announce(): void {
    this.events.proven(this);
  }

  private release(): void {
    const next = this.waiter;
    this.waiter = null;
    next?.();
  }

  private something(signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        if (this.waiter === done) this.waiter = null;
        resolve();
      };
      const timer = setTimeout(done, HOLD_MS);
      signal?.addEventListener('abort', done, { once: true });
      this.waiter = done;
    });
  }

  private record(): number {
    const parts: Buffer[] = [];
    let size = 0;
    while (this.queue.length && (size === 0 || size + this.queue[0].length <= RECORD_LIMIT)) {
      const frame = this.queue.shift() as Buffer;
      parts.push(frame);
      size += frame.length;
    }
    this.queued -= size;
    const counter = this.nextOut++;
    const bytes = encodeRecord(counter, seal(this.down, counter, Buffer.concat(parts)));
    this.unacked.push({ counter, bytes });
    return bytes.length;
  }

  private dispatch({ type, stream, payload }: Frame): void {
    if (type === FRAME.state) {
      const before = this.state;
      this.state = readState(JSON.parse(payload.toString('utf8')));
      this.events.told(this, before);
      for (const heard of [...this.listeners]) heard();
      return;
    }
    const channel = this.channels.get(stream);
    if (!channel) return;
    if (type === FRAME.accept) channel.accepted();
    else if (type === FRAME.data) channel.hears(Buffer.from(payload));
    else if (type === FRAME.credit && payload.length === 4) channel.granted(payload.readUInt32BE(0));
    else if (type === FRAME.end) channel.hearsEnd();
    else if (type === FRAME.reset) channel.cut(payload.toString('utf8').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 500));
  }
}

interface Hub {
  sessions: Map<string, RemoteSession>;
  current: Map<string, RemoteSession>;
  timer: NodeJS.Timeout | null;
}

const SLOT = Symbol.for('wizmoni.remote.hub');

function hub(): Hub {
  const place = globalThis as unknown as Record<symbol, Hub | undefined>;
  place[SLOT] ??= { sessions: new Map(), current: new Map(), timer: null };
  return place[SLOT];
}

function sweep(): void {
  const { sessions } = hub();
  const now = Date.now();
  for (const session of [...sessions.values()]) {
    if (!session.proven && now - session.startedAt > UNPROVEN_MS) session.close('unproven');
    else if (now - session.seenAt > LOST_AFTER_MS) session.close('silent');
  }
}

export function keepSession(session: RemoteSession): void {
  const place = hub();
  const waiting = [...place.sessions.values()].filter((item) => item.link.id === session.link.id && !item.proven);
  for (const item of waiting.slice(0, Math.max(0, waiting.length - UNPROVEN_MAX + 1))) item.close('unproven');
  place.sessions.set(session.id, session);
  if (!place.timer) {
    place.timer = setInterval(sweep, 5_000);
    place.timer.unref();
  }
}

function prove(session: RemoteSession): void {
  const place = hub();
  session.proven = true;
  const before = place.current.get(session.link.key);
  place.current.set(session.link.key, session);
  if (before && before !== session) before.close('replaced');
  session.announce();
}

function drop(session: RemoteSession): void {
  const place = hub();
  place.sessions.delete(session.id);
  if (place.current.get(session.link.key) === session) place.current.delete(session.link.key);
}

export function sessionById(id: string | null): RemoteSession | null {
  return (id && hub().sessions.get(id)) || null;
}

export function sessionForKey(key: string): RemoteSession | null {
  const session = hub().current.get(key);
  return session && !session.closed ? session : null;
}

export function confirmLinkSessions(linkId: string): void {
  for (const session of hub().sessions.values()) if (session.link.id === linkId) session.link.confirmed = true;
}

export function closeLinkSessions(linkId: string, reason: string): void {
  for (const session of [...hub().sessions.values()]) if (session.link.id === linkId) session.close(reason);
}
