import type { Effort } from './prompts';

/**
 * What a model accepts, so that any model a person picks works. Older models take no
 * adaptive thinking or effort, only some take server-side fallbacks, and a few cap their
 * output lower. An id this does not recognise is treated as a current model, which is
 * what a newly released one will be.
 */
export interface ModelTraits {
  adaptiveThinking: boolean;
  efforts: readonly Effort[];
  fallbacks: boolean;
  maxOutput: number;
  contextTokens: number;
}

export interface ModelOption {
  id: string;
  name: string;
}

export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@[\]-]{0,99}$/;

export const KNOWN_MODELS: readonly ModelOption[] = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5', name: 'Claude Opus 5' },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' },
  { id: 'claude-opus-4-8', name: 'Claude Opus 4.8' },
  { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' },
];

export const CLI_MODEL_ALIASES: readonly string[] = ['opus', 'sonnet', 'haiku'];

const ALL_EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const NO_XHIGH: readonly Effort[] = ['low', 'medium', 'high', 'max'];
const BASIC_EFFORTS: readonly Effort[] = ['low', 'medium', 'high'];
const EFFORT_ORDER: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5', 'claude-mythos-5-2', 'claude-mythos-5-1', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5']);

const LARGE = { contextTokens: 1_000_000, maxOutput: 128_000 } as const;
const SMALL = { contextTokens: 200_000, maxOutput: 64_000 } as const;

/** `claude-opus-4-8` is opus at 408, `claude-sonnet-5` sonnet at 500; a date suffix is ignored. */
export function parseModelId(model: string): { family: string; version: number } | null {
  const match = /^claude-(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?=$|[-@])/.exec(model.trim());
  if (!match) return null;
  return { family: match[1] as string, version: Number(match[2]) * 100 + (match[3] ? Number(match[3]) : 0) };
}

export function modelTraits(model: string): ModelTraits {
  const id = model.trim();
  const fallbacks = FALLBACK_MODELS.has(id);
  if (/^claude-(2|3|instant)/.test(id)) return { adaptiveThinking: false, efforts: [], fallbacks: false, ...SMALL, maxOutput: 8_192 };
  const parsed = parseModelId(id);
  if (!parsed) return { adaptiveThinking: true, efforts: ALL_EFFORTS, fallbacks, ...LARGE };
  const version = parsed.version;
  switch (parsed.family) {
    case 'opus':
      return {
        adaptiveThinking: version >= 406,
        efforts: version >= 407 ? ALL_EFFORTS : version >= 406 ? NO_XHIGH : version >= 405 ? BASIC_EFFORTS : [],
        fallbacks,
        ...(version >= 406 ? LARGE : SMALL),
        ...(version < 405 ? { maxOutput: 32_000 } : {}),
      };
    case 'sonnet':
      return { adaptiveThinking: version >= 406, efforts: version >= 500 ? ALL_EFFORTS : version >= 406 ? NO_XHIGH : [], fallbacks, ...(version >= 406 ? LARGE : SMALL) };
    case 'haiku':
      return { adaptiveThinking: version >= 500, efforts: version >= 500 ? ALL_EFFORTS : [], fallbacks, ...(version >= 500 ? LARGE : SMALL), ...(version < 405 ? { maxOutput: 8_192 } : {}) };
    default:
      return { adaptiveThinking: true, efforts: ALL_EFFORTS, fallbacks, ...LARGE };
  }
}

/** The effort to send: the one asked for, or the nearest lower one the model takes, or none at all. */
export function effortFor(model: string, wanted: Effort): Effort | null {
  const { efforts } = modelTraits(model);
  if (!efforts.length) return null;
  if (efforts.includes(wanted)) return wanted;
  for (let index = EFFORT_ORDER.indexOf(wanted); index >= 0; index -= 1) {
    const candidate = EFFORT_ORDER[index] as Effort;
    if (efforts.includes(candidate)) return candidate;
  }
  return efforts[0] ?? null;
}
