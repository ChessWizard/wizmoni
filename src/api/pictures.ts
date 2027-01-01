import { PICTURE_ROUTE } from '@/core/pictures/model';
import { byteRange } from '@/services/files/respond';
import type { PictureContent } from '@/services/pictures/store';
import { pictureContent } from '@/services/pictures/store';
import type { ApiRequest, ApiResponse } from './http';
import { BASE_HEADERS, jsonResponse } from './http';

const KEPT_BYTES = 48_000_000;
const KEPT_MS = 10 * 60_000;

export class PictureShelf {
  private readonly kept = new Map<string, { picture: PictureContent; until: number }>();
  private bytes = 0;

  constructor(
    private readonly read: (file: string) => Promise<PictureContent | null> = pictureContent,
    private readonly now: () => number = Date.now,
  ) {}

  async find(file: string): Promise<PictureContent | null> {
    const known = this.kept.get(file);
    if (known) this.take(file);
    if (known && known.until > this.now()) {
      this.put(file, known.picture, known.until);
      return known.picture;
    }
    const picture = await this.read(file);
    if (picture) this.put(file, picture, this.now() + KEPT_MS);
    return picture;
  }

  private put(file: string, picture: PictureContent, until: number): void {
    this.take(file);
    this.kept.set(file, { picture, until });
    this.bytes += picture.data.length;
    for (const [oldest] of this.kept) {
      if (this.bytes <= KEPT_BYTES) break;
      this.take(oldest);
    }
  }

  private take(file: string): void {
    this.bytes -= this.kept.get(file)?.picture.data.length ?? 0;
    this.kept.delete(file);
  }
}

const SHOWN_ANYWHERE = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };
const INERT = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox";

export const isPicturePath = (path: string): boolean => path.startsWith(PICTURE_ROUTE);

export async function pictureResponse(request: Pick<ApiRequest, 'path' | 'header'>, shelf: PictureShelf): Promise<ApiResponse> {
  let picture: PictureContent | null;
  try {
    picture = await shelf.find(request.path.slice(PICTURE_ROUTE.length));
  } catch {
    return jsonResponse(503, { ok: false, reason: 'database' }, SHOWN_ANYWHERE);
  }
  if (!picture) return jsonResponse(404, { ok: false, reason: 'missing' }, SHOWN_ANYWHERE);
  const { data, mediaType, sha256 } = picture;
  const etag = `"${sha256.slice(0, 32)}"`;
  const headers = { ...BASE_HEADERS, ...SHOWN_ANYWHERE, etag, 'cache-control': 'public, max-age=31536000, immutable', 'content-security-policy': INERT, 'accept-ranges': 'bytes' };
  if (request.header('if-none-match') === etag) return { status: 304, headers, body: null };
  const range = byteRange(request.header('range'), data.length);
  const body = range ? data.subarray(range.from, range.to + 1) : data;
  return { status: range ? 206 : 200, headers: { ...headers, 'content-type': mediaType, 'content-length': String(body.length), ...(range ? { 'content-range': `bytes ${range.from}-${range.to}/${data.length}` } : {}) }, body };
}
