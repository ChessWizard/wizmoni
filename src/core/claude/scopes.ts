import { z } from 'zod';
import { MODEL_PATTERN } from './models';
import { periodicSettingsSchema } from './periodic';
import type { Engine, OutputLanguage } from './prompts';
import { DEFAULT_MODEL, EFFORTS, ENGINES, OUTPUT_LANGUAGES, RISKS } from './prompts';

/**
 * Where the assistant works, and with what. Chat and on-demand analysis have a person
 * behind them, so they may run on the API, on Claude Code beside the server, or on Claude
 * Code on that person's own paired machine. Automatic analysis and the periodic review run
 * with nobody there, on a timer or when a finding opens, so they take the API key: a
 * Claude Code sign-in belongs to a person and lasts only as long as their session does.
 */
export const SCOPES = ['chat', 'analysis', 'auto', 'review'] as const;
export type Scope = (typeof SCOPES)[number];

export const BACKGROUND_SCOPES: readonly Scope[] = ['auto', 'review'];

export function isBackground(scope: Scope): boolean {
  return BACKGROUND_SCOPES.includes(scope);
}

export function enginesFor(scope: Scope): readonly Engine[] {
  return isBackground(scope) ? ['api'] : ENGINES;
}

const modelSchema = z.string().trim().regex(MODEL_PATTERN);

const chatScopeSchema = z.object({
  engine: z.enum(ENGINES).default('api'),
  model: modelSchema.default(DEFAULT_MODEL),
  effort: z.enum(EFFORTS).default('medium'),
});

const analysisScopeSchema = z.object({
  engine: z.enum(ENGINES).default('api'),
  model: modelSchema.default(DEFAULT_MODEL),
  effort: z.enum(EFFORTS).default('high'),
});

const autoScopeSchema = z.object({
  enabled: z.boolean().default(false),
  model: modelSchema.default(DEFAULT_MODEL),
  effort: z.enum(EFFORTS).default('high'),
  severity: z.enum(['WARN', 'CRIT']).default('CRIT'),
  dailyLimit: z.number().int().min(1).max(500).default(20),
  /** Nobody is there to choose: the plans are written, and sent to the channels, in this language. */
  language: z.enum(OUTPUT_LANGUAGES).default('en'),
});

const reviewScopeSchema = z.object({
  enabled: z.boolean().default(false),
  model: modelSchema.default(DEFAULT_MODEL),
  effort: z.enum(EFFORTS).default('high'),
  everyHours: z.number().int().min(1).max(168).default(6),
  notifyRisk: z.enum(RISKS).default('high'),
  language: z.enum(OUTPUT_LANGUAGES).default('en'),
});

/** Settings from before scopes had one engine, one model and two efforts; they map onto the scopes. */
export function upgradeAssistant(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const stored = value as Record<string, unknown>;
  if ('chat' in stored || 'analysis' in stored || 'auto' in stored || 'review' in stored || 'periodic' in stored) return stored;
  const engine = stored.engine === 'claude-code' ? 'claude-code' : 'api';
  const model = typeof stored.model === 'string' && MODEL_PATTERN.test(stored.model) ? stored.model : undefined;
  const effort = (key: string) => (EFFORTS as readonly string[]).includes(stored[key] as string) ? stored[key] : undefined;
  return {
    apiKey: stored.apiKey,
    fallbacks: stored.fallbacks,
    chat: { engine, model, effort: effort('chatEffort') },
    analysis: { engine, model, effort: effort('analysisEffort') },
    auto: { enabled: stored.autoAnalyse === true, model, effort: effort('analysisEffort') },
    review: { model },
  };
}

export const assistantSettingsSchema = z.preprocess(
  upgradeAssistant,
  z.object({
    apiKey: z.string().nullable().default(null),
    fallbacks: z.boolean().default(true),
    /** Every question and analysis carries a digest of the collected history; conversations on the API engine may also read it in detail. */
    history: z.boolean().default(true),
    /** Conversations on the API engine may run code in Anthropic's sandbox and hand over the files it makes. */
    sandbox: z.boolean().default(true),
    chat: chatScopeSchema.prefault({}),
    analysis: analysisScopeSchema.prefault({}),
    auto: autoScopeSchema.prefault({}),
    review: reviewScopeSchema.prefault({}),
    periodic: periodicSettingsSchema.catch(periodicSettingsSchema.parse({})).prefault({}),
  }),
);
export type AssistantSettings = z.infer<typeof assistantSettingsSchema>;
export type ChatScope = z.infer<typeof chatScopeSchema>;
export type AnalysisScope = z.infer<typeof analysisScopeSchema>;
export type AutoScope = z.infer<typeof autoScopeSchema>;
export type ReviewScope = z.infer<typeof reviewScopeSchema>;

/** What a settings form sends: every scope whole, the key never. */
export const scopesInputSchema = z.object({
  fallbacks: z.boolean(),
  history: z.boolean(),
  sandbox: z.boolean(),
  chat: chatScopeSchema,
  analysis: analysisScopeSchema,
  auto: autoScopeSchema,
  review: reviewScopeSchema,
});
export type ScopesInput = z.infer<typeof scopesInputSchema>;

/** The engine an analysis runs on: the one chosen for on-demand work, the API for the rest. */
export function analysisEngine(settings: AssistantSettings, trigger: 'manual' | 'auto' | 'review'): Engine {
  return trigger === 'manual' ? settings.analysis.engine : 'api';
}

export function scopeOf(settings: AssistantSettings, trigger: 'manual' | 'auto' | 'review'): { model: string; effort: (typeof EFFORTS)[number] } {
  if (trigger === 'auto') return settings.auto;
  if (trigger === 'review') return settings.review;
  return settings.analysis;
}

/** The language one analysis is written in: the one a person chose, else the background scope's, else English. */
export function languageOf(settings: AssistantSettings, trigger: 'manual' | 'auto' | 'review', chosen?: OutputLanguage | null): OutputLanguage {
  if (chosen) return chosen;
  if (trigger === 'auto') return settings.auto.language;
  if (trigger === 'review') return settings.review.language;
  return 'en';
}

export const ANALYSIS_TRIGGERS = ['manual', 'auto', 'review'] as const;
export type AnalysisTrigger = (typeof ANALYSIS_TRIGGERS)[number];
