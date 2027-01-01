import { csvCell, csvOf } from '../format/csv';
import { sharedFiles } from './files';

export const TALK_FORMATS = ['csv', 'jsonl', 'json'] as const;
export type TalkFormat = (typeof TALK_FORMATS)[number];

export const TALK_TYPES: Record<TalkFormat, string> = { csv: 'text/csv; charset=utf-8', jsonl: 'application/x-ndjson; charset=utf-8', json: 'application/json; charset=utf-8' };

export const TALK_COLUMNS = ['conversation', 'channel', 'status', 'title', 'person', 'personId', 'time', 'role', 'author', 'text', 'files'] as const;
export type TalkColumn = (typeof TALK_COLUMNS)[number];

export interface ExportedMessage {
  id: string;
  role: string;
  author: string;
  text: string;
  at: number;
  meta: unknown;
}

export interface ExportedTalk {
  id: string;
  channel: string;
  status: string;
  title: string;
  person: string;
  personId: string;
  startedAt: number;
  lastMessageAt: number;
}

export interface TalkWords {
  columns: Record<TalkColumn, string>;
  channel: (value: string) => string;
  status: (value: string) => string;
  role: (value: string) => string;
  time: (at: number) => string;
}

export interface TalkWriter {
  head: string;
  open: (talk: ExportedTalk, first: boolean) => string;
  messages: (talk: ExportedTalk, messages: readonly ExportedMessage[], first: boolean) => string;
  close: string;
  tail: string;
}

const namesOf = (meta: unknown) => sharedFiles(meta).map((file) => file.name);
const line = (cells: readonly string[]) => `${cells.map(csvCell).join(',')}\r\n`;

function opened({ person, personId, startedAt, lastMessageAt, ...talk }: ExportedTalk): string {
  const text = JSON.stringify({ ...talk, person: { name: person, id: personId }, startedAt: new Date(startedAt).toISOString(), lastMessageAt: new Date(lastMessageAt).toISOString() });
  return `${text.slice(0, -1)},"messages":[`;
}

function plain({ at, meta, ...message }: ExportedMessage): string {
  const files = namesOf(meta);
  return JSON.stringify({ ...message, at: new Date(at).toISOString(), ...(files.length ? { files } : {}) });
}

const listed = (messages: readonly ExportedMessage[], first: boolean) => (messages.length ? `${first ? '' : ','}${messages.map(plain).join(',')}` : '');

/** Conversations as text that is written piece by piece, so neither many of them nor a very long one has to fit in memory. */
export function talkWriter(format: TalkFormat, words: TalkWords): TalkWriter {
  if (format === 'jsonl') return { head: '', open: opened, messages: (_talk, messages, first) => listed(messages, first), close: ']}\n', tail: '' };
  if (format === 'json') return { head: '[', open: (talk, first) => `${first ? '\n' : ',\n'}${opened(talk)}`, messages: (_talk, messages, first) => listed(messages, first), close: ']}', tail: '\n]\n' };
  return {
    head: csvOf([TALK_COLUMNS.map((column) => words.columns[column])]),
    open: () => '',
    messages: (talk, messages) =>
      messages
        .map((message) => line([talk.id, words.channel(talk.channel), words.status(talk.status), talk.title, talk.person, talk.personId, words.time(message.at), words.role(message.role), message.author, message.text, namesOf(message.meta).join('; ')]))
        .join(''),
    close: '',
    tail: '',
  };
}
