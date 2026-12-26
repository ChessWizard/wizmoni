import type { EngineFile } from '@/core/files/claude';
import { FILES_ONLY, inlineFile, keptFiles } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import { engineFiles, filesOfMessages } from '@/services/files/store';
import type { HistoryTurn } from './engines';

const TURNS = 20;

export interface StoredMessage {
  id: string;
  role: string;
  content: string;
}

export interface ChatHistory {
  turns: HistoryTurn[];
  lead: string;
}

const names = (files: readonly { name: string }[]) => files.map((file) => file.name).join(', ');

function handedOver(files: readonly EngineFile[], dropped: readonly FileView[]): string {
  const parts = files.map((file) => inlineFile({ name: file.name, text: file.text }));
  if (dropped.length) parts.push(`(not repeated here: ${names(dropped)})`);
  return parts.length ? `<files_you_handed_over>\n${parts.join('\n')}\n</files_you_handed_over>` : '';
}

export async function chatHistory(messages: readonly StoredMessage[], current: readonly EngineFile[], filesOf: (ids: readonly string[]) => Promise<Map<string, FileView[]>> = filesOfMessages): Promise<ChatHistory> {
  const rows = messages.filter((message) => message.role === 'user' || message.role === 'assistant').slice(-TURNS);
  const byMessage = await filesOf(rows.map((row) => row.id));
  const kept = keptFiles(byMessage, rows.map((row) => row.id).reverse(), current);
  const loaded = new Map<string, EngineFile[]>();
  for (const row of rows) {
    const ids = (byMessage.get(row.id) ?? []).filter((file) => kept.has(file.id)).map((file) => file.id);
    if (ids.length) loaded.set(row.id, await engineFiles(ids));
  }
  const turns: HistoryTurn[] = [];
  let lead = '';
  for (const row of rows) {
    const own = byMessage.get(row.id) ?? [];
    const dropped = own.filter((file) => !kept.has(file.id));
    const files = loaded.get(row.id) ?? [];
    if (row.role === 'assistant') {
      lead = handedOver(files, dropped);
      if (row.content.trim()) turns.push({ role: 'assistant', content: row.content });
      continue;
    }
    const parts = [lead, dropped.length ? `(Attached here earlier and no longer sent: ${names(dropped)})` : '', row.content || FILES_ONLY];
    turns.push({ role: 'user', content: parts.filter(Boolean).join('\n\n'), ...(files.length ? { files } : {}) });
    lead = '';
  }
  return { turns, lead };
}
