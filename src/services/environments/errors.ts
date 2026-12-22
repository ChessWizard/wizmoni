import { describeError } from '@/core/format/errors';

export class EnvError extends Error {
  constructor(
    readonly key: string,
    readonly detail: string | null = null,
  ) {
    super(detail ?? key);
    this.name = 'EnvError';
  }
}

export function envFailure(error: unknown, fallback: string): { key: string; detail: string | null } {
  if (error instanceof EnvError) return { key: error.key, detail: error.detail };
  if (error instanceof Error && 'key' in error && typeof error.key === 'string') return { key: error.key, detail: error.message === error.key ? null : error.message.slice(0, 300) };
  return { key: fallback, detail: describeError(error).slice(0, 300) };
}
