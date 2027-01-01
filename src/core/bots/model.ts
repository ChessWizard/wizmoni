import { z } from 'zod';
import type { Access } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import { scopesOfAccess } from '@/core/auth/scopes';
import { MODEL_PATTERN } from '@/core/claude/models';
import { EFFORTS } from '@/core/claude/prompts';
import { LANGUAGES, orderedLanguages } from '@/core/languages/model';
import { BOT_TEXT_MAX, DEFAULT_BOT_LIMITS, botLimitsSchema } from './limits';

export const ACCESS_SCOPES = ['status', 'help', 'resources', 'findings', 'incidents', 'metrics', 'logs', 'automation', 'delivery', 'tests', 'jobs', 'costs', 'dashboards', 'security'] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];

export const PUBLIC_SCOPES: readonly AccessScope[] = ['status', 'help'];
export const SENSITIVE_SCOPES: readonly AccessScope[] = ['logs', 'costs', 'security'];
export const RESOURCE_SCOPES: readonly AccessScope[] = ['resources', 'findings', 'incidents', 'metrics', 'logs', 'security'];

export const GRANT_ROLES = ['public', 'observer', 'engineer', 'full', 'custom'] as const;
export type GrantRole = (typeof GRANT_ROLES)[number];
export type PresetRole = Exclude<GrantRole, 'custom'>;

export const ROLE_SCOPES: Record<PresetRole, readonly AccessScope[]> = {
  public: ['status', 'help'],
  observer: ['status', 'help', 'resources', 'findings', 'incidents', 'metrics', 'dashboards'],
  engineer: ['status', 'help', 'resources', 'findings', 'incidents', 'metrics', 'logs', 'automation', 'delivery', 'tests', 'jobs', 'dashboards'],
  full: ACCESS_SCOPES,
};

export const AUDIENCES = ['internal', 'external'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const BOT_PURPOSES = ['team', 'support', 'meetings', 'reporter', 'custom'] as const;
export type BotPurpose = (typeof BOT_PURPOSES)[number];

export const TONES = ['friendly', 'formal', 'technical', 'empathetic'] as const;
export type Tone = (typeof TONES)[number];

export const ANSWER_LENGTHS = ['short', 'medium', 'long'] as const;
export type AnswerLength = (typeof ANSWER_LENGTHS)[number];

export const UNKNOWN_POLICIES = ['say', 'handoff'] as const;
export type UnknownPolicy = (typeof UNKNOWN_POLICIES)[number];

export const BOT_ACTIONS = ['none', 'propose', 'apply'] as const;
export type BotActions = (typeof BOT_ACTIONS)[number];

export const OUTSIDE_MODES = ['claude', 'flows'] as const;
export type OutsideMode = (typeof OUTSIDE_MODES)[number];

export const BOT_LANGUAGES = ['auto', ...LANGUAGES] as const;
export type BotLanguage = (typeof BOT_LANGUAGES)[number];

export const ADDRESS_FORMS = ['auto', 'formal', 'informal'] as const;
export type AddressForm = (typeof ADDRESS_FORMS)[number];

export const EMOJI_USES = ['auto', 'never', 'sometimes'] as const;
export type EmojiUse = (typeof EMOJI_USES)[number];

export const BOT_PROVIDERS = ['slack', 'whatsapp', 'meet', 'web'] as const;
export type BotProvider = (typeof BOT_PROVIDERS)[number];

export const CONVERSATION_STATUSES = ['open', 'handoff', 'closed'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const BOT_NAME_MAX = 80;
export const BOT_DESCRIPTION_MAX = 300;
export const BOT_PERSONA_MAX = BOT_TEXT_MAX;
export const BOT_MESSAGE_MAX = 500;
export const BOT_AVOID_MAX = BOT_TEXT_MAX;
export const MAX_BOT_PROJECTS = 30;
export const MAX_GRANT_RESOURCES = 200;
export const KNOWLEDGE_MAX_ENTRIES = 2000;
export const KNOWLEDGE_TITLE_MAX = 120;
export const KNOWLEDGE_ENTRY_MAX = BOT_TEXT_MAX;

export interface PurposeShape {
  audience: Audience;
  role: PresetRole;
  tone: Tone;
  answerLength: AnswerLength;
  unknownPolicy: UnknownPolicy;
  actions: BotActions;
}

export const PURPOSE_SHAPES: Record<BotPurpose, PurposeShape> = {
  team: { audience: 'internal', role: 'engineer', tone: 'technical', answerLength: 'medium', unknownPolicy: 'say', actions: 'propose' },
  support: { audience: 'external', role: 'public', tone: 'friendly', answerLength: 'short', unknownPolicy: 'handoff', actions: 'none' },
  meetings: { audience: 'internal', role: 'observer', tone: 'formal', answerLength: 'short', unknownPolicy: 'say', actions: 'none' },
  reporter: { audience: 'internal', role: 'observer', tone: 'formal', answerLength: 'long', unknownPolicy: 'say', actions: 'none' },
  custom: { audience: 'internal', role: 'observer', tone: 'friendly', answerLength: 'medium', unknownPolicy: 'say', actions: 'none' },
};

const id = z.string().trim().min(1).max(64);

export const botConfigSchema = z.object({
  persona: z.string().trim().max(BOT_PERSONA_MAX, 'bots.error.persona').default(''),
  greeting: z.string().trim().max(BOT_MESSAGE_MAX, 'bots.error.greeting').default(''),
  language: z.enum(BOT_LANGUAGES).default('auto'),
  languages: z
    .array(z.enum(LANGUAGES))
    .max(LANGUAGES.length)
    .default([])
    .transform((values) => orderedLanguages(values)),
  primaryLanguage: z.enum(LANGUAGES).nullable().default(null),
  addressForm: z.enum(ADDRESS_FORMS).default('auto'),
  emoji: z.enum(EMOJI_USES).default('auto'),
  avoid: z.string().trim().max(BOT_AVOID_MAX, 'bots.error.avoid').default(''),
  tone: z.enum(TONES).default('friendly'),
  answerLength: z.enum(ANSWER_LENGTHS).default('medium'),
  unknownPolicy: z.enum(UNKNOWN_POLICIES).default('say'),
  handoffMessage: z.string().trim().max(BOT_MESSAGE_MAX, 'bots.error.handoff').default(''),
  actions: z.enum(BOT_ACTIONS).default('none'),
  model: z.string().trim().regex(MODEL_PATTERN, 'bots.error.model').nullable().default(null),
  effort: z.enum(EFFORTS).nullable().default(null),
  dailyMessages: z.number().int().min(1).max(100_000).default(500),
  contactDailyMessages: z.number().int().min(1).max(10_000).default(60),
  outside: z.enum(OUTSIDE_MODES).default('claude'),
  flowIntro: z.string().trim().max(BOT_MESSAGE_MAX, 'bots.error.flowIntro').default(''),
  timeZone: z.string().trim().max(64).default(''),
  files: z.boolean().default(true),
  limits: botLimitsSchema.default(DEFAULT_BOT_LIMITS),
});
export type BotConfig = z.infer<typeof botConfigSchema>;

export const botFormSchema = z
  .object({
    name: z.string().trim().min(1, 'bots.error.name').max(BOT_NAME_MAX, 'bots.error.name'),
    description: z.string().trim().max(BOT_DESCRIPTION_MAX, 'bots.error.description').default(''),
    purpose: z.enum(BOT_PURPOSES).default('custom'),
    audience: z.enum(AUDIENCES).default('internal'),
    enabled: z.boolean().default(true),
    config: botConfigSchema,
  })
  .superRefine((form, context) => {
    if (form.audience === 'external' && form.config.actions !== 'none') context.addIssue({ code: 'custom', path: ['config', 'actions'], message: 'bots.error.externalActions' });
    if (form.config.unknownPolicy === 'handoff' && !form.config.handoffMessage) context.addIssue({ code: 'custom', path: ['config', 'handoffMessage'], message: 'bots.error.handoffMessage' });
  });
export type BotForm = z.input<typeof botFormSchema>;
export type BotFormData = z.infer<typeof botFormSchema>;

export const grantSchema = z.object({
  projectId: id,
  role: z.enum(GRANT_ROLES).default('custom'),
  scopes: z.array(z.enum(ACCESS_SCOPES)).min(1, 'bots.error.scopes').max(ACCESS_SCOPES.length),
  resources: z.array(id).max(MAX_GRANT_RESOURCES, 'bots.error.resources').default([]),
});
export type Grant = z.infer<typeof grantSchema>;

export const grantsSchema = z
  .array(grantSchema)
  .max(MAX_BOT_PROJECTS, 'bots.error.projects')
  .superRefine((grants, context) => {
    const seen = new Set<string>();
    grants.forEach((grant, index) => {
      if (seen.has(grant.projectId)) context.addIssue({ code: 'custom', path: [index, 'projectId'], message: 'bots.error.duplicateProject' });
      seen.add(grant.projectId);
    });
  });

export const knowledgeSchema = z.object({
  title: z.string().trim().min(1, 'bots.error.knowledgeTitle').max(KNOWLEDGE_TITLE_MAX, 'bots.error.knowledgeTitle'),
  content: z.string().trim().min(1, 'bots.error.knowledgeContent').max(KNOWLEDGE_ENTRY_MAX, 'bots.error.knowledgeContent'),
  enabled: z.boolean().default(true),
});
export type KnowledgeInput = z.input<typeof knowledgeSchema>;

export function scopesOfRole(role: GrantRole, current: readonly AccessScope[]): AccessScope[] {
  return role === 'custom' ? [...current] : [...ROLE_SCOPES[role]];
}

export function roleOfScopes(scopes: readonly AccessScope[]): GrantRole {
  const wanted = new Set(scopes);
  for (const role of GRANT_ROLES) {
    if (role === 'custom') continue;
    const preset = ROLE_SCOPES[role];
    if (preset.length === wanted.size && preset.every((scope) => wanted.has(scope))) return role;
  }
  return 'custom';
}

export function orderedScopes(scopes: Iterable<AccessScope>): AccessScope[] {
  const set = new Set(scopes);
  return ACCESS_SCOPES.filter((scope) => set.has(scope));
}

export function grantProblem(audience: Audience, grants: readonly Pick<Grant, 'scopes'>[]): string | null {
  if (audience !== 'external') return null;
  return grants.some((grant) => grant.scopes.some((scope) => !PUBLIC_SCOPES.includes(scope))) ? 'bots.error.externalScopes' : null;
}

export function knowledgeSize(entries: readonly { title: string; content: string; enabled: boolean }[]): number {
  return entries.filter((entry) => entry.enabled).reduce((sum, entry) => sum + entry.title.length + entry.content.length, 0);
}

export function botTextSize(config: Pick<BotConfig, 'persona' | 'avoid'>, knowledge: readonly { title: string; content: string; enabled: boolean }[]): number {
  return config.persona.length + config.avoid.length + knowledgeSize(knowledge);
}

export interface GrantInput {
  projectId: string;
  slug: string;
  name: string;
  scopes: readonly AccessScope[];
  resources: readonly string[];
}

export interface ProjectAccess {
  projectId: string;
  slug: string;
  name: string;
  scopes: ReadonlySet<AccessScope>;
  resources: ReadonlySet<string> | null;
  propose: boolean;
}

export function effectiveAccess(input: { audience: Audience; actions: BotActions; grants: readonly GrantInput[]; member: ReadonlyMap<string, Access> | null; membersOnly: boolean }): ProjectAccess[] {
  const out: ProjectAccess[] = [];
  for (const grant of input.grants) {
    const own = input.member?.get(grant.projectId) ?? null;
    if (input.membersOnly && !own) continue;
    let scopes = grant.scopes.filter((scope) => input.audience === 'internal' || PUBLIC_SCOPES.includes(scope));
    if (input.membersOnly && own) {
      const allowed = scopesOfAccess(own);
      scopes = scopes.filter((scope) => allowed.has(scope));
    }
    if (!scopes.length) continue;
    out.push({
      projectId: grant.projectId,
      slug: grant.slug,
      name: grant.name,
      scopes: new Set(scopes),
      resources: grant.resources.length ? new Set(grant.resources) : null,
      propose: input.audience === 'internal' && input.actions !== 'none' && Boolean(own && allows(own, 'assistant.act') && permits(own, 'resources', 'operate')),
    });
  }
  return out;
}

export function knowledgeKey(title: string): string {
  return title.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function primaryOf(config: Pick<BotConfig, 'languages' | 'primaryLanguage'>): (typeof LANGUAGES)[number] | null {
  if (config.primaryLanguage && (!config.languages.length || config.languages.includes(config.primaryLanguage))) return config.primaryLanguage;
  return config.languages[0] ?? null;
}

export function finalReply(config: Pick<BotConfig, 'language' | 'handoffMessage'>, result: { text: string; handedOff: unknown }): string {
  if (!result.handedOff || !config.handoffMessage) return result.text;
  if (config.language === 'auto' && result.text.trim()) return result.text;
  return config.handoffMessage;
}

export function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}
