import type { StoreKind, StoredConversation, StoredMessage } from '@/core/bots/stores/model';
import { CONVERSATION_COLUMNS, MESSAGE_COLUMNS, byMark } from '@/core/bots/stores/model';
import type { StoreDriver, StoreSession } from '@/services/bots/stores/driver';

type Written<T> = T & { writtenAt: number };

/** Another database that only exists in the test: same rules as the real ones, and it can be switched off. */
export class MemoryStore implements StoreDriver {
  readonly kind: StoreKind = 'postgres';
  readonly conversations = new Map<string, Written<StoredConversation>>();
  readonly messages = new Map<string, Written<StoredMessage>>();
  created = false;
  mayCreate = true;
  failure: string | null = null;
  delayMs = 0;
  opened = 0;
  writes = 0;

  async open<T>(work: (session: StoreSession) => Promise<T>): Promise<T> {
    this.opened += 1;
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.failure) throw new Error(this.failure);
    return work(this.session());
  }

  texts(conversationId: string): string[] {
    return this.of(conversationId).map((row) => row.text);
  }

  private of(conversationId: string): Written<StoredMessage>[] {
    return [...this.messages.values()].filter((row) => row.conversationId === conversationId).sort((left, right) => byMark({ at: left.createdAt, id: left.id }, { at: right.createdAt, id: right.id }));
  }

  private keep<T extends { id: string }>(table: Map<string, Written<T>>, row: T, at: number): void {
    const known = table.get(row.id);
    if (!known || known.writtenAt <= at) table.set(row.id, { ...structuredClone(row), writtenAt: at });
  }

  private drop(test: (row: StoredConversation) => boolean): void {
    for (const row of [...this.conversations.values()].filter(test)) {
      for (const message of this.of(row.id)) this.messages.delete(message.id);
      this.conversations.delete(row.id);
    }
  }

  private session(): StoreSession {
    return {
      version: async () => 'Memory 1.0',
      columns: async () => (this.created ? { conversations: CONVERSATION_COLUMNS, messages: MESSAGE_COLUMNS } : { conversations: [], messages: [] }),
      create: async () => {
        if (!this.mayCreate) throw new Error('permission denied for schema public');
        this.created = true;
      },
      createSearch: async () => true,
      write: async (batch) => {
        this.writes += 1;
        batch.conversations.forEach((row) => this.keep(this.conversations, row, batch.at));
        batch.messages.forEach((row) => this.keep(this.messages, row, batch.at));
      },
      messages: async (botId, conversationId, page) => {
        const sign = page.order === 'asc' ? 1 : -1;
        return this.of(conversationId)
          .filter((row) => row.botId === botId && (page.before === null || row.createdAt < page.before) && (!page.roles || page.roles.includes(row.role)) && (!page.after || sign * byMark({ at: row.createdAt, id: row.id }, page.after) > 0))
          .sort((left, right) => sign * byMark({ at: left.createdAt, id: left.id }, { at: right.createdAt, id: right.id }))
          .slice(0, page.take)
          .map(({ writtenAt: _writtenAt, ...row }) => structuredClone(row));
      },
      search: async (botId, search, after, take) => {
        const wanted = search.query.toLowerCase();
        return [...this.conversations.values()]
          .filter((row) => row.botId === botId && row.channel !== 'meet' && (!search.channel || row.channel === search.channel) && (!search.contacts?.length || search.contacts.includes(row.contactKey)))
          .filter((row) => this.of(row.id).some((message) => message.text.toLowerCase().includes(wanted)))
          .map((row) => ({ at: row.lastMessageAt, id: row.id }))
          .filter((mark) => !after || byMark(mark, after) < 0)
          .sort((left, right) => byMark(right, left))
          .slice(0, take);
      },
      known: async (botId, _conversations, ids) => new Set(ids.filter((id) => this.messages.get(id)?.botId === botId)),
      remove: async (botId, removal) => {
        if (removal.kind === 'conversations') this.drop((row) => row.botId === botId && removal.ids.includes(row.id));
        else if (removal.kind === 'contacts') this.drop((row) => row.botId === botId && removal.ids.includes(row.contactKey) && row.createdAt < removal.before);
        else if (removal.kind === 'bot') this.drop((row) => row.botId === botId);
        else {
          for (const row of [...this.messages.values()]) if (row.botId === botId && row.createdAt < removal.before) this.messages.delete(row.id);
          for (const row of [...this.conversations.values()]) if (row.botId === botId && row.lastMessageAt < removal.before) this.conversations.delete(row.id);
        }
      },
      size: async (botId) => {
        const messages = [...this.messages.values()].filter((row) => row.botId === botId);
        return { conversations: [...this.conversations.values()].filter((row) => row.botId === botId).length, messages: messages.length, bytes: null, oldest: messages.length ? Math.min(...messages.map((row) => row.createdAt)) : null, about: false };
      },
    };
  }
}
