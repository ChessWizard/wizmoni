import { z } from 'zod';

export const VIEW_NAME_MAX = 60;
export const VIEW_PATH_MAX = 300;
export const VIEW_SEARCH_MAX = 2000;
export const MAX_VIEWS_PER_USER = 200;

const PATH = /^(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._~%@:+,=-]+)*$/;
const SEARCH = /^(?:\?[^#\s]*)?$/;

export const viewPathSchema = z.string().max(VIEW_PATH_MAX, 'views.error.path').regex(PATH, 'views.error.path');
export const viewSearchSchema = z.string().max(VIEW_SEARCH_MAX, 'views.error.search').regex(SEARCH, 'views.error.search');

export const viewInputSchema = z.object({
  name: z.string().trim().min(1, 'views.error.name').max(VIEW_NAME_MAX, 'views.error.name'),
  path: viewPathSchema,
  search: viewSearchSchema.transform((value) => normalizeSearch(value)),
  shared: z.boolean().default(false),
  pinned: z.boolean().default(false),
});
export type ViewInput = z.infer<typeof viewInputSchema>;

export interface ViewLocation {
  path: string;
  search: string;
}

export function normalizeSearch(search: string): string {
  const raw = search.startsWith('?') ? search.slice(1) : search;
  if (!raw) return '';
  const params = new URLSearchParams(raw);
  const pairs = [...params.entries()].filter(([key, value]) => key !== '' && value !== '');
  if (!pairs.length) return '';
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `?${new URLSearchParams(pairs).toString()}`;
}

export function viewOf(pathname: string, search: string, slug: string): ViewLocation | null {
  const prefix = `/p/${slug}`;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  const path = pathname.slice(prefix.length).replace(/\/+$/, '');
  if (!PATH.test(path) || path.length > VIEW_PATH_MAX) return null;
  const normalized = normalizeSearch(search);
  if (!SEARCH.test(normalized) || normalized.length > VIEW_SEARCH_MAX) return null;
  return { path, search: normalized };
}

export function viewHref(slug: string, view: ViewLocation): string {
  return `/p/${slug}${view.path}${view.search}`;
}

export function sameView(a: ViewLocation, b: ViewLocation): boolean {
  return a.path === b.path && normalizeSearch(a.search) === normalizeSearch(b.search);
}

export function samePage(a: ViewLocation, b: ViewLocation): boolean {
  return a.path === b.path;
}

export function viewSection(path: string): string {
  const [first] = path.split('/').filter(Boolean);
  return first ?? '';
}
