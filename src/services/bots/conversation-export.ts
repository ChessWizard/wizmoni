import type { BotConversation, BotMessage } from '@prisma/client';
import type { ExportedMessage, ExportedTalk, TalkFormat, TalkWords } from '@/core/bots/export';
import { talkWriter } from '@/core/bots/export';
import { mergedPage } from '@/core/bots/stores/model';
import { prisma } from '@/services/db/client';
import type { ConversationFilter } from './conversation-reads';
import { conversationIds, messageMark, messageRow, messageRows } from './conversation-reads';
import { olderOf } from './stores/read';

const TALKS = 50;
const TOGETHER = 2_000;
const PAGE = 500;
const CHUNK = 64 * 1024;

export type TalkPiece = { talk: BotConversation } | { messages: BotMessage[] };

/** Short conversations are read many at once; a long one goes alone, page by page. */
function groupsOf(rows: readonly BotConversation[]): BotConversation[][] {
  const groups: BotConversation[][] = [];
  let count = 0;
  for (const row of rows) {
    const last = groups.at(-1);
    if (last && count + row.messageCount <= TOGETHER) {
      last.push(row);
      count += row.messageCount;
    } else {
      groups.push([row]);
      count = row.messageCount;
    }
  }
  return groups;
}

async function together(rows: readonly BotConversation[]): Promise<Map<string, BotMessage[]>> {
  const [here, older] = await Promise.all([prisma.botMessage.findMany({ where: { conversationId: { in: rows.map((row) => row.id) } } }), olderOf(rows)]);
  const found = new Map<string, BotMessage[]>(rows.map((row) => [row.id, []]));
  for (const message of here) found.get(message.conversationId)?.push(message);
  for (const [id, own] of found) found.set(id, mergedPage([own, (older.get(id) ?? []).map(messageRow)], messageMark, 'asc', Number.MAX_SAFE_INTEGER).rows);
  return found;
}

/** Every conversation the filter shows, or the chosen ones, each followed by its messages. Throws StoreUnreachable instead of leaving something out. */
export async function* talkPieces(botId: string, filter: ConversationFilter, chosen: readonly string[] = []): AsyncGenerator<TalkPiece> {
  const ids = chosen.length ? [...chosen] : await conversationIds(botId, filter);
  for (let at = 0; at < ids.length; at += TALKS) {
    const part = ids.slice(at, at + TALKS);
    const rows = new Map((await prisma.botConversation.findMany({ where: { botId, id: { in: part } } })).map((row) => [row.id, row]));
    for (const group of groupsOf(part.flatMap((id) => rows.get(id) ?? []))) {
      if (group.length > 1) {
        const messages = await together(group);
        for (const talk of group) {
          yield { talk };
          yield { messages: messages.get(talk.id) ?? [] };
        }
        continue;
      }
      yield { talk: group[0] };
      let cursor: string | null = null;
      do {
        const page: { rows: BotMessage[]; next: string | null } = await messageRows(group[0], { cursor, order: 'asc', take: PAGE });
        yield { messages: page.rows };
        cursor = page.next;
      } while (cursor);
    }
  }
}

const exportedTalk = (row: BotConversation): ExportedTalk => ({ id: row.id, channel: row.provider, status: row.status, title: row.title, person: row.contactName, personId: row.contactKey, startedAt: row.createdAt.getTime(), lastMessageAt: row.lastMessageAt.getTime() });
const exportedMessage = ({ id, role, author, text, meta, createdAt }: BotMessage): ExportedMessage => ({ id, role, author, text, meta, at: createdAt.getTime() });

export async function* exportConversations(botId: string, filter: ConversationFilter, chosen: readonly string[], format: TalkFormat, words: TalkWords): AsyncGenerator<string> {
  const writer = talkWriter(format, words);
  let text = writer.head;
  let talk: ExportedTalk | null = null;
  let first = true;
  let empty = true;
  for await (const piece of talkPieces(botId, filter, chosen)) {
    if ('talk' in piece) {
      if (talk) text += writer.close;
      talk = exportedTalk(piece.talk);
      text += writer.open(talk, first);
      first = false;
      empty = true;
    } else if (talk && piece.messages.length) {
      text += writer.messages(talk, piece.messages.map(exportedMessage), empty);
      empty = false;
    }
    if (text.length < CHUNK) continue;
    yield text;
    text = '';
  }
  yield `${text}${talk ? writer.close : ''}${writer.tail}`;
}
