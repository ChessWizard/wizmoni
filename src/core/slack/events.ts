import type { SharedFile } from '../bots/files';
import type { SlackSettings } from './model';
import type { TicketActionId } from './tickets';
import { isTicketAction } from './tickets';

export type ChannelType = 'im' | 'channel' | 'group' | 'mpim';

export const APPLY_ACTION = 'wizmoni_apply';
export const REJECT_ACTION = 'wizmoni_reject';

export interface SlackMessage {
  kind: 'message';
  eventId: string;
  channel: string;
  channelType: ChannelType;
  user: string;
  text: string;
  ts: string;
  threadTs: string | null;
  mention: boolean;
  files?: SharedFile[];
}

export interface SlackAction {
  kind: 'action';
  actionId: typeof APPLY_ACTION | typeof REJECT_ACTION | TicketActionId;
  value: string;
  user: string;
  channel: string;
  messageTs: string;
}

export type SlackIncoming = SlackMessage | SlackAction;

export interface Envelope {
  envelopeId: string | null;
  type: string;
  reason: string | null;
  incoming: SlackIncoming | null;
}

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

function channelType(value: unknown, channel: string): ChannelType {
  if (value === 'im' || value === 'channel' || value === 'group' || value === 'mpim') return value;
  return channel.startsWith('D') ? 'im' : channel.startsWith('G') ? 'group' : 'channel';
}

const FILE_HOST = 'files.slack.com';

export function slackFileUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === FILE_HOST;
  } catch {
    return false;
  }
}

function readFiles(value: unknown): SharedFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const file = record(item);
    const id = text(file?.id);
    if (!file || !id || file.mode === 'tombstone' || file.mode === 'hidden_by_limit') return [];
    const url = text(file.url_private_download) ?? text(file.url_private);
    const hosted = file.is_external !== true && file.mode !== 'external' && url !== null && slackFileUrl(url);
    return [{ id, name: (text(file.name) ?? text(file.title) ?? '').slice(0, 300), mediaType: text(file.mimetype) ?? '', size: typeof file.size === 'number' ? Math.max(0, Math.round(file.size)) : null, ...(hosted ? { url } : {}) }];
  });
}

function readMessage(event: Record<string, unknown>, eventId: string, botUserId: string | null): SlackMessage | null {
  const type = event.type;
  if (type !== 'app_mention' && type !== 'message') return null;
  if ((event.subtype !== undefined && event.subtype !== 'file_share') || event.bot_id !== undefined || event.hidden === true) return null;
  const user = text(event.user);
  const channel = text(event.channel);
  const ts = text(event.ts);
  const body = typeof event.text === 'string' ? event.text : '';
  if (!user || !channel || !ts) return null;
  const files = readFiles(event.files);
  if (botUserId && user === botUserId) return null;
  const kind = channelType(event.channel_type, channel);
  const mentions = botUserId ? body.includes(`<@${botUserId}>`) : false;
  if (type === 'message' && kind !== 'im' && mentions) return null;
  return {
    kind: 'message',
    eventId,
    channel,
    channelType: type === 'app_mention' ? channelType(event.channel_type, channel) : kind,
    user,
    text: cleanText(body, botUserId),
    ts,
    threadTs: text(event.thread_ts),
    mention: type === 'app_mention' || mentions,
    ...(files.length ? { files } : {}),
  };
}

function readAction(payload: Record<string, unknown>): SlackAction | null {
  if (payload.type !== 'block_actions') return null;
  const actions = Array.isArray(payload.actions) ? payload.actions : [];
  const first = record(actions[0]);
  const actionId = first?.action_id;
  if (actionId !== APPLY_ACTION && actionId !== REJECT_ACTION && !isTicketAction(actionId)) return null;
  const value = text(first?.value);
  const user = text(record(payload.user)?.id);
  const channel = text(record(payload.channel)?.id) ?? text(record(payload.container)?.channel_id);
  const messageTs = text(record(payload.message)?.ts) ?? text(record(payload.container)?.message_ts);
  if (!value || !user || !channel || !messageTs) return null;
  return { kind: 'action', actionId, value, user, channel, messageTs };
}

export function readEnvelope(raw: unknown, botUserId: string | null): Envelope {
  const envelope = record(raw);
  if (!envelope) return { envelopeId: null, type: 'invalid', reason: null, incoming: null };
  const envelopeId = text(envelope.envelope_id);
  const type = text(envelope.type) ?? 'unknown';
  const reason = text(envelope.reason);
  const payload = record(envelope.payload);
  if (type === 'events_api' && payload) {
    const event = record(payload.event);
    const eventId = text(payload.event_id) ?? envelopeId ?? '';
    return { envelopeId, type, reason, incoming: event ? readMessage(event, eventId, botUserId) : null };
  }
  if (type === 'interactive' && payload) return { envelopeId, type, reason, incoming: readAction(payload) };
  return { envelopeId, type, reason, incoming: null };
}

export function cleanText(raw: string, botUserId: string | null): string {
  let body = raw;
  if (botUserId) body = body.split(`<@${botUserId}>`).join(' ');
  body = body
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/<@([A-Z0-9]+)>/g, '@$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
  return body.replace(/[ \t]+/g, ' ').trim();
}

export type Gate = 'answer' | 'ignore' | 'dmOff' | 'channelOff';

export function gate(message: SlackMessage, config: Pick<SlackSettings, 'allowDms' | 'channels'>, knownThread: boolean): Gate {
  if (message.channelType === 'im') return config.allowDms ? 'answer' : 'dmOff';
  if (!message.mention && !knownThread) return 'ignore';
  if (config.channels.length && !config.channels.includes(message.channel)) return message.mention ? 'channelOff' : 'ignore';
  return 'answer';
}

export function threadKey(message: SlackMessage): string {
  return message.threadTs ?? message.ts;
}

export interface Command {
  project: string | null;
  question: string;
}

const PROJECT_COMMAND = /^(?:project|proje)\s*[:=]?\s+([A-Za-z0-9][A-Za-z0-9_-]{0,63})\b\s*([\s\S]*)$/i;

export function readCommand(body: string): Command {
  const match = PROJECT_COMMAND.exec(body.trim());
  if (!match) return { project: null, question: body.trim() };
  return { project: match[1].toLowerCase(), question: match[2].trim() };
}

export function pickProject(input: { allowed: readonly string[]; settings: Pick<SlackSettings, 'defaultProjectId' | 'channelProjects'>; channel: string; current: string | null; requested: string | null }): string | null {
  const allowed = new Set(input.allowed);
  if (input.requested) return allowed.has(input.requested) ? input.requested : null;
  if (input.current && allowed.has(input.current)) return input.current;
  const mapped = input.settings.channelProjects[input.channel];
  if (mapped && allowed.has(mapped)) return mapped;
  if (input.settings.defaultProjectId && allowed.has(input.settings.defaultProjectId)) return input.settings.defaultProjectId;
  return input.allowed.length === 1 ? input.allowed[0] : null;
}

export class SeenEvents {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly ttlMs = 10 * 60_000,
    private readonly limit = 5_000,
  ) {}

  firstTime(id: string, now = Date.now()): boolean {
    if (!id) return true;
    for (const [key, at] of this.seen) {
      if (now - at <= this.ttlMs && this.seen.size <= this.limit) break;
      this.seen.delete(key);
    }
    if (this.seen.has(id)) return false;
    this.seen.set(id, now);
    return true;
  }
}
