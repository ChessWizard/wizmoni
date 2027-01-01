import type { Block } from './format';
import { SECTION_LIMIT, toMrkdwn } from './format';

export const TICKET_STATUSES = ['open', 'in_progress', 'resolved'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const TICKET_TAKE = 'wizmoni_ticket_take';
export const TICKET_RESOLVE = 'wizmoni_ticket_resolve';
export const TICKET_REOPEN = 'wizmoni_ticket_reopen';
export const TICKET_ACTIONS = [TICKET_TAKE, TICKET_RESOLVE, TICKET_REOPEN] as const;
export type TicketActionId = (typeof TICKET_ACTIONS)[number];

export const TICKET_ENTRY_KINDS = ['comment', 'status'] as const;
export type TicketEntryKind = (typeof TICKET_ENTRY_KINDS)[number];

export const TICKET_SOURCES = ['api', 'slack', 'visitor', 'console'] as const;
export type TicketSource = (typeof TICKET_SOURCES)[number];

export const TICKET_TITLE_MAX = 200;
export const TICKET_BODY_MAX = 8000;
export const TICKET_FIELDS_MAX = 20;
export const TICKET_LABELS_MAX = 10;

export const NOTICE_TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;
export type NoticeTone = (typeof NOTICE_TONES)[number];

const TONE_MARK: Record<NoticeTone, string> = { neutral: '', info: ':information_source:', success: ':white_check_mark:', warning: ':warning:', danger: ':rotating_light:' };
const PRIORITY_MARK: Record<TicketPriority, string> = { low: ':white_circle:', normal: ':large_blue_circle:', high: ':large_orange_circle:', urgent: ':red_circle:' };

export function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}

export function isTicketPriority(value: string): value is TicketPriority {
  return (TICKET_PRIORITIES as readonly string[]).includes(value);
}

export function isTicketAction(value: unknown): value is TicketActionId {
  return typeof value === 'string' && (TICKET_ACTIONS as readonly string[]).includes(value);
}

export interface LabelledValue {
  label: string;
  value: string;
}

export interface LabelledLink {
  label: string;
  url: string;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fieldBlocks(fields: readonly LabelledValue[]): Block[] {
  const cells = fields.map((field) => ({ type: 'mrkdwn', text: `*${escape(field.label)}*\n${escape(field.value) || '—'}`.slice(0, 2000) }));
  const blocks: Block[] = [];
  for (let at = 0; at < cells.length; at += 10) blocks.push({ type: 'section', fields: cells.slice(at, at + 10) });
  return blocks;
}

function linkBlock(links: readonly LabelledLink[]): Block[] {
  if (!links.length) return [];
  return [{ type: 'actions', elements: links.slice(0, 5).map((link, index) => ({ type: 'button', action_id: `wizmoni_open_${index}`, url: link.url, text: { type: 'plain_text', text: link.label.slice(0, 75) } })) }];
}

export interface Notice {
  title: string;
  text: string;
  tone: NoticeTone;
  fields: readonly LabelledValue[];
  links: readonly LabelledLink[];
  footer: string;
}

export function noticeBlocks(notice: Notice): { text: string; blocks: Block[] } {
  const mark = TONE_MARK[notice.tone];
  const heading = [mark, notice.title ? `*${escape(notice.title)}*` : ''].filter(Boolean).join(' ');
  const body = notice.text ? toMrkdwn(notice.text, null).slice(0, SECTION_LIMIT) : '';
  const lead = notice.title ? [heading, body].filter(Boolean).join('\n') : [mark, body].filter(Boolean).join(' ');
  const blocks: Block[] = [...(lead ? [{ type: 'section', text: { type: 'mrkdwn', text: lead.slice(0, 3000) } }] : []), ...fieldBlocks(notice.fields), ...linkBlock(notice.links)];
  if (notice.footer) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escape(notice.footer).slice(0, 1000) }] });
  return { text: [notice.title, notice.text].filter(Boolean).join(' - ').slice(0, 3000) || notice.footer, blocks };
}

export interface TicketCard {
  id: string;
  number: number;
  title: string;
  body: string;
  status: TicketStatus;
  priority: TicketPriority;
  assignee: string;
  requester: string;
  fields: readonly LabelledValue[];
  labels: readonly string[];
  link: string | null;
}

export interface TicketLabels {
  status: LabelledValue;
  priority: LabelledValue;
  requester: string;
  assignee: string;
  take: string;
  resolve: string;
  reopen: string;
  open: string;
  hint: string;
}

export function ticketBlocks(ticket: TicketCard, labels: TicketLabels): { text: string; blocks: Block[] } {
  const done = ticket.status === 'resolved';
  const title = `#${ticket.number} ${escape(ticket.title)}`;
  const head = `${done ? ':white_check_mark:' : PRIORITY_MARK[ticket.priority]} ${done ? `~${title}~` : `*${title}*`}`;
  const body = ticket.body ? toMrkdwn(ticket.body, null).slice(0, SECTION_LIMIT - head.length - 1) : '';
  const facts: LabelledValue[] = [
    labels.status,
    labels.priority,
    ...(ticket.requester ? [{ label: labels.requester, value: ticket.requester }] : []),
    ...(ticket.assignee ? [{ label: labels.assignee, value: ticket.assignee }] : []),
    ...ticket.fields,
  ];
  const buttons: Block[] = done
    ? [{ type: 'button', action_id: TICKET_REOPEN, value: ticket.id, text: { type: 'plain_text', text: labels.reopen } }]
    : [
        ...(ticket.status === 'open' ? [{ type: 'button', action_id: TICKET_TAKE, value: ticket.id, text: { type: 'plain_text', text: labels.take } }] : []),
        { type: 'button', action_id: TICKET_RESOLVE, style: 'primary', value: ticket.id, text: { type: 'plain_text', text: labels.resolve } },
      ];
  if (ticket.link) buttons.push({ type: 'button', action_id: 'wizmoni_open', url: ticket.link, text: { type: 'plain_text', text: labels.open } });
  const foot = [labels.hint, ...ticket.labels.map((label) => `\`${escape(label)}\``)].filter(Boolean).join('  ');
  const blocks: Block[] = [
    { type: 'section', text: { type: 'mrkdwn', text: [head, body].filter(Boolean).join('\n') } },
    ...fieldBlocks(facts),
    { type: 'actions', elements: buttons },
    ...(foot ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: foot.slice(0, 2000) }] }] : []),
  ];
  return { text: `#${ticket.number} ${ticket.title}`.slice(0, 3000), blocks };
}
