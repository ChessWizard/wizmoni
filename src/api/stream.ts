export const PING_MS = 15_000;
const MAX_WAITING = 2_000;

export type Turn<T> = { kind: 'item'; item: T } | { kind: 'idle' } | { kind: 'end' };

export interface EventSource<T> {
  next(waitMs: number, signal?: AbortSignal): Promise<Turn<T>>;
  close(): void;
}

/** Events on their way to one reader. When the reader is gone, or cannot keep up, `onClose` stops whatever feeds it. */
export class EventQueue<T> implements EventSource<T> {
  private readonly waiting: T[] = [];
  private wake: (() => void) | null = null;
  private ended = false;
  private closed = false;

  constructor(private readonly onClose: () => void = () => undefined) {}

  push(item: T): void {
    if (this.ended) return;
    if (this.waiting.length >= MAX_WAITING) return this.end();
    this.waiting.push(item);
    this.wake?.();
  }

  end(): void {
    this.ended = true;
    this.wake?.();
  }

  close(): void {
    this.end();
    if (this.closed) return;
    this.closed = true;
    this.onClose();
  }

  async next(waitMs: number, signal?: AbortSignal): Promise<Turn<T>> {
    if (!this.waiting.length && !this.ended && !signal?.aborted) await this.sleep(waitMs, signal);
    if (signal?.aborted) return { kind: 'end' };
    const item = this.waiting.shift();
    if (item !== undefined) return { kind: 'item', item };
    return this.ended ? { kind: 'end' } : { kind: 'idle' };
  }

  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
      this.wake = done;
    });
  }
}

/** Events that are made only as fast as they are read, for answers that are too long to wait anywhere. */
export class PulledEvents<T> implements EventSource<T> {
  private making: Promise<Turn<T>> | null = null;
  private closed = false;

  constructor(
    private readonly source: AsyncGenerator<T, void, undefined>,
    private readonly onClose: () => void = () => undefined,
  ) {}

  async next(waitMs: number, signal?: AbortSignal): Promise<Turn<T>> {
    if (this.closed || signal?.aborted) return { kind: 'end' };
    this.making ??= this.source.next().then(({ done, value }) => (done ? { kind: 'end' } : { kind: 'item', item: value as T }));
    let stop = () => {};
    const pause = new Promise<Turn<T>>((resolve) => {
      const timer = setTimeout(() => resolve({ kind: 'idle' }), waitMs);
      const gone = () => resolve({ kind: 'end' });
      signal?.addEventListener('abort', gone, { once: true });
      stop = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', gone);
      };
    });
    const turn = await Promise.race([this.making, pause]).finally(() => stop());
    if (turn.kind === 'item') this.making = null;
    return turn;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.making?.catch(() => undefined);
    void this.source.return().catch(() => undefined);
    this.onClose();
  }
}

/** Server-sent events: one JSON object per event, and a comment now and then so proxies keep the line open. */
export async function* serverSent<T>(events: EventSource<T>, options: { write: (event: T) => { id?: string; data: unknown }; signal: AbortSignal; pingMs?: number }): AsyncGenerator<string> {
  try {
    yield ': open\n\n';
    for (;;) {
      const turn = await events.next(options.pingMs ?? PING_MS, options.signal);
      if (turn.kind === 'end') return;
      if (turn.kind === 'idle') {
        yield ': ping\n\n';
        continue;
      }
      const { id, data } = options.write(turn.item);
      yield `${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
    }
  } finally {
    events.close();
  }
}
