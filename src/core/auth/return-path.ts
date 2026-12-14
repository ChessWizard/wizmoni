const MAX_RETURN_PATH = 300;

export const RETURN_PATH_HEADER = 'x-wizmoni-return-path';

export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const path = value.trim();
  if (!path || path.length > MAX_RETURN_PATH) return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(path)) return null;
  if (/^\/(?:login|api)(?:[/?#]|$)/.test(path)) return null;
  return path;
}

export function loginPathFor(path: string): string {
  const safe = safeReturnPath(path);
  return safe && safe !== '/' ? `/login?next=${encodeURIComponent(safe)}` : '/login';
}

export function returnPathOf(url: { pathname: string; searchParams: URLSearchParams }): string | null {
  const params = new URLSearchParams(url.searchParams);
  params.delete('_rsc');
  const query = params.toString();
  return safeReturnPath(query ? `${url.pathname}?${query}` : url.pathname);
}
