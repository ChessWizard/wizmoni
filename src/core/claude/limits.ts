import type { Coded } from '../format/coded';
import { modelTraits } from './models';

export const CLAUDE_TEXT_MAX = 2_500_000;
export const CLAUDE_TEXT_SMALL = 600_000;
export const CLAUDE_PARTS_MAX = 600;
export const CLAUDE_PARTS_SMALL = 100;
export const MANY_IMAGES = 20;
export const MANY_IMAGES_SIDE = 3_000;
export const HISTORY_SHARE = 0.6;
export const WINDOW_SHARE = 0.9;

const LARGE_WINDOW = 1_000_000;
const TOKEN_CHARS = 2.5;

export interface ClaudeLimits {
  tokens: number;
  characters: number;
  parts: number;
}

export function limitsOf(model: string): ClaudeLimits {
  const tokens = modelTraits(model).contextTokens;
  return tokens >= LARGE_WINDOW ? { tokens, characters: CLAUDE_TEXT_MAX, parts: CLAUDE_PARTS_MAX } : { tokens, characters: CLAUDE_TEXT_SMALL, parts: CLAUDE_PARTS_SMALL };
}

export function tokensAbout(characters: number): number {
  return Math.ceil(characters / TOKEN_CHARS);
}

export function historyRoom(limits: ClaudeLimits, taken: number): number {
  return Math.max(0, Math.floor(Math.min(limits.tokens * HISTORY_SHARE, limits.tokens * WINDOW_SHARE - taken)));
}

export function firstFitting(sizes: readonly number[], room: number): number {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= room) return 0;
  const step = Math.max(1, Math.floor(room / 4));
  const over = Math.ceil((total - room) / step) * step;
  let dropped = 0;
  let index = 0;
  while (index < sizes.length && dropped < over) {
    dropped += sizes[index];
    index += 1;
  }
  return index;
}

const counted = (value: string) => Number(value.replace(/[,.]/g, ''));

export const TOO_LONG_KEYS: readonly string[] = ['claude.error.tooLong', 'claude.error.tooLongBy', 'claude.error.tooLarge'];

export function tooLong(message: string): Coded | null {
  const told = /prompt is too long:\s*([\d,.]+)\s*tokens?\s*>\s*([\d,.]+)/i.exec(message);
  if (told) return { key: 'claude.error.tooLongBy', params: { used: counted(told[1]), limit: counted(told[2]) } };
  if (/request_too_large|request too large|exceeds the maximum (?:allowed )?(?:size|number of bytes)/i.test(message)) return { key: 'claude.error.tooLarge', params: {} };
  if (/prompt is too long|too many (input )?tokens|context (window|length|limit)|maximum context/i.test(message)) return { key: 'claude.error.tooLong', params: {} };
  return null;
}
