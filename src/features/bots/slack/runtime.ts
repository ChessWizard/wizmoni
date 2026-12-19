import { createHash } from 'node:crypto';
import { describeError } from '@/core/format/errors';
import type { SlackIncoming } from '@/core/slack/events';
import { SeenEvents, readEnvelope } from '@/core/slack/events';
import { slackSecretSchema, slackStoredSchema } from '@/core/slack/model';
import type { ChannelState, ChannelWithBot } from '@/services/bots/channels';
import { channelSecret, channelSettings, enabledChannels, setChannelState } from '@/services/bots/channels';
import { openSocketUrl, slackClient } from '@/services/slack/api';
import type { SlackBotContext } from './handle';
import { handleSlackAction, handleSlackMessage } from './handle';

export interface SocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'open' | 'error', listener: () => void): void;
}

export interface SocketDeps {
  openUrl: (appToken: string) => Promise<string>;
  socket: (url: string) => SocketLike;
  handle: (ctx: SlackBotContext, incoming: SlackIncoming) => Promise<void>;
  state: (id: string, state: ChannelState) => Promise<void>;
  retryMs: (attempt: number) => number;
}

const MAX_PARALLEL = 4;
const SYNC_MS = 30_000;

export function retryDelay(attempt: number): number {
  return Math.min(60_000, 1_000 * 2 ** Math.min(attempt, 6));
}

async function route(ctx: SlackBotContext, incoming: SlackIncoming): Promise<void> {
  if (incoming.kind === 'message') await handleSlackMessage(ctx, incoming);
  else await handleSlackAction(ctx, incoming);
}

const defaults: SocketDeps = {
  openUrl: openSocketUrl,
  socket: (url) => {
    if (typeof WebSocket === 'undefined') throw new Error('slack.error.websocket');
    return new WebSocket(url) as unknown as SocketLike;
  },
  handle: route,
  state: setChannelState,
  retryMs: retryDelay,
};

export interface Connection {
  channelId: string;
  version: string;
  stop(): void;
  idle(): Promise<void>;
}

export function channelVersion(row: Pick<ChannelWithBot, 'enabled' | 'secret' | 'config'> & { bot: Pick<ChannelWithBot['bot'], 'enabled'> }): string {
  return createHash('sha256').update(JSON.stringify([row.enabled, row.bot.enabled, row.secret, row.config])).digest('hex');
}

export function connectSlack(row: ChannelWithBot, overrides: Partial<SocketDeps> = {}): Connection {
  const deps = { ...defaults, ...overrides };
  const settings = channelSettings(row, slackStoredSchema);
  const secret = channelSecret(row, slackSecretSchema);
  const seen = new SeenEvents();
  let stopped = false;
  let socket: SocketLike | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let running = 0;
  const queue: SlackIncoming[] = [];
  const pending = new Set<Promise<void>>();

  const connection: Connection = {
    channelId: row.id,
    version: channelVersion(row),
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      socket?.close();
      socket = null;
    },
    async idle() {
      while (pending.size) await Promise.all([...pending]);
    },
  };

  if (!secret || !settings) {
    void deps.state(row.id, { status: 'error', lastError: 'slack.error.secret' });
    return connection;
  }
  const ctx: SlackBotContext = { channelId: row.id, botId: row.botId, settings, client: slackClient(secret.botToken) };

  const pump = () => {
    while (running < MAX_PARALLEL && queue.length) {
      const next = queue.shift() as SlackIncoming;
      running += 1;
      const job = deps
        .handle(ctx, next)
        .catch((error: unknown) => {
          console.error(`[wizmoni] slack bot ${row.bot.name}: ${describeError(error)}`);
        })
        .finally(() => {
          running -= 1;
          pending.delete(job);
          pump();
        });
      pending.add(job);
    }
  };

  const retry = () => {
    if (stopped) return;
    const wait = deps.retryMs(attempt);
    attempt += 1;
    timer = setTimeout(() => void open(), wait);
  };

  const frame = (data: unknown) => {
    let json: unknown;
    try {
      json = JSON.parse(String(data));
    } catch {
      return;
    }
    const envelope = readEnvelope(json, settings.botUserId || null);
    if (envelope.envelopeId) socket?.send(JSON.stringify({ envelope_id: envelope.envelopeId }));
    if (envelope.type === 'hello') {
      attempt = 0;
      void deps.state(row.id, { status: 'connected', lastError: null, connectedAt: new Date() });
      return;
    }
    if (envelope.type === 'disconnect') {
      socket?.close();
      return;
    }
    const incoming = envelope.incoming;
    if (!incoming) return;
    const id = incoming.kind === 'message' ? incoming.eventId : `${incoming.messageTs}:${incoming.user}:${incoming.value}:${incoming.actionId}`;
    if (!seen.firstTime(id)) return;
    queue.push(incoming);
    pump();
  };

  const open = async () => {
    if (stopped) return;
    let url: string;
    try {
      url = await deps.openUrl(secret.appToken);
    } catch (error) {
      await deps.state(row.id, { status: 'error', lastError: describeError(error) });
      retry();
      return;
    }
    if (stopped) return;
    let current: SocketLike;
    try {
      current = deps.socket(url);
    } catch (error) {
      await deps.state(row.id, { status: 'error', lastError: describeError(error) });
      retry();
      return;
    }
    socket = current;
    current.addEventListener('message', (event) => frame(event.data));
    current.addEventListener('close', () => {
      if (socket === current) socket = null;
      if (stopped) return;
      void deps.state(row.id, { status: 'reconnecting' });
      retry();
    });
  };

  void deps.state(row.id, { status: 'connecting' });
  void open();
  return connection;
}

interface RuntimeState {
  started: boolean;
  connections: Map<string, Connection>;
  timer: ReturnType<typeof setInterval> | null;
}

const holder = globalThis as unknown as { __wizmoniSlackBots?: RuntimeState };

function runtime(): RuntimeState {
  holder.__wizmoniSlackBots ??= { started: false, connections: new Map(), timer: null };
  return holder.__wizmoniSlackBots;
}

export async function syncSlackChannels(connect: (row: ChannelWithBot) => Connection = (row) => connectSlack(row)): Promise<void> {
  const state = runtime();
  const rows = await enabledChannels('slack');
  const wanted = new Map(rows.map((row) => [row.id, row]));
  for (const [id, connection] of state.connections) {
    const row = wanted.get(id);
    if (!row || channelVersion(row) !== connection.version) {
      connection.stop();
      state.connections.delete(id);
      if (!row) await setChannelState(id, { status: 'idle' });
    }
  }
  for (const row of rows) if (!state.connections.has(row.id)) state.connections.set(row.id, connect(row));
}

export function stopSlackChannels(): void {
  const state = runtime();
  for (const connection of state.connections.values()) connection.stop();
  state.connections.clear();
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  state.started = false;
}

export function startSlackChannels(): void {
  const state = runtime();
  if (state.started) return;
  state.started = true;
  const tick = () => void syncSlackChannels().catch((error: unknown) => console.error(`[wizmoni] slack bots: ${describeError(error)}`));
  setTimeout(tick, 5_000);
  state.timer = setInterval(tick, SYNC_MS);
}
