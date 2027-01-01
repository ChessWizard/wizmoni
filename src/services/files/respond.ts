const INERT = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

export interface Range {
  from: number;
  to: number;
}

/** The one part of a file a player asks for, so that sound and film can be sought in; null for the whole file. */
export function byteRange(header: string | null, size: number): Range | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  const from = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const to = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return from <= to && from < size ? { from, to } : null;
}

const strict = (name: string) => encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`);

/** A stored or freshly made file as a response the browser neither guesses about nor runs. */
export function fileResponse(file: { body: Uint8Array; mediaType: string; name: string; download?: boolean; policy?: string; range?: Range | null; ranges?: boolean; keep?: boolean }): Response {
  const { range } = file;
  const body = range ? file.body.subarray(range.from, range.to + 1) : file.body;
  return new Response(new Uint8Array(body), {
    status: range ? 206 : 200,
    headers: {
      'content-type': file.download ? 'application/octet-stream' : file.mediaType,
      'content-length': String(body.length),
      'content-disposition': `${file.download ? 'attachment' : 'inline'}; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${strict(file.name)}`,
      'cache-control': file.keep === false ? 'private, no-store' : 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': file.policy ?? INERT,
      ...(file.ranges ? { 'accept-ranges': 'bytes' } : {}),
      ...(range ? { 'content-range': `bytes ${range.from}-${range.to}/${file.body.length}` } : {}),
    },
  });
}
