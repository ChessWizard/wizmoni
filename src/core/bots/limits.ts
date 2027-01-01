import { z } from 'zod';
import { CLAUDE_TEXT_MAX, limitsOf } from '../claude/limits';
import { FILE_LIMITS } from '../files/model';

export const BOT_TEXT_SHARE = 0.8;
export const BOT_TEXT_MAX = CLAUDE_TEXT_MAX * BOT_TEXT_SHARE;

const MB = 1_000_000;

export const BOT_LIMIT_RANGE = {
  files: { min: 1, max: FILE_LIMITS.perMessage },
  fileMb: { min: 1, max: Math.floor(FILE_LIMITS.message / MB) },
  turns: { min: 0, max: 400 },
} as const;

const within = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max);

export const botLimitsSchema = z.object({
  files: within(BOT_LIMIT_RANGE.files).default(10),
  fileMb: within(BOT_LIMIT_RANGE.fileMb).default(20),
  turns: within(BOT_LIMIT_RANGE.turns).default(20),
});
export type BotLimits = z.infer<typeof botLimitsSchema>;

export const DEFAULT_BOT_LIMITS: BotLimits = botLimitsSchema.parse({});

export interface SharedLimits {
  files: number;
  image: number;
  file: number;
  total: number;
  again: number;
}

const FILES_AGAIN = 4;

export function sharedLimits(limits: BotLimits): SharedLimits {
  const file = limits.fileMb * MB;
  return { files: limits.files, image: Math.min(file, FILE_LIMITS.image), file, total: Math.min(limits.files * file, FILE_LIMITS.message), again: FILES_AGAIN };
}

export function sharedSizes(limits: BotLimits): { image: number; file: number } {
  const { image, file } = sharedLimits(limits);
  return { image: image / MB, file: file / MB };
}

export function botRoom(model: string): number {
  return Math.floor(limitsOf(model).characters * BOT_TEXT_SHARE);
}
