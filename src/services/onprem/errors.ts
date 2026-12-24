import { describeError } from '@/core/format/errors';

export class OnpremError extends Error {
  constructor(
    readonly key: string,
    readonly detail: string | null = null,
  ) {
    super(detail ?? key);
    this.name = 'OnpremError';
  }
}

export function onpremFailure(error: unknown, fallback: string): { error: string; detail?: string } {
  if (error instanceof Error && 'key' in error && typeof error.key === 'string') return error.message === error.key ? { error: error.key } : { error: error.key, detail: error.message.slice(0, 300) };
  return { error: fallback, detail: describeError(error).slice(0, 300) };
}
