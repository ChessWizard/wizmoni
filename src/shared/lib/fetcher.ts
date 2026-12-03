import { withBasePath } from '@/shared/lib/base-path';

/** The SWR fetcher: JSON, no cache, and an error that carries the status. */
export class FetchError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(withBasePath(url), { cache: 'no-store' });
  if (!response.ok) throw new FetchError(response.status, await response.text().catch(() => ''));
  return (await response.json()) as T;
}
