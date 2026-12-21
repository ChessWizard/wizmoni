import { z } from 'zod';
import type { Language } from '../languages/model';
import { LANGUAGES, orderedLanguages } from '../languages/model';
import { slugify } from '../projects/slug';
import { isValidDomain, normalizeDomain } from '../status/design';
import { helpPagePathSchema } from './routing';

export const HELP_KINDS = ['guide', 'faq', 'troubleshooting', 'errors'] as const;
export type HelpKind = (typeof HELP_KINDS)[number];

export const HELP_STATUSES = ['draft', 'published'] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];

export const HELP_LANGUAGES = LANGUAGES;
export type HelpLanguage = Language;

export const HELP_ICONS = ['book', 'rocket', 'wrench', 'alert', 'key', 'coins', 'code', 'message', 'shield', 'settings', 'zap', 'users', 'phone', 'info', 'flask', 'compass', 'layers', 'link', 'globe', 'bell'] as const;
export type HelpIcon = (typeof HELP_ICONS)[number];

export const HELP_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const RESERVED_PAGE_SLUGS: readonly string[] = ['search', ...LANGUAGES];
export const MAX_SECTIONS = 40;
export const MAX_PAGES = 400;
export const MAX_BODY = 60_000;
export const MAX_TAGS = 12;
export const MAX_LINKS = 4;
export const MAX_CENTERS = 20;
export const MAX_DOMAINS = 10;
export const MAX_PURPOSE = 600;
export const HELP_DOMAIN_HEADER = 'x-wizmoni-help-domain';

export const KIND_ICON: Record<HelpKind, HelpIcon> = { guide: 'book', faq: 'message', troubleshooting: 'wrench', errors: 'alert' };

export function helpSlug(value: string): string {
  return slugify(value).slice(0, 64).replace(/-+$/, '');
}

const slugSchema = z.string().trim().toLowerCase().regex(HELP_SLUG, 'help.error.slug');

const linkSchema = z.object({
  label: z.string().trim().min(1, 'help.error.link').max(40, 'help.error.link'),
  url: z
    .string()
    .trim()
    .max(500, 'help.error.link')
    .regex(/^(?:https:\/\/[^\s]+|mailto:[^\s@]+@[^\s@]+)$/, 'help.error.link'),
});
export type HelpLink = z.infer<typeof linkSchema>;

export const helpConfigSchema = z.object({
  links: z.array(linkSchema).max(MAX_LINKS, 'help.error.links').catch([]).default([]),
  contact: linkSchema.nullable().catch(null).default(null),
});
export type HelpConfig = z.infer<typeof helpConfigSchema>;

export const centerTextSchema = z.object({
  title: z.string().trim().max(120, 'help.error.title').catch('').default(''),
  description: z.string().trim().max(400, 'help.error.description').catch('').default(''),
  links: z.array(z.string().trim().max(40, 'help.error.link')).max(MAX_LINKS).catch([]).default([]),
  contact: z.string().trim().max(40, 'help.error.link').catch('').default(''),
  source: z.string().max(32).catch('').default(''),
});
export type CenterText = z.infer<typeof centerTextSchema>;

export const sectionTextSchema = z.object({
  title: z.string().trim().max(80, 'help.error.sectionTitle').catch('').default(''),
  description: z.string().trim().max(240, 'help.error.description').catch('').default(''),
  source: z.string().max(32).catch('').default(''),
});
export type SectionText = z.infer<typeof sectionTextSchema>;

export type LanguageTexts<T> = Partial<Record<HelpLanguage, T>>;

function textsSchema<T extends z.ZodType>(item: T) {
  return z
    .record(z.string(), z.unknown())
    .catch({})
    .default({})
    .transform((value) => {
      const out: Partial<Record<HelpLanguage, z.infer<T>>> = {};
      for (const [key, entry] of Object.entries(value)) {
        if (!(LANGUAGES as readonly string[]).includes(key)) continue;
        const parsed = item.safeParse(entry);
        if (parsed.success) out[key as HelpLanguage] = parsed.data as z.infer<T>;
      }
      return out;
    });
}

export const centerTextsSchema = textsSchema(centerTextSchema);
export const sectionTextsSchema = textsSchema(sectionTextSchema);

export function helpLanguagesOf(center: { language: HelpLanguage; languages: readonly HelpLanguage[] }): HelpLanguage[] {
  return [center.language, ...center.languages.filter((code) => code !== center.language)];
}

export function extraLanguages(language: HelpLanguage, values: Iterable<unknown>): HelpLanguage[] {
  return orderedLanguages(values).filter((code) => code !== language);
}

export const helpCenterInputSchema = z.object({
  title: z.string().trim().min(2, 'help.error.title').max(120, 'help.error.title'),
  description: z
    .string()
    .trim()
    .max(400, 'help.error.description')
    .default('')
    .transform((value) => value || null),
  slug: slugSchema,
  purpose: z
    .string()
    .trim()
    .max(MAX_PURPOSE, 'help.error.purpose')
    .default('')
    .transform((value) => value || null),
  language: z.enum(HELP_LANGUAGES).default('tr'),
  enabled: z.boolean().default(false),
  noindex: z.boolean().default(false),
  accent: z
    .string()
    .trim()
    .regex(/^(?:#[0-9a-fA-F]{6})?$/, 'help.error.accent')
    .nullable()
    .default(null)
    .transform((value) => value?.toLowerCase() || null),
  links: z.array(linkSchema).max(MAX_LINKS, 'help.error.links').default([]),
  contact: linkSchema.nullable().default(null),
  languages: z.array(z.enum(HELP_LANGUAGES)).max(HELP_LANGUAGES.length).default([]),
  texts: z.partialRecord(z.enum(HELP_LANGUAGES), centerTextSchema).default({}),
});
export type HelpCenterInput = z.infer<typeof helpCenterInputSchema>;

export const helpSectionInputSchema = z.object({
  title: z.string().trim().min(2, 'help.error.sectionTitle').max(80, 'help.error.sectionTitle'),
  slug: slugSchema,
  description: z
    .string()
    .trim()
    .max(240, 'help.error.description')
    .default('')
    .transform((value) => value || null),
  icon: z.enum(HELP_ICONS).nullable().default(null),
  texts: z.partialRecord(z.enum(HELP_LANGUAGES), sectionTextSchema).default({}),
});
export type HelpSectionInput = z.infer<typeof helpSectionInputSchema>;

export const helpPageInputSchema = z.object({
  title: z.string().trim().min(2, 'help.error.pageTitle').max(160, 'help.error.pageTitle'),
  slug: slugSchema.refine((value) => !RESERVED_PAGE_SLUGS.includes(value), { message: 'help.error.reserved' }),
  sectionId: z.string().trim().min(1).max(64).nullable().default(null),
  kind: z.enum(HELP_KINDS).default('guide'),
  summary: z
    .string()
    .trim()
    .max(300, 'help.error.summary')
    .default('')
    .transform((value) => value || null),
  tags: z
    .array(z.string().trim().min(1).max(32, 'help.error.tags'))
    .max(MAX_TAGS, 'help.error.tags')
    .default([])
    .transform((tags) => [...new Set(tags.map((tag) => tag.toLowerCase()))]),
  body: z.string().max(MAX_BODY, 'help.error.body').default(''),
  path: helpPagePathSchema,
});
export type HelpPageInput = z.infer<typeof helpPageInputSchema>;
export type HelpPageDraft = z.input<typeof helpPageInputSchema>;

export const helpTranslationInputSchema = helpPageInputSchema.pick({ title: true, summary: true, tags: true, body: true, path: true }).extend({ synced: z.boolean().default(false) });
export type HelpTranslationInput = z.infer<typeof helpTranslationInputSchema>;
export type HelpTranslationDraft = z.input<typeof helpTranslationInputSchema>;

export const helpDomainInputSchema = z.object({
  host: z
    .string()
    .max(300, 'help.error.domain')
    .transform((value) => normalizeDomain(value))
    .refine((value) => isValidDomain(value), { message: 'help.error.domain' }),
  language: z.enum(HELP_LANGUAGES).nullable().default(null),
  primary: z.boolean().default(false),
});
export type HelpDomainInput = z.infer<typeof helpDomainInputSchema>;

export const helpDuplicateInputSchema = z.object({
  title: z.string().trim().min(2, 'help.error.title').max(120, 'help.error.title'),
  slug: slugSchema,
});

export const publishedSchema = z.object({
  title: z.string(),
  summary: z.string().nullable().catch(null),
  kind: z.enum(HELP_KINDS).catch('guide'),
  body: z.string(),
  tags: z.array(z.string()).catch([]),
});
export type PublishedPage = z.infer<typeof publishedSchema>;
