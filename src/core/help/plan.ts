import { z } from 'zod';
import { LANGUAGES, languageName, orderedLanguages } from '../languages/model';
import { isValidDomain, normalizeDomain } from '../status/design';
import type { HelpLanguage } from './model';
import { HELP_ICONS, HELP_KINDS, MAX_BODY, MAX_DOMAINS, MAX_PURPOSE, RESERVED_PAGE_SLUGS, helpSlug } from './model';
import type { HelpRouting } from './routing';
import { HELP_LANGUAGE_STYLES, HELP_PAGE_STYLES, PATH_SEGMENT, cleanPagePath, routingOf, validPagePath } from './routing';

export const MAX_PLANNED_SECTIONS = 10;
export const MAX_PLANNED_PAGES = 24;

const plannedPageSchema = z.object({
  title: z.string(),
  slug: z.string(),
  kind: z.enum(HELP_KINDS),
  summary: z.string(),
  tags: z.array(z.string()),
  body: z.string(),
});

export const helpPlanSchema = z.object({
  summary: z.string(),
  sections: z.array(
    z.object({
      title: z.string(),
      slug: z.string(),
      description: z.string(),
      icon: z.enum(HELP_ICONS).nullable(),
      pages: z.array(plannedPageSchema),
    }),
  ),
});
export type HelpPlan = z.infer<typeof helpPlanSchema>;

export const HELP_PLAN_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(helpPlanSchema));

export const HELP_PLAN_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "sections": [{"title": string, "slug": string, "description": string, "icon": ${HELP_ICONS.map((icon) => `"${icon}"`).join('|')}|null, "pages": [{"title": string, "slug": string, "kind": ${HELP_KINDS.map((kind) => `"${kind}"`).join('|')}, "summary": string, "tags": string[], "body": string}]}]}`;

export const helpDraftSchema = z.object({
  title: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  body: z.string(),
  notes: z.string(),
});
export type HelpDraft = z.infer<typeof helpDraftSchema>;

export const HELP_DRAFT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(helpDraftSchema));

export const HELP_DRAFT_JSON_SHAPE = 'Reply with one JSON object and nothing else, in this shape:\n{"title": string, "summary": string, "tags": string[], "body": string, "notes": string}';

export const HELP_SYNTAX = `Page bodies are Markdown with these additions. Use them where they make the page easier to follow, not for decoration.
- Headings: "## " for main parts and "### " for sub-parts. Never use "# ".
- Callouts, a block opened by a line ":::note", ":::tip", ":::info", ":::warning" or ":::danger" (an optional title may follow on the same line) and closed by a line ":::".
- Steps: ":::steps", then each step as a "### Step title" line followed by its text, closed by ":::".
- A question with its answer, shown folded: ":::faq The question?", the answer, then ":::". A frequently-asked-questions page is a short intro followed by these blocks.
- Tabs for alternatives (platforms, languages): ":::tabs", then "@tab Name" lines each followed by its content, closed by ":::".
- Cards linking to other pages: ":::cards", then lines "- [Title](page-slug) — one line about it", closed by ":::".
- An error code: ":::error CODE Short meaning", then what it means, the usual causes and exactly what to do, closed by ":::". Error-code pages are a short intro followed by one block per code.
- Code: fenced blocks with a language, such as \`\`\`bash or \`\`\`json.
- Tables with "|" columns, lists, **bold**, \`inline code\`, and links: [text](https://…) for outside addresses, [text](page-slug) or [text](page-slug#heading) for other help pages.
- Blocks may be placed inside :::steps, :::tabs and :::faq; no HTML.`;

const RULES = [
  'You write a help center for the customers of a product: a guide to using it, the problems they meet and how to solve them, error codes and what to do about each, and every question support usually answers.',
  'Support bots answer customers from these pages, so each page must be correct, complete on its subject and self-contained: name the exact screen, setting, value or code, and give the steps in order.',
  'Use only facts from the request and the reference material. Never invent product facts such as prices, limits, addresses, error codes, plan names or menu paths. Where a page needs a fact you were not given, write a visible placeholder in square brackets, such as [to fill: the daily sending limit].',
  'Never include internal details: server or service names, hosts, internal tools, team members, how the system is built or operated, or anything a customer should not see.',
  'Page kinds: "guide" explains how to do something, "faq" collects questions with answers, "troubleshooting" starts from a symptom and walks through causes and fixes in order of likelihood, "errors" lists error codes with meaning, cause and what to do.',
  'Slugs are short lowercase words joined by hyphens, unique across the help center, and never "search" or a two-letter language code such as "en" or "de".',
];

export function planInstruction(language: HelpLanguage, mode: 'new' | 'extend'): string {
  return [
    ...RULES,
    mode === 'extend' ? 'The help center already has the sections and pages listed in <current_help_center>. Propose only new sections and pages that fill gaps; to add pages to an existing section, repeat that section with the same slug and list only the new pages.' : 'Propose the sections and pages of a new help center.',
    `Plan at most ${MAX_PLANNED_SECTIONS} sections and ${MAX_PLANNED_PAGES} pages in total, ordered as a customer would read them: getting started first, then everyday tasks, then problems and errors, then account and billing.`,
    'For each page write a first draft of its body of about 150 to 400 words in the syntax below, with the headings, steps and blocks the finished page should have, so a person can complete it. Give each section an icon from the list.',
    HELP_SYNTAX,
    `Write every title, summary, tag and body in ${languageName(language)}. The summary says in one line what the plan covers.`,
  ].join('\n\n');
}

export function draftInstruction(language: HelpLanguage, mode: 'write' | 'improve'): string {
  return [
    ...RULES,
    mode === 'improve'
      ? 'Improve the page in <page>: keep what is correct, fix what is wrong or unclear, fill gaps the request names, and keep its structure unless the request asks otherwise.'
      : 'Write the complete page described in <page>: a short opening that says what the page helps with, then the content, using the blocks below where they help.',
    'Link to other pages of the help center listed in <help_center> where it helps the reader, with [text](page-slug).',
    HELP_SYNTAX,
    `Write the title, summary, tags and body in ${languageName(language)}. In notes, list in one or two lines any placeholders you left and what a person should check.`,
  ].join('\n\n');
}

export function translateInstruction(from: HelpLanguage, to: HelpLanguage, glossary = ''): string {
  return [
    `Translate the help page in <page> from ${languageName(from)} into ${languageName(to)} for the customers who read the help center in ${languageName(to)}.`,
    'Translate the meaning faithfully and naturally, the way a native technical writer would write the page; do not add, drop or reorder content and do not summarise.',
    'Keep the page syntax exactly: the same headings, ":::" blocks with their keywords (note, tip, info, warning, danger, steps, faq, tabs, cards, error), "@tab" lines, lists, tables and code blocks. Translate the titles and text inside them, but never the block keywords.',
    'Keep unchanged: code and commands, values in `inline code`, error codes, URLs, page slugs in links such as [text](page-slug) or [text](page-slug#heading), product and brand names, and placeholders in square brackets apart from their wording.',
    HELP_SYNTAX,
    ...(glossary ? [`Follow the glossary in <glossary> exactly; it overrides your own word choice.`] : []),
    `Write the title, summary, tags and body in ${languageName(to)}. In notes, list in one or two lines any terms a person should check, or leave it empty.`,
  ].join('\n\n');
}

export const helpTextsTranslationSchema = z.object({
  items: z.array(z.object({ id: z.string(), title: z.string(), description: z.string(), labels: z.array(z.string()) })),
});
export type HelpTextsTranslation = z.infer<typeof helpTextsTranslationSchema>;

export const HELP_TEXTS_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(helpTextsTranslationSchema));

export const HELP_TEXTS_JSON_SHAPE = 'Reply with one JSON object and nothing else, in this shape:\n{"items": [{"id": string, "title": string, "description": string, "labels": string[]}]}';

export function textsInstruction(from: HelpLanguage, to: HelpLanguage, glossary = ''): string {
  return [
    `Translate the short help center texts in <texts> from ${languageName(from)} into ${languageName(to)}: the help center's title and description, its section titles and descriptions, and the labels of its links and contact button.`,
    'Keep each text short and natural, as a native writer would name it on a website. Keep product and brand names, error codes and URLs unchanged.',
    'Return every item with the same id, and the labels in the same order and number as given. Leave a text empty only when the source is empty.',
    ...(glossary ? ['Follow the glossary in <glossary> exactly; it overrides your own word choice.'] : []),
  ].join('\n\n');
}

export interface PlannedPage {
  title: string;
  slug: string;
  kind: (typeof HELP_KINDS)[number];
  summary: string;
  tags: string[];
  body: string;
  path?: string | null;
}

export interface PlannedSection {
  title: string;
  slug: string;
  description: string;
  icon: (typeof HELP_ICONS)[number] | null;
  pages: PlannedPage[];
}

function clip(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export function cleanTags(tags: readonly string[], max: number): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const value = clip(tag, 32).toLowerCase();
    if (value && !out.includes(value)) out.push(value);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanDraft(draft: HelpDraft, fallbackTitle: string): HelpDraft {
  const title = clip(draft.title, 160);
  return {
    title: title.length >= 2 ? title : fallbackTitle,
    summary: clip(draft.summary, 300),
    tags: cleanTags(draft.tags, 12),
    body: draft.body.trim().slice(0, MAX_BODY),
    notes: draft.notes.trim().slice(0, 2000),
  };
}

type PlanLike = { summary?: string; sections: { title: string; slug: string; description: string; icon: (typeof HELP_ICONS)[number] | null; pages: (HelpPlan['sections'][number]['pages'][number] & { path?: string })[] }[] };

export function cleanPlan(plan: PlanLike, taken: { sections: ReadonlySet<string>; pages: ReadonlySet<string>; searchPath?: string }): PlannedSection[] {
  const paths = new Set<string>();
  const pages = new Set(taken.pages);
  const sections = new Map<string, PlannedSection>();
  let total = 0;
  for (const section of plan.sections.slice(0, MAX_PLANNED_SECTIONS * 2)) {
    const title = clip(section.title, 80);
    const slug = helpSlug(section.slug || title) || helpSlug(title);
    if (!slug || title.length < 2) continue;
    const target = sections.get(slug) ?? { title, slug, description: clip(section.description, 240), icon: section.icon, pages: [] };
    for (const page of section.pages) {
      if (total >= MAX_PLANNED_PAGES) break;
      const pageTitle = clip(page.title, 160);
      const base = helpSlug(page.slug || pageTitle) || helpSlug(pageTitle);
      if (!base || pageTitle.length < 2 || RESERVED_PAGE_SLUGS.includes(base)) continue;
      let pageSlug = base;
      for (let suffix = 2; pages.has(pageSlug); suffix += 1) pageSlug = `${base.slice(0, 60)}-${suffix}`;
      pages.add(pageSlug);
      const path = cleanPagePath(page.path ?? null);
      const usable = path && validPagePath(path) && !RESERVED_PAGE_SLUGS.includes(path.split('/')[0]) && path.split('/')[0] !== (taken.searchPath ?? 'search') && !paths.has(path) ? path : null;
      if (usable) paths.add(usable);
      target.pages.push({ title: pageTitle, slug: pageSlug, kind: page.kind, summary: clip(page.summary, 300), tags: cleanTags(page.tags, 8), body: page.body.trim().slice(0, MAX_BODY), ...(page.path !== undefined ? { path: usable } : {}) });
      total += 1;
    }
    if (target.pages.length) sections.set(slug, target);
    if (sections.size >= MAX_PLANNED_SECTIONS) break;
  }
  return [...sections.values()];
}

const blueprintPageSchema = plannedPageSchema.extend({ path: z.string() });

export const helpBlueprintSchema = z.object({
  summary: z.string(),
  title: z.string(),
  slug: z.string(),
  purpose: z.string(),
  description: z.string(),
  language: z.enum(LANGUAGES),
  languages: z.array(z.enum(LANGUAGES)),
  routing: z.object({ languageStyle: z.enum(HELP_LANGUAGE_STYLES), pageStyle: z.enum(HELP_PAGE_STYLES), searchPath: z.string() }),
  domains: z.array(z.object({ host: z.string(), language: z.enum(LANGUAGES).nullable() })),
  sections: z.array(
    z.object({
      title: z.string(),
      slug: z.string(),
      description: z.string(),
      icon: z.enum(HELP_ICONS).nullable(),
      pages: z.array(blueprintPageSchema),
    }),
  ),
});
export type HelpBlueprintRaw = z.infer<typeof helpBlueprintSchema>;

export const HELP_BLUEPRINT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(helpBlueprintSchema));

export const HELP_BLUEPRINT_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "title": string, "slug": string, "purpose": string, "description": string, "language": ${LANGUAGES.map((code) => `"${code}"`).join('|')}, "languages": string[], "routing": {"languageStyle": ${HELP_LANGUAGE_STYLES.map((style) => `"${style}"`).join('|')}, "pageStyle": ${HELP_PAGE_STYLES.map((style) => `"${style}"`).join('|')}, "searchPath": string}, "domains": [{"host": string, "language": string|null}], "sections": [{"title": string, "slug": string, "description": string, "icon": ${HELP_ICONS.map((icon) => `"${icon}"`).join('|')}|null, "pages": [{"title": string, "slug": string, "path": string, "kind": ${HELP_KINDS.map((kind) => `"${kind}"`).join('|')}, "summary": string, "tags": string[], "body": string}]}]}`;

export interface HelpBlueprint {
  summary: string;
  title: string;
  slug: string;
  purpose: string | null;
  description: string | null;
  language: HelpLanguage;
  languages: HelpLanguage[];
  routing: Pick<HelpRouting, 'languageStyle' | 'pageStyle' | 'searchPath'>;
  domains: { host: string; language: HelpLanguage | null }[];
  sections: PlannedSection[];
}

export function blueprintInstruction(mode: 'new' | 'existing', language: HelpLanguage): string {
  return [
    ...RULES,
    'You set up a help center from the description in <request>: who it is for and what it is for. A project can have several help centers, each with its own purpose, such as one for customers and one for partners or developers.',
    mode === 'existing'
      ? 'The help center in <current_help_center> already exists. Keep its title, slug and languages unless the request asks to change them, and propose only new sections and pages that fill gaps; to add pages to an existing section, repeat that section with the same slug and list only the new pages.'
      : 'Propose a new help center: a title, a short lowercase slug for its address, its purpose in one or two sentences, and a one-line description for its home page.',
    `Choose the default language ("language") and any other languages ("languages") from: ${LANGUAGES.map((code) => `${code} (${languageName(code)})`).join(', ')}. Offer other languages only when the request asks for them or names readers who need them.`,
    'Choose the addresses: languageStyle "prefix" serves the default language without a prefix and others under /<code>/, "prefix-all" puts every language under its code, "domain" serves each language on its own domain. pageStyle "flat" gives pages addresses like /<page>, "section" like /<section>/<page>. searchPath is one lowercase word for the search page, usually "search" or its translation.',
    'Suggest custom domains only when the request names them; never invent a domain. For the domain style, set each domain\'s language.',
    'A page "path" is its address when it should differ from the slug, in lowercase words joined by hyphens with "/" between parts; leave it empty to use the slug.',
    `Plan at most ${MAX_PLANNED_SECTIONS} sections and ${MAX_PLANNED_PAGES} pages in total, ordered as a reader would read them. For each page write a first draft of about 150 to 400 words in the syntax below.`,
    HELP_SYNTAX,
    `Write the title, purpose, description, section and page texts in ${mode === 'existing' ? languageName(language) : 'the default language you chose'}. The summary explains in two or three lines what you set up and why.`,
  ].join('\n\n');
}

export function cleanBlueprint(raw: HelpBlueprintRaw, taken: { sections: ReadonlySet<string>; pages: ReadonlySet<string> }, fixed: { language: HelpLanguage } | null = null): HelpBlueprint {
  const language = fixed?.language ?? raw.language;
  const languages = orderedLanguages(raw.languages).filter((code) => code !== language);
  const routing = routingOf({ languageStyle: raw.routing.languageStyle, pageStyle: raw.routing.pageStyle, searchPath: raw.routing.searchPath });
  const title = clip(raw.title, 120);
  const domains: HelpBlueprint['domains'] = [];
  for (const item of raw.domains) {
    const host = normalizeDomain(item.host);
    if (!isValidDomain(host) || domains.some((domain) => domain.host === host)) continue;
    domains.push({ host, language: item.language && (item.language === language || languages.includes(item.language)) ? item.language : null });
    if (domains.length >= MAX_DOMAINS) break;
  }
  const slug = helpSlug(raw.slug || title) || helpSlug(title);
  return {
    summary: raw.summary.trim().slice(0, 2000),
    title: title.length >= 2 ? title : 'Help center',
    slug: slug && PATH_SEGMENT.test(slug) ? slug : 'help',
    purpose: clip(raw.purpose, MAX_PURPOSE) || null,
    description: clip(raw.description, 400) || null,
    language,
    languages,
    routing: { languageStyle: routing.languageStyle, pageStyle: routing.pageStyle, searchPath: routing.searchPath },
    domains,
    sections: cleanPlan(raw, { ...taken, searchPath: routing.searchPath }),
  };
}
