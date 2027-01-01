import { decodeText, readImage } from '../files/model';
import { playableType } from '../files/produced';
import type { PictureType } from './model';
import { isPictureType } from './model';

export interface PictureFacts {
  mediaType: PictureType;
  width: number | null;
  height: number | null;
  isMoving: boolean;
}

export type PictureProblem = 'pictures.error.type' | 'pictures.error.svg' | 'pictures.error.empty';

const latin = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
const be32 = (bytes: Uint8Array, at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const colors = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

function hasFrames(gif: Uint8Array): boolean {
  let at = 13 + colors(gif[10]);
  let frames = 0;
  const skip = () => {
    while (at < gif.length && gif[at]) at += gif[at] + 1;
    at += 1;
  };
  while (at < gif.length && frames < 2) {
    if (gif[at] === 0x21) at += 2;
    else if (gif[at] === 0x2c) {
      frames += 1;
      at += 11 + colors(gif[at + 9]);
    } else break;
    skip();
  }
  return frames > 1;
}

function isAnimatedPng(bytes: Uint8Array): boolean {
  for (let at = 8; at + 8 < bytes.length; at += be32(bytes, at) + 12) {
    const name = latin(bytes, at + 4, at + 8);
    if (name === 'acTL') return true;
    if (name === 'IDAT') return false;
  }
  return false;
}

function readAvif(bytes: Uint8Array): PictureFacts | null {
  if (bytes.length < 32 || latin(bytes, 4, 8) !== 'ftyp') return null;
  const brands = latin(bytes, 8, Math.min(bytes.length, be32(bytes, 0), 120));
  if (!/avi[fs]/.test(brands)) return null;
  const head = latin(bytes, 0, Math.min(bytes.length, 8_000));
  const size = head.indexOf('ispe');
  return { mediaType: 'image/avif', width: size > 0 ? be32(bytes, size + 8) : null, height: size > 0 ? be32(bytes, size + 12) : null, isMoving: brands.includes('avis') };
}

const UNSAFE = /<\s*(?:script|iframe|object|embed|handler|listener)\b|<!ENTITY|\son[a-z]+\s*=|(?:java|vb)script\s*:/i;
const MOVES = /<animate|<set[\s>]|@keyframes/i;

const number = (value: string | undefined): number | null => {
  const size = Number(/^\s*([\d.]+)(?:px)?\s*$/.exec(value ?? '')?.[1]);
  return Number.isFinite(size) && size > 0 ? Math.round(size) : null;
};

function readSvg(bytes: Uint8Array): PictureFacts | PictureProblem | null {
  const text = decodeText(bytes)?.trim();
  const tag = /<(?![!?])[^>]*>/.exec(text?.replace(/<!--[\s\S]*?-->/g, '') ?? '')?.[0];
  if (!text?.startsWith('<') || !tag || !/^<svg[\s>]/.test(tag) || /<!doctype\s+html/i.test(text)) return null;
  if (UNSAFE.test(text)) return 'pictures.error.svg';
  const attribute = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1];
  const box = attribute('viewBox')?.trim().split(/[\s,]+/);
  return { mediaType: 'image/svg+xml', width: number(attribute('width')) ?? number(box?.[2]), height: number(attribute('height')) ?? number(box?.[3]), isMoving: MOVES.test(text) };
}

export function readPicture(name: string, bytes: Uint8Array): PictureFacts | PictureProblem {
  if (!bytes.length) return 'pictures.error.empty';
  const image = readImage(bytes);
  if (image) {
    const isMoving = image.mediaType === 'image/gif' ? hasFrames(bytes) : image.mediaType === 'image/png' ? isAnimatedPng(bytes) : image.mediaType === 'image/webp' && latin(bytes, 12, 16) === 'VP8X' && (bytes[20] & 2) !== 0;
    return { ...image, isMoving };
  }
  const avif = readAvif(bytes);
  if (avif) return avif;
  if (/^ftyp(?:hei|hev|mif1|msf1)/.test(latin(bytes, 4, 12))) return 'pictures.error.type';
  const film = playableType(name, bytes);
  if (film) return isPictureType(film) ? { mediaType: film, width: null, height: null, isMoving: true } : 'pictures.error.type';
  return readSvg(bytes) ?? 'pictures.error.type';
}
