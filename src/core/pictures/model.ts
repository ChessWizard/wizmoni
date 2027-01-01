export const PICTURE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
} as const;

export type PictureType = keyof typeof PICTURE_TYPES;

export const PICTURE_ACCEPT = [...Object.keys(PICTURE_TYPES), '.svg'].join(',');
export const PICTURE_BYTES_MAX = 15_000_000;
export const PICTURE_BYTES_HEAVY = 1_000_000;
export const PICTURE_NAME_MAX = 120;
export const PICTURE_ROUTE = '/v1/pictures/';

const REF = /^picture:([a-z0-9]{16,40})\.([a-z0-9]{3,4})$/;
const FILE = /^([a-z0-9]{16,40})\.([a-z0-9]{3,4})$/;
const REFS = /picture:[a-z0-9]{16,40}\.[a-z0-9]{3,4}/g;

export const isPictureRef = (value: unknown): value is string => typeof value === 'string' && REF.test(value);

export const isPictureType = (value: string): value is PictureType => Object.hasOwn(PICTURE_TYPES, value);

export const pictureRef = (id: string, type: PictureType): string => `picture:${id}.${PICTURE_TYPES[type]}`;

export const pictureId = (value: string): string | null => (REF.exec(value) ?? FILE.exec(value))?.[1] ?? null;

export const pictureFile = (value: string): string => value.replace(/^picture:/, '');

export function pictureAddress(value: string, apiUrl: string): string {
  return REF.test(value) ? `${apiUrl.replace(/\/+$/, '')}${PICTURE_ROUTE}${pictureFile(value)}` : value;
}

export const pictureRefsIn = (value: unknown): string[] => [...new Set(JSON.stringify(value ?? null).match(REFS) ?? [])];

export function withPictures<T>(value: T, shown: (ref: string) => string | undefined): T {
  if (isPictureRef(value)) return shown(value) as T;
  if (Array.isArray(value)) return value.map((item) => withPictures(item, shown)) as T;
  if (typeof value !== 'object' || value === null) return value;
  const rows = Object.entries(value).map(([name, item]) => [name, withPictures(item, shown)] as const);
  return Object.fromEntries(rows.filter(([name, item]) => item !== undefined || (value as Record<string, unknown>)[name] === undefined)) as T;
}

const FILM = /^data:video\/|\.(?:mp4|webm)(?:[?#]|$)/i;

export const isFilm = (address: string): boolean => FILM.test(address);

export interface PictureView {
  id: string;
  ref: string;
  name: string;
  mediaType: PictureType;
  size: number;
  width: number | null;
  height: number | null;
  isMoving: boolean;
  createdAt: string;
}
