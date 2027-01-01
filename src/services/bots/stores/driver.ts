import type { FoundColumns, Mark, MessagePage, Removal, StoreKind, StoreSize, StoreWrite, StoredMessage, TalkSearch } from '@/core/bots/stores/model';

export interface StoreSession {
  version(): Promise<string>;
  columns(): Promise<FoundColumns>;
  create(): Promise<void>;
  createSearch(): Promise<boolean>;
  write(batch: StoreWrite): Promise<void>;
  messages(botId: string, conversationId: string, page: MessagePage): Promise<StoredMessage[]>;
  search(botId: string, search: TalkSearch, after: Mark | null, take: number): Promise<Mark[]>;
  known(botId: string, conversations: readonly string[], ids: readonly string[]): Promise<Set<string>>;
  remove(botId: string, removal: Removal): Promise<void>;
  size(botId: string): Promise<StoreSize>;
}

export interface StoreDriver {
  readonly kind: StoreKind;
  open<T>(work: (session: StoreSession) => Promise<T>, timeoutMs?: number): Promise<T>;
}
