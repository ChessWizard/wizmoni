import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RELEASE_TOOL_FILE, TOOL_FILE } from '@/core/onprem/mail';
import { sha256Hex } from './crypto';

export const TOOL_FILES: readonly string[] = [TOOL_FILE, RELEASE_TOOL_FILE];

export async function readTool(name: string): Promise<{ data: Uint8Array<ArrayBuffer>; sha256: string } | null> {
  if (!TOOL_FILES.includes(name)) return null;
  try {
    const data = new Uint8Array(await readFile(/*turbopackIgnore: true*/ join(/*turbopackIgnore: true*/ process.cwd(), 'public', name)));
    return { data, sha256: sha256Hex(data) };
  } catch {
    return null;
  }
}
