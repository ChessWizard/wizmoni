import type { EngineFile } from '@/core/files/claude';
import { FILES_ONLY, fileTokens, handedBack, keptFiles } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import { firstFitting, historyRoom, limitsOf, tokensAbout } from '@/core/claude/limits';
import { engineFiles, filesOfMessages } from '@/services/files/store';
import type { HistoryTurn } from './engines';

export interface StoredMessage {
  id: string;
  role: string;
  content: string;
}

export interface ChatHistory {
  turns: HistoryTurn[];
  lead: string;
  left: number;
}

export interface HistoryOptions {
  model: string;
  asked: number;
  filesOf?: (ids: readonly string[]) => Promise<Map<string, FileView[]>>;
}

const names = (files: readonly { name: string }[]) => files.map((file) => file.name).join(', ');

const MADE_TEXT = 40_000;

/** A file of Claude's goes back as the text it was made from, so it is weighed as text and not as pages or pixels. */
const weighed = (file: FileView): FileView => (file.kind === 'text' ? file : { ...file, kind: 'text', size: Math.min(file.size, MADE_TEXT) });

function handedOver(files: readonly EngineFile[], dropped: readonly FileView[]): string {
  const parts = files.map(handedBack);
  if (dropped.length) parts.push(`(not repeated here: ${names(dropped)})`);
  return parts.length ? `<files_you_handed_over>\n${parts.join('\n')}\n</files_you_handed_over>` : '';
}

function withinRoom(messages: readonly StoredMessage[], room: number): { rows: StoredMessage[]; left: number } {
  const all = messages.filter((message) => message.role === 'user' || message.role === 'assistant');
  let first = firstFitting(all.map((message) => tokensAbout(message.content.length)), room);
  if (first) while (first < all.length && all[first].role !== 'user') first += 1;
  return { rows: all.slice(first), left: first };
}

export async function chatHistory(messages: readonly StoredMessage[], current: readonly EngineFile[], options: HistoryOptions): Promise<ChatHistory> {
  const limits = limitsOf(options.model);
  const room = historyRoom(limits, tokensAbout(options.asked) + current.reduce((sum, file) => sum + fileTokens(file), 0));
  const { rows, left } = withinRoom(messages, room);
  const spoken = rows.reduce((sum, row) => sum + tokensAbout(row.content.length), 0);
  const found = await (options.filesOf ?? filesOfMessages)(rows.map((row) => row.id));
  const byMessage = new Map(rows.map((row) => [row.id, row.role === 'assistant' ? (found.get(row.id) ?? []).map(weighed) : (found.get(row.id) ?? [])]));
  const kept = keptFiles(byMessage, rows.map((row) => row.id).reverse(), current, { limits, tokens: Math.max(0, room - spoken) });
  const loaded = new Map<string, EngineFile[]>();
  for (const row of rows) {
    const ids = (byMessage.get(row.id) ?? []).filter((file) => kept.has(file.id)).map((file) => file.id);
    if (ids.length) loaded.set(row.id, await engineFiles(ids));
  }
  const turns: HistoryTurn[] = [];
  let lead = left ? `(The first ${left} messages of this conversation are not repeated here.)` : '';
  for (const row of rows) {
    const own = byMessage.get(row.id) ?? [];
    const dropped = own.filter((file) => !kept.has(file.id));
    const files = loaded.get(row.id) ?? [];
    if (row.role === 'assistant') {
      lead = [lead, handedOver(files, dropped)].filter(Boolean).join('\n\n');
      if (row.content.trim()) turns.push({ role: 'assistant', content: row.content });
      continue;
    }
    const parts = [lead, dropped.length ? `(Attached here earlier and no longer sent: ${names(dropped)})` : '', row.content || FILES_ONLY];
    turns.push({ role: 'user', content: parts.filter(Boolean).join('\n\n'), ...(files.length ? { files } : {}) });
    lead = '';
  }
  return { turns, lead, left };
}
