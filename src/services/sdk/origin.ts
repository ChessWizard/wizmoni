import { normalizeOrigin } from '@/core/api/origins';

/** The address of the console as the browser of this person sees it. */
export function consoleOrigin(headers: Pick<Headers, 'get'>): string | null {
  const origin = headers.get('origin');
  return origin && origin !== 'null' ? normalizeOrigin(origin) : null;
}
