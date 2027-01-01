import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bot } from '@prisma/client';
import { encryptJson } from '@/services/auth/crypto';
import type { ChannelWithBot } from '@/services/bots/channels';
import type { SocketLike } from '@/features/bots/slack/runtime';
import { channelVersion, connectSlack, retryDelay } from '@/features/bots/slack/runtime';
import type { SlackIncoming } from '@/core/slack/events';

class FakeSocket implements SocketLike {
  sent: string[] = [];
  closed = false;
  private listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};

  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.listeners.close ?? []) listener({ data: null });
  }

  emit(frame: unknown): void {
    for (const listener of this.listeners.message ?? []) listener({ data: JSON.stringify(frame) });
  }
}

function row(over: Partial<ChannelWithBot> = {}, bot: Partial<Bot> = {}): ChannelWithBot {
  return {
    id: 'channel-1',
    botId: 'bot-1',
    provider: 'slack',
    enabled: true,
    secret: encryptJson({ botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef' }),
    config: { teamId: 'T1', teamName: 'Team', botUserId: 'UBOT' },
    externalId: 'T1:UBOT',
    status: 'idle',
    lastError: null,
    connectedAt: null,
    lastEventAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(1_000),
    bot: { id: 'bot-1', name: 'Wizard', description: '', purpose: 'team', audience: 'internal', enabled: true, config: {}, storage: {}, storeId: null, createdById: null, createdAt: new Date(0), updatedAt: new Date(1_000), ...bot },
    ...over,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('slack socket connection', () => {
  afterEach(() => vi.useRealTimers());

  it('acknowledges every envelope, answers each event once and reconnects after Slack closes the socket', async () => {
    const sockets: FakeSocket[] = [];
    const handled: SlackIncoming[] = [];
    const states: string[] = [];
    const openUrl = vi.fn(async () => `wss://socket.test/${sockets.length}`);
    const connection = connectSlack(row(), {
      openUrl,
      socket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      handle: async (_ctx, incoming) => {
        handled.push(incoming);
      },
      state: async (_id, state) => {
        states.push(state.status);
      },
      retryMs: () => 0,
    });
    await flush();
    expect(openUrl).toHaveBeenCalledWith('xapp-1-A111-222-abcdef');
    const first = sockets[0];
    first.emit({ type: 'hello' });
    const mention = { envelope_id: 'env-1', type: 'events_api', payload: { event_id: 'Ev1', event: { type: 'app_mention', user: 'U1', channel: 'C1', ts: '1.0', text: '<@UBOT> hi' } } };
    first.emit(mention);
    first.emit({ ...mention, envelope_id: 'env-2' });
    first.emit({ envelope_id: 'env-3', type: 'events_api', payload: { event_id: 'Ev2', event: { type: 'message', subtype: 'message_deleted', channel: 'C1', ts: '2' } } });
    await connection.idle();
    expect(first.sent.map((frame) => JSON.parse(frame).envelope_id)).toEqual(['env-1', 'env-2', 'env-3']);
    expect(handled).toHaveLength(1);
    expect(handled[0]).toMatchObject({ kind: 'message', text: 'hi', mention: true });
    expect(states).toEqual(['connecting', 'connected']);

    first.emit({ type: 'disconnect', reason: 'refresh_requested' });
    await flush();
    await flush();
    expect(sockets).toHaveLength(2);
    expect(states).toContain('reconnecting');

    connection.stop();
    expect(sockets[1].closed).toBe(true);
    await flush();
    expect(sockets).toHaveLength(2);
  });

  it('keeps one failing message from stopping the others and limits parallel answers', async () => {
    let running = 0;
    let peak = 0;
    const done: string[] = [];
    const socket = new FakeSocket();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const connection = connectSlack(row(), {
      openUrl: async () => 'wss://socket.test',
      socket: () => socket,
      handle: async (_ctx, incoming) => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        if (incoming.kind === 'message' && incoming.text === 'q0') throw new Error('boom');
        if (incoming.kind === 'message') done.push(incoming.text);
      },
      state: async () => undefined,
      retryMs: () => 0,
    });
    await flush();
    for (let index = 0; index < 8; index += 1) socket.emit({ envelope_id: `e${index}`, type: 'events_api', payload: { event_id: `Ev${index}`, event: { type: 'message', channel_type: 'im', user: 'U1', channel: 'D1', ts: `${index}.0`, text: `q${index}` } } });
    await connection.idle();
    expect(peak).toBe(4);
    expect(done.sort()).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7']);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('boom'));
    errors.mockRestore();
    connection.stop();
  });

  it('reports unreadable tokens and backs off when Slack cannot be reached', async () => {
    const states: { status: string; lastError?: string | null }[] = [];
    const broken = connectSlack(row({ secret: 'garbage' }), { state: async (_id, state) => void states.push(state), openUrl: vi.fn() });
    expect(states).toEqual([{ status: 'error', lastError: 'slack.error.secret' }]);
    broken.stop();

    vi.useFakeTimers();
    const openUrl = vi.fn(async () => {
      throw new Error('unreachable');
    });
    const failing = connectSlack(row(), { openUrl, socket: () => new FakeSocket(), handle: async () => undefined, state: async () => undefined, retryMs: () => 1_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(openUrl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(openUrl).toHaveBeenCalledTimes(2);
    failing.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(openUrl).toHaveBeenCalledTimes(2);
    expect([0, 1, 5, 6, 10].map(retryDelay)).toEqual([1_000, 2_000, 32_000, 60_000, 60_000]);
  });

  it('reconnects only when the channel settings change, not when its status or the bot persona is written', () => {
    const base = row();
    const same = (over: Partial<ChannelWithBot>, bot: Partial<Bot> = {}) => row({ secret: base.secret, ...over }, bot);
    expect(channelVersion(same({ status: 'connected', connectedAt: new Date(5_000), lastEventAt: new Date(6_000), updatedAt: new Date(9_000), lastError: 'x' }))).toBe(channelVersion(base));
    expect(channelVersion(same({}, { name: 'Lin', config: { persona: 'changed' }, updatedAt: new Date(9_000) }))).toBe(channelVersion(base));
    expect(channelVersion(same({ config: { teamId: 'T1', teamName: 'Team', botUserId: 'UBOT', channels: ['C1'] } }))).not.toBe(channelVersion(base));
    expect(channelVersion(same({ enabled: false }))).not.toBe(channelVersion(base));
    expect(channelVersion(same({}, { enabled: false }))).not.toBe(channelVersion(base));
    expect(channelVersion(row({ secret: encryptJson({ botToken: 'xoxb-2222222222-abcdef', appToken: 'xapp-1-A111-222-abcdef' }) }))).not.toBe(channelVersion(base));
  });
});
