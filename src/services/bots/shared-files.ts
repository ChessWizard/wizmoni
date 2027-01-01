import { createHash } from 'node:crypto';
import type { SharedFile } from '@/core/bots/files';
import { readsShared, sharedLimit, sharedName } from '@/core/bots/files';
import type { SharedLimits } from '@/core/bots/limits';
import type { EngineFile } from '@/core/files/claude';
import { cleanFileName } from '@/core/files/model';
import { describeError } from '@/core/format/errors';
import type { HistoryTurn } from '@/services/claude/engines';
import { FileRefused, readContents } from '@/services/files/store';
import { SlackError } from '@/services/slack/api';
import { WhatsAppError } from '@/services/whatsapp/api';

export type FileReader = (file: SharedFile, limit: number) => Promise<Buffer>;

export interface SharedSource {
  place: string;
  read: FileReader;
}

export type SharedProblem = 'type' | 'size' | 'failed' | 'scope';

export interface SharedRefusal {
  problem: SharedProblem;
  name: string;
  detail: string;
}

export interface SharedRead {
  files: EngineFile[];
  refused: SharedRefusal[];
}

export interface RecentTurn extends HistoryTurn {
  shared?: SharedFile[];
}

const KEEP_MS = 10 * 60_000;
const KEEP_BYTES = 100_000_000;

interface Kept {
  file: EngineFile;
  at: number;
  bytes: number;
}

const kept = new Map<string, Kept>();

function remember(key: string, file: EngineFile, now: number): void {
  const bytes = file.data.length + (file.text?.length ?? 0);
  if (bytes > KEEP_BYTES / 2) return;
  kept.delete(key);
  kept.set(key, { file, at: now, bytes });
  let total = 0;
  for (const item of kept.values()) total += item.bytes;
  for (const [old, item] of kept) {
    if (total <= KEEP_BYTES && now - item.at <= KEEP_MS) break;
    kept.delete(old);
    total -= item.bytes;
  }
}

export function forgetSharedFiles(): void {
  kept.clear();
}

const animated = (data: Buffer) => data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 16) === 'WEBPVP8X' && (data[20] & 0x02) !== 0;

export function sharedFileOf(file: Pick<SharedFile, 'name' | 'mediaType'>, data: Buffer): EngineFile {
  const name = cleanFileName(sharedName(file), 'document');
  if (animated(data)) throw new FileRefused('files.error.type', { name });
  const contents = readContents(name, data);
  const words = contents.kind === 'text' ? contents.data.toString('utf8') : null;
  return { name, kind: contents.kind, mediaType: contents.mediaType, size: contents.data.length, width: contents.width, height: contents.height, data: words === null ? contents.data.toString('base64') : '', text: words };
}

function refusalOf(error: unknown): { problem: SharedProblem; detail: string } {
  if (error instanceof FileRefused) return { problem: error.key === 'files.error.size' || error.key === 'files.error.officeLarge' || error.key === 'files.error.side' ? 'size' : 'type', detail: error.key };
  if (error instanceof SlackError) return { problem: error.code === 'missing_scope' ? 'scope' : error.code === 'too_large' ? 'size' : 'failed', detail: error.message };
  if (error instanceof WhatsAppError) return { problem: error.code === 'too_large' ? 'size' : 'failed', detail: error.detail };
  return { problem: 'failed', detail: describeError(error) };
}

export async function readShared(files: readonly SharedFile[], source: SharedSource, limits: SharedLimits): Promise<SharedRead> {
  const out: SharedRead = { files: [], refused: [] };
  for (const file of files.slice(0, limits.files)) {
    const name = sharedName(file);
    const limit = sharedLimit(file, limits);
    if (!readsShared(file)) {
      out.refused.push({ problem: 'type', name, detail: file.mediaType });
      continue;
    }
    if (file.size !== null && file.size > limit) {
      out.refused.push({ problem: 'size', name, detail: `${file.size}` });
      continue;
    }
    const key = createHash('sha256').update(`${source.place}\n${file.id}`).digest('hex');
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at <= KEEP_MS) {
      out.files.push(hit.file);
      continue;
    }
    try {
      const found = sharedFileOf(file, await source.read(file, limit));
      remember(key, found, Date.now());
      out.files.push(found);
    } catch (error) {
      out.refused.push({ name, ...refusalOf(error) });
    }
  }
  return out;
}

export async function withSharedFiles(turns: readonly RecentTurn[], source: SharedSource | null, limits: SharedLimits): Promise<HistoryTurn[]> {
  const last = source ? turns.flatMap((turn, index) => (turn.shared?.some(readsShared) ? [index] : [])).slice(-limits.again) : [];
  const files = new Map<number, EngineFile[]>();
  if (source) for (const index of last) files.set(index, (await readShared(turns[index].shared ?? [], source, limits)).files);
  return turns.map(({ role, content }, index) => ({ role, content, ...(files.get(index)?.length ? { files: files.get(index) } : {}) }));
}
