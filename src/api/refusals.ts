import { ApiProblem } from '@/core/api/problems';
import { StoreUnreachable } from '@/services/bots/stores/read';

/** What the caller is told about an error, or null when it is one only the log should know about. */
export function toldProblem(error: unknown): ApiProblem | null {
  if (error instanceof ApiProblem) return error;
  if (error instanceof StoreUnreachable) return new ApiProblem('unavailable', 'The database that keeps the older messages of this bot does not answer. Try again later.', { retryAfter: 30 });
  return null;
}

export const errorEvent = ({ type, code, message }: ApiProblem) => ({ type: 'error' as const, error: { type, code, message } });
