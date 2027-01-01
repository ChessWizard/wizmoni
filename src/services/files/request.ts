import { z } from 'zod';
import type { EngineFile } from '@/core/files/claude';
import { FILE_LIMITS } from '@/core/files/model';
import { translateDynamic } from '@/shared/i18n/translate';
import { getLocale } from '@/services/panel/locale';
import { ClaudeRefused } from '@/core/claude/refusal';
import type { Claim } from './store';
import { FileRefused, claimFiles, engineFiles, fileIds } from './store';

export const fileIdsSchema = z.array(z.string().min(1).max(64)).max(FILE_LIMITS.perMessage).default([]);

const isFileError = (text: string) => text.startsWith('files.error.');

export async function withClaimedFiles<T>(ids: readonly string[], claim: Claim, run: (ids: readonly string[]) => Promise<T>): Promise<T | { error: string }> {
  const wanted = fileIds(ids);
  if (!wanted.length) return run([]);
  const locale = await getLocale();
  const plain = (key: string, params?: Record<string, string | number>) => ({ error: translateDynamic(locale, key, params, key) });
  try {
    await claimFiles(wanted, claim);
    const result = await run(wanted);
    if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' && isFileError(result.error)) return { ...result, ...plain(result.error) };
    return result;
  } catch (error) {
    if (error instanceof FileRefused || error instanceof ClaudeRefused) return plain(error.key, error.params);
    if (error instanceof Error && isFileError(error.message)) return plain(error.message);
    throw error;
  }
}

export function withRequestFiles<T>(ids: readonly string[], claim: Claim, run: (files: EngineFile[]) => Promise<T>): Promise<T | { error: string }> {
  return withClaimedFiles(ids, claim, async (wanted) => run(await engineFiles(wanted)));
}
