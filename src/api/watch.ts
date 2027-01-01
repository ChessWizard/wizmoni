import type { BotConversation, BotMessage } from '@prisma/client';
import { latestMessages } from '@/services/bots/conversation-reads';
import { prisma } from '@/services/db/client';

const EVERY_MS = 1_000;
const RECENT = 30;
const CATCH_UP = 200;

export interface Change {
  conversation: BotConversation;
  messages: BotMessage[];
}

interface Watcher {
  conversationId: string;
  seen: Set<string>;
  stamp: string;
  tell: (change: Change | null) => void;
}

function stampOf(row: BotConversation, now: number): string {
  return [row.lastMessageAt.getTime(), row.messageCount, row.status, row.title, row.contactName, row.busyUntil && row.busyUntil.getTime() > now ? 'busy' : ''].join('|');
}

async function sinceMessage(conversationId: string, after: string): Promise<BotMessage[] | null> {
  const mark = await prisma.botMessage.findFirst({ where: { id: after, conversationId }, select: { createdAt: true } });
  if (!mark) return null;
  return prisma.botMessage.findMany({ where: { conversationId, createdAt: { gte: mark.createdAt }, id: { not: after } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: CATCH_UP });
}

/**
 * Tells listeners what changes in their conversations. However many people listen, one question a
 * second goes to the database, and messages are read only for conversations that moved.
 */
export class ConversationHub {
  private readonly watchers = new Set<Watcher>();
  private timer: NodeJS.Timeout | null = null;
  private looking = false;

  constructor(private readonly every = EVERY_MS) {}

  get size(): number {
    return this.watchers.size;
  }

  async watch(conversation: BotConversation, after: string | null, tell: Watcher['tell']): Promise<() => void> {
    const [recent, missed] = await Promise.all([latestMessages(conversation.id, RECENT), after ? sinceMessage(conversation.id, after) : null]);
    const seen = new Set([...recent, ...(missed ?? [])].map((row) => row.id));
    if (after) seen.add(after);
    const watcher: Watcher = { conversationId: conversation.id, seen, stamp: stampOf(conversation, Date.now()), tell };
    tell({ conversation, messages: missed ?? [] });
    this.watchers.add(watcher);
    this.timer ??= setInterval(() => void this.look(), this.every);
    this.timer.unref?.();
    return () => this.drop(watcher);
  }

  stop(): void {
    for (const watcher of [...this.watchers]) {
      watcher.tell(null);
      this.drop(watcher);
    }
  }

  private drop(watcher: Watcher): void {
    this.watchers.delete(watcher);
    if (this.watchers.size || !this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  async look(now = Date.now()): Promise<void> {
    if (this.looking || !this.watchers.size) return;
    this.looking = true;
    try {
      const ids = [...new Set([...this.watchers].map((watcher) => watcher.conversationId))];
      const rows = new Map((await prisma.botConversation.findMany({ where: { id: { in: ids } } })).map((row) => [row.id, row]));
      const moved = new Set([...this.watchers].filter((watcher) => rows.has(watcher.conversationId) && stampOf(rows.get(watcher.conversationId) as BotConversation, now) !== watcher.stamp).map((watcher) => watcher.conversationId));
      const messages = new Map(await Promise.all([...moved].map(async (id) => [id, await latestMessages(id, RECENT)] as const)));
      for (const watcher of [...this.watchers]) {
        const row = rows.get(watcher.conversationId);
        if (!row) {
          if (ids.includes(watcher.conversationId)) {
            watcher.tell(null);
            this.drop(watcher);
          }
          continue;
        }
        const stamp = stampOf(row, now);
        if (stamp === watcher.stamp) continue;
        const fresh = (messages.get(row.id) ?? []).filter((item) => !watcher.seen.has(item.id));
        fresh.forEach((item) => watcher.seen.add(item.id));
        watcher.stamp = stamp;
        watcher.tell({ conversation: row, messages: fresh });
      }
    } catch {
      return;
    } finally {
      this.looking = false;
    }
  }
}
