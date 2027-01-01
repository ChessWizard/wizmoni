import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';

export interface Failure {
  error: string;
  detail?: string;
}

export function isFailure(answer: unknown): answer is Failure {
  return typeof answer === 'object' && answer !== null && 'error' in answer && typeof answer.error === 'string';
}

/** Calls the server and turns an answer that never came into a failure that a form can show, so that what was typed stays. */
export async function reach<T>(call: () => Promise<T>): Promise<T | Failure> {
  try {
    return await call();
  } catch (error) {
    unstable_rethrow(error);
    if (unstable_isUnrecognizedActionError(error)) return { error: 'answer.outdated' };
    const digest = error instanceof Error && 'digest' in error ? error.digest : null;
    return typeof digest === 'string' ? { error: 'answer.failed', detail: digest } : { error: 'answer.lost' };
  }
}
