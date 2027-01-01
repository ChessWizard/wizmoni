import { extensionOf, isZip } from './model';

export const PRODUCED_MAX = 20_000_000;
export const PRODUCED_FILES_MAX = 10;

const PLAYABLE: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac' };

const latin = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The type of a sound or a film, told by its first bytes; the name only decides between types that share them. */
export function playableType(name: string, bytes: Uint8Array): string | null {
  if (bytes.length < 16) return null;
  const named = PLAYABLE[extensionOf(name)];
  if (latin(bytes, 4, 8) === 'ftyp') return named === 'audio/mp4' || latin(bytes, 8, 11) === 'M4A' ? 'audio/mp4' : 'video/mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (latin(bytes, 0, 4) === 'RIFF' && latin(bytes, 8, 12) === 'WAVE') return 'audio/wav';
  if (latin(bytes, 0, 4) === 'OggS') return 'audio/ogg';
  if (latin(bytes, 0, 4) === 'fLaC') return 'audio/flac';
  if (latin(bytes, 0, 3) === 'ID3' || (named === 'audio/mpeg' && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return null;
}

export function archiveType(name: string, bytes: Uint8Array): string | null {
  if (isZip(bytes)) return 'application/zip';
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'application/gzip';
  if (latin(bytes, 0, 6) === '7z\u00bc\u00af\u0027\u001c') return 'application/x-7z-compressed';
  return bytes.length > 262 && latin(bytes, 257, 262) === 'ustar' && extensionOf(name) === 'tar' ? 'application/x-tar' : null;
}
