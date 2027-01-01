import type { BetaContentBlock, BetaContainerParams, BetaContentBlockParam } from '@anthropic-ai/sdk/resources/beta/messages';
import Anthropic, { toFile } from '@anthropic-ai/sdk';
import type { EngineFile } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import { PRODUCED_FILES_MAX, PRODUCED_MAX } from '@/core/files/produced';

export const CODE_TOOL = { type: 'code_execution_20250825' as const, name: 'code_execution' as const };

const SKILLS = (['pdf', 'docx', 'xlsx', 'pptx'] as const).map((id) => ({ type: 'anthropic' as const, skill_id: id, version: 'latest' }));

const INPUT_FILES_MAX = 20;
const INPUT_BYTES_MAX = 30_000_000;
const INPUT_KEPT_SECONDS = 3_600;

/** What one conversation on the API engine needs to run code at Anthropic and to keep the files that come out of it. */
export interface Sandbox {
  container: string | null;
  documents: boolean;
  keep: (file: { name: string; data: Buffer }) => Promise<{ file: FileView } | { error: string }>;
}

export function containerOf(id: string | null, documents: boolean): { container?: BetaContainerParams } {
  if (!id && !documents) return {};
  return { container: { ...(id ? { id } : {}), ...(documents ? { skills: SKILLS } : {}) } };
}

/** The files a command left for the person, in the order they came. */
export function producedIds(content: readonly BetaContentBlock[]): string[] {
  return content.flatMap((block) => {
    if (block.type === 'bash_code_execution_tool_result' && block.content.type === 'bash_code_execution_result') return block.content.content.map((file) => file.file_id);
    if (block.type === 'code_execution_tool_result' && 'content' in block.content) return block.content.content.map((file) => file.file_id);
    return [];
  });
}

/** What to do about a request the API refused: go on without the container, without the sandbox, or not at all. */
export function sandboxRefusal(error: unknown, container: string | null): 'container' | 'sandbox' | null {
  if (!(error instanceof Anthropic.BadRequestError) && !(error instanceof Anthropic.NotFoundError) && !(error instanceof Anthropic.PermissionDeniedError)) return null;
  const text = error.message;
  if (container && /container/i.test(text)) return 'container';
  return /code[_ ]execution|container|skill/i.test(text) ? 'sandbox' : null;
}

/** Puts the attached files into the sandbox as well. A file that cannot be placed there is still read by Claude from the message. */
export async function placeInputs(client: Anthropic, files: readonly EngineFile[], signal?: AbortSignal): Promise<string[]> {
  let room = INPUT_BYTES_MAX;
  const chosen = files.slice(0, INPUT_FILES_MAX).filter((file) => (room -= file.size) >= 0);
  const placed = await Promise.all(
    chosen.map(async (file) => {
      try {
        const data = file.text === null ? Buffer.from(file.data, 'base64') : Buffer.from(file.text, 'utf8');
        const uploaded = await client.files.upload({ file: await toFile(data, file.name, { type: file.mediaType }), expires_in_seconds: INPUT_KEPT_SECONDS }, signal ? { signal } : undefined);
        return uploaded.id;
      } catch {
        return null;
      }
    }),
  );
  return placed.filter((id): id is string => id !== null);
}

export const inputBlocks = (ids: readonly string[]): BetaContentBlockParam[] => ids.map((id) => ({ type: 'container_upload', file_id: id }));

export async function forget(client: Anthropic, ids: readonly string[]): Promise<void> {
  await Promise.allSettled(ids.map((id) => client.files.delete(id)));
}

export interface Collected {
  files: FileView[];
  errors: string[];
}

/** Brings the finished files over and deletes them at Anthropic. Of two files with one name the later one counts. */
export async function collectProduced(client: Anthropic, ids: readonly string[], keep: Sandbox['keep']): Promise<Collected> {
  const out: Collected = { files: [], errors: [] };
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  const named = new Map<string, { id: string; size: number }>();
  for (const id of unique) {
    try {
      const facts = await client.files.retrieveMetadata(id);
      named.delete(facts.filename);
      named.set(facts.filename, { id, size: facts.size_bytes });
    } catch (error) {
      out.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const all = [...named];
  if (all.length > PRODUCED_FILES_MAX) out.errors.push(`Only the first ${PRODUCED_FILES_MAX} of ${all.length} files were kept.`);
  for (const [name, { id, size }] of all.slice(0, PRODUCED_FILES_MAX)) {
    if (size > PRODUCED_MAX) {
      out.errors.push(`${name} is too large to keep: at most ${Math.floor(PRODUCED_MAX / 1_000_000)} MB.`);
      continue;
    }
    try {
      const response = await client.files.download(id);
      const saved = await keep({ name, data: Buffer.from(await response.arrayBuffer()) });
      if ('error' in saved) out.errors.push(saved.error);
      else out.files.push(saved.file);
    } catch (error) {
      out.errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  await forget(client, unique);
  return out;
}
