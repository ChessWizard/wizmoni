export interface TarEntry {
  path: string;
  size: number;
  data: Uint8Array;
}

export interface TarTree {
  files: TarEntry[];
  folders: string[];
  links: { path: string; to: string }[];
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

function paxValue(data: Uint8Array, name: string): string | null {
  const body = decoder.decode(data);
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(' ', at);
    const length = Number(body.slice(at, space));
    if (space === -1 || !Number.isInteger(length) || length <= 0) return null;
    const record = body.slice(space + 1, at + length - 1);
    if (record.startsWith(`${name}=`)) return record.slice(name.length + 1);
    at += length;
  }
  return null;
}

/** Everything in an archive: its files with their bytes, its folders, and where its links lead. */
export function readTree(archive: Uint8Array): TarTree {
  const tree: TarTree = { files: [], folders: [], links: [] };
  let at = 0;
  let longName: string | null = null;
  let longLink: string | null = null;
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
    if (type === 'K') {
      longLink = text(data, 0, data.length);
      continue;
    }
    if (type === 'x') {
      longName = paxValue(data, 'path') ?? longName;
      longLink = paxValue(data, 'linkpath') ?? longLink;
      continue;
    }
    if (type === 'g') continue;
    const prefix = text(header, 345, 155);
    const name = longName ?? `${prefix && text(header, 257, 5) === 'ustar' ? `${prefix}/` : ''}${text(header, 0, 100)}`;
    if (type === '0' || type === '7') tree.files.push({ path: name, size, data });
    else if (type === '5') tree.folders.push(name.replace(/\/+$/, ''));
    else if (type === '1' || type === '2') tree.links.push({ path: name, to: longLink ?? text(header, 157, 100) });
    longName = null;
    longLink = null;
  }
  return tree;
}

export function readTar(archive: Uint8Array): TarEntry[] {
  return readTree(archive).files;
}
