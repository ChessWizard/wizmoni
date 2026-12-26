export interface TarEntry {
  path: string;
  size: number;
  data: Uint8Array;
}

const BLOCK = 512;
const decoder = new TextDecoder();

function text(block: Uint8Array, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return decoder.decode(end === -1 ? slice : slice.subarray(0, end));
}

function octal(block: Uint8Array, start: number, length: number): number {
  if (block[start] & 0x80) {
    let value = block[start] & 0x7f;
    for (let index = start + 1; index < start + length; index += 1) value = value * 256 + block[index];
    return value;
  }
  const parsed = parseInt(text(block, start, length).trim() || '0', 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

function paxPath(data: Uint8Array): string | null {
  const body = decoder.decode(data);
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(' ', at);
    const length = Number(body.slice(at, space));
    if (space === -1 || !Number.isInteger(length) || length <= 0) return null;
    const record = body.slice(space + 1, at + length - 1);
    if (record.startsWith('path=')) return record.slice(5);
    at += length;
  }
  return null;
}

export function readTar(archive: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let at = 0;
  let longName: string | null = null;
  while (at + BLOCK <= archive.length) {
    const header = archive.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const start = at + BLOCK;
    if (size < 0 || start + size > archive.length) break;
    const data = archive.subarray(start, start + size);
    at = start + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'L') {
      longName = text(data, 0, data.length);
      continue;
    }
    if (type === 'x') {
      longName = paxPath(data) ?? longName;
      continue;
    }
    if (type === 'g') continue;
    const prefix = text(header, 345, 155);
    const name = longName ?? `${prefix && text(header, 257, 5) === 'ustar' ? `${prefix}/` : ''}${text(header, 0, 100)}`;
    longName = null;
    if (type === '0' || type === '7') entries.push({ path: name, size, data });
  }
  return entries;
}
