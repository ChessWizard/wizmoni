import type { BotActionItem, BotChannel, BotConversation, BotMeeting, BotMessage, BotTicket, BotTicketEntry, BotUtterance } from '@prisma/client';
import type { ApiBot, ApiChannel, ApiChatConversation, ApiConversation, ApiMeeting, ApiMessage, ApiTicket, ApiTicketEntry, Capability } from '@/core/api/contract';
import { sharedFiles, sharedKind } from '@/core/bots/files';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { CONVERSATION_STATUSES } from '@/core/bots/model';
import type { MeetSettings } from '@/core/meet/model';
import { REPORT_STATUSES, UTTERANCE_KINDS, isMeetingMode, isMeetingStatus, meetSettingsSchema } from '@/core/meet/model';
import { storedReportSchema } from '@/core/meet/report';
import { slackStoredSchema } from '@/core/slack/model';
import type { LabelledValue } from '@/core/slack/tickets';
import { TICKET_SOURCES, isTicketPriority, isTicketStatus } from '@/core/slack/tickets';
import type { WebSettings } from '@/core/webchat/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { numberLabel, whatsappStoredSchema } from '@/core/whatsapp/model';
import { channelSettings, providerOf } from '@/services/bots/channels';
import type { BotRecord } from '@/services/bots/repo';
import { failureText } from '@/shared/i18n/flow-texts';
import { createTranslator } from '@/shared/i18n/translate';

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

const iso = (at: Date) => at.toISOString();
const isoOrNull = (at: Date | null) => at?.toISOString() ?? null;
const words = (value: unknown) => (typeof value === 'string' ? value : '');

export function statusOf(value: string): ConversationStatus {
  return (CONVERSATION_STATUSES as readonly string[]).includes(value) ? (value as ConversationStatus) : 'open';
}

/** On the web a contact is stored with where it comes from; outside it is the id your own site gave, or `visitor:…` for someone nobody signed in. */
export function contactIdOf(row: Pick<BotConversation, 'provider' | 'contactKey'>): string {
  return row.provider === 'web' ? row.contactKey.replace(/^web:user:/, '').replace(/^web:visitor:/, 'visitor:') : row.contactKey;
}

export function conversationView(row: BotConversation): ApiConversation {
  return {
    id: row.id,
    botId: row.botId,
    channel: providerOf(row) ?? 'web',
    status: statusOf(row.status),
    title: row.title,
    contact: { id: contactIdOf(row), name: row.contactName },
    messageCount: row.messageCount,
    createdAt: iso(row.createdAt),
    lastMessageAt: iso(row.lastMessageAt),
  };
}

export function chatConversationView(row: BotConversation, now = Date.now()): ApiChatConversation {
  return { id: row.id, status: statusOf(row.status), title: row.title, messageCount: row.messageCount, answering: Boolean(row.busyUntil && row.busyUntil.getTime() > now), createdAt: iso(row.createdAt), lastMessageAt: iso(row.lastMessageAt) };
}

const ROLE: Record<string, ApiMessage['role']> = { user: 'user', bot: 'assistant', agent: 'agent', note: 'event' };
const DELIVERIES = ['sent', 'delivered', 'read', 'failed'] as const;

function eventOf(row: Pick<BotMessage, 'role'>, meta: Json): ApiMessage['event'] {
  if (row.role === 'bot') return meta.event === 'greeting' ? 'greeting' : null;
  if (row.role !== 'note') return null;
  if (meta.event === 'handoff' || meta.event === 'undelivered') return meta.event;
  if (meta.event === 'status') return meta.to === 'handoff' ? 'handoff' : meta.to === 'closed' ? 'closed' : 'reopened';
  return 'other';
}

export function messageView(row: BotMessage): ApiMessage {
  const meta = record(row.meta);
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: ROLE[row.role] ?? 'event',
    author: row.author,
    text: row.role === 'note' && meta.event === 'undelivered' ? failureText(createTranslator('en'), row.text) : row.text,
    event: eventOf(row, meta),
    files: sharedFiles(meta).map((file) => ({ id: file.id, name: file.name, mediaType: file.mediaType, size: file.size, kind: sharedKind(file) })),
    delivery: DELIVERIES.find((state) => state === meta.delivery) ?? null,
    rating: meta.rating === 'up' || meta.rating === 'down' ? meta.rating : null,
    createdAt: iso(row.createdAt),
  };
}

const TOLD = new Set<ApiMessage['event']>(['handoff', 'reopened', 'closed']);

/** The same message for the person in front of the chat: internal notes are left out, and what happened is told without the team's words about it. */
export function chatMessageView(row: BotMessage): ApiMessage | null {
  const view = messageView(row);
  if (view.role !== 'event') return view;
  return TOLD.has(view.event) ? { ...view, author: '', text: '' } : null;
}

function labels(value: unknown): LabelledValue[] {
  return Array.isArray(value) ? value.flatMap((item) => (words(record(item).label) ? [{ label: words(record(item).label), value: words(record(item).value) }] : [])) : [];
}

export function ticketView(row: BotTicket): ApiTicket {
  const requester = record(row.requester);
  return {
    id: row.id,
    botId: row.botId,
    number: row.number,
    title: row.title,
    body: row.body,
    status: isTicketStatus(row.status) ? row.status : 'open',
    priority: isTicketPriority(row.priority) ? row.priority : 'normal',
    assignee: row.assignee,
    requester: row.requester ? { id: words(requester.id), name: words(requester.name), email: words(requester.email) } : null,
    fields: labels(row.fields),
    labels: row.labels,
    reference: row.reference,
    conversationId: row.conversationId,
    room: row.room,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    resolvedAt: isoOrNull(row.resolvedAt),
  };
}

export function ticketEntryView(row: BotTicketEntry): ApiTicketEntry {
  return { id: row.id, kind: row.kind === 'status' ? 'status' : 'comment', source: TICKET_SOURCES.find((source) => source === row.source) ?? 'api', author: row.author, text: row.text, createdAt: iso(row.createdAt) };
}

export function meetingView(row: BotMeeting, openItems: number): ApiMeeting {
  return {
    id: row.id,
    botId: row.botId,
    title: row.title,
    url: row.meetingUrl,
    status: isMeetingStatus(row.status) ? row.status : 'failed',
    mode: isMeetingMode(row.mode) ? row.mode : 'notes',
    joinAt: isoOrNull(row.joinAt),
    startedAt: isoOrNull(row.startedAt),
    endedAt: isoOrNull(row.endedAt),
    answers: row.answers,
    report: REPORT_STATUSES.find((status) => status === row.reportStatus) ?? 'none',
    openItems,
    error: row.lastError,
    createdAt: iso(row.createdAt),
  };
}

export function meetingDetailView(row: BotMeeting, items: readonly BotActionItem[], utterances: readonly BotUtterance[]) {
  const report = row.report ? storedReportSchema.safeParse(row.report) : null;
  return {
    meeting: meetingView(row, items.filter((item) => !item.done).length),
    transcript: utterances.flatMap((line) => {
      const kind = UTTERANCE_KINDS.find((value) => value === line.kind);
      return kind && kind !== 'event' ? [{ id: line.id, kind, speaker: line.speaker, text: line.text, at: iso(line.at) }] : [];
    }),
    report: report?.success ? { summary: report.data.summary, topics: report.data.topics, decisions: report.data.decisions, openQuestions: report.data.openQuestions, writtenAt: isoOrNull(row.reportAt) } : null,
    items: items.map((item) => ({ id: item.id, text: item.text, owner: item.owner, due: item.due, done: item.done })),
  };
}

function webCan(settings: WebSettings, bot: BotRecord): Capability[] {
  return ['chat', 'sessions', ...(settings.files && bot.config.files ? (['files'] as const) : []), ...(settings.rating ? (['rating'] as const) : []), ...(settings.person ? (['person'] as const) : [])];
}

function meetCan(settings: MeetSettings): Capability[] {
  return ['join', 'schedule', 'transcript', 'report', ...(settings.replies === 'voice' ? (['speak'] as const) : [])];
}

const WHATSAPP_CAN: readonly Capability[] = ['chat', 'text', 'media', 'buttons', 'list', 'link', 'location', 'template'];
const STATES = ['idle', 'connected', 'error'] as const;

export function channelInfo(row: BotChannel, bot: BotRecord): ApiChannel | null {
  const type: BotProvider | null = providerOf(row);
  if (!type) return null;
  const base = { id: row.id, type, enabled: row.enabled && bot.enabled, status: STATES.find((state) => state === row.status) ?? 'idle' };
  if (type === 'slack') {
    const settings = channelSettings(row, slackStoredSchema);
    return settings ? { ...base, label: settings.teamName || 'Slack', can: ['chat', 'notice', 'ticket'] } : null;
  }
  if (type === 'whatsapp') {
    const settings = channelSettings(row, whatsappStoredSchema);
    return settings ? { ...base, label: numberLabel(settings) || 'WhatsApp', can: [...WHATSAPP_CAN] } : null;
  }
  if (type === 'meet') {
    const settings = channelSettings(row, meetSettingsSchema);
    return settings ? { ...base, label: 'Google Meet', can: meetCan(settings) } : null;
  }
  const settings = channelSettings(row, webSettingsSchema);
  return settings ? { ...base, label: settings.appearance.title || bot.name, can: webCan(settings, bot) } : null;
}

export function botInfo(bot: BotRecord, channels: readonly BotChannel[]): ApiBot {
  return { id: bot.id, name: bot.name, description: bot.description, audience: bot.audience, enabled: bot.enabled, language: bot.config.language, channels: channels.flatMap((row) => channelInfo(row, bot) ?? []) };
}
