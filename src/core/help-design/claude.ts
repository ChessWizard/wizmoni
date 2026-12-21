import { z } from 'zod';
import { isLanguage, languageName } from '../languages/model';
import { linkKind } from './blocks';
import { cleanCustomCss } from './css';
import type { Block, Design, Palette } from './model';
import {
  ARTICLE_LAYOUTS,
  BLOCK_TYPES,
  BUTTON_SHAPES,
  BUTTON_VARIANTS,
  CALLOUT_VARIANTS,
  CUSTOM_CSS_MAX,
  DENSITIES,
  FONTS,
  FOOTER_VARIANTS,
  HEADER_VARIANTS,
  HERO_VARIANTS,
  LIST_VARIANTS,
  MODES,
  RADII,
  SEARCH_VARIANTS,
  SECTION_VARIANTS,
  SHADOWS,
  WIDTHS,
  designSchema,
  newBlock,
} from './model';
import { PRESETS } from './presets';

export const MAX_DESIGN_PROMPT = 4000;
export const CLAUDE_PRESET = 'custom';

const PALETTE_KEYS = ['accent', 'accentText', 'background', 'surface', 'text', 'muted', 'border', 'link', 'headerBackground', 'headerText', 'heroFrom', 'heroTo', 'heroText'] as const;
const TONES = ['info', 'ok', 'warn', 'accent'] as const;

const draftPalette = z.object(Object.fromEntries(PALETTE_KEYS.map((key) => [key, z.string()])) as Record<(typeof PALETTE_KEYS)[number], z.ZodString>);

const draftBlock = z.object({
  type: z.enum(BLOCK_TYPES),
  enabled: z.boolean(),
  texts: z.array(z.object({ language: z.string(), title: z.string(), body: z.string() })),
  limit: z.number(),
  tone: z.enum(TONES),
  links: z.array(z.object({ label: z.string(), url: z.string() })),
  section: z.string().nullable(),
});

export const helpDesignDraftSchema = z.object({
  summary: z.string(),
  mode: z.enum(MODES),
  light: draftPalette,
  dark: draftPalette,
  font: z.enum(FONTS),
  headingFont: z.enum(FONTS),
  scale: z.number(),
  radius: z.enum(RADII),
  density: z.enum(DENSITIES),
  shadow: z.enum(SHADOWS),
  components: z.object({
    header: z.object({ variant: z.enum(HEADER_VARIANTS), sticky: z.boolean(), search: z.boolean(), languages: z.boolean() }),
    hero: z.object({ variant: z.enum(HERO_VARIANTS), align: z.enum(['left', 'center']), size: z.enum(['sm', 'md', 'lg']) }),
    search: z.object({ variant: z.enum(SEARCH_VARIANTS), size: z.enum(['md', 'lg']) }),
    sections: z.object({ variant: z.enum(SECTION_VARIANTS), columns: z.number(), counts: z.boolean(), descriptions: z.boolean() }),
    list: z.object({ variant: z.enum(LIST_VARIANTS), excerpts: z.boolean() }),
    article: z.object({ layout: z.enum(ARTICLE_LAYOUTS), toc: z.boolean(), width: z.enum(WIDTHS), updated: z.boolean(), breadcrumbs: z.boolean() }),
    callout: z.object({ variant: z.enum(CALLOUT_VARIANTS) }),
    button: z.object({ variant: z.enum(BUTTON_VARIANTS), shape: z.enum(BUTTON_SHAPES) }),
    footer: z.object({ variant: z.enum(FOOTER_VARIANTS), text: z.string() }),
  }),
  blocks: z.array(draftBlock),
  customCss: z.string(),
});
export type HelpDesignDraft = z.infer<typeof helpDesignDraftSchema>;

export const HELP_DESIGN_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(helpDesignDraftSchema));

const choices = (values: readonly string[]) => values.map((value) => `"${value}"`).join('|');
const paletteShape = `{${PALETTE_KEYS.map((key) => `"${key}": "#rrggbb"`).join(', ')}}`;

export const HELP_DESIGN_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "mode": ${choices(MODES)}, "light": ${paletteShape}, "dark": ${paletteShape}, "font": ${choices(FONTS)}, "headingFont": ${choices(FONTS)}, "scale": number, "radius": ${choices(RADII)}, "density": ${choices(DENSITIES)}, "shadow": ${choices(SHADOWS)},
"components": {"header": {"variant": ${choices(HEADER_VARIANTS)}, "sticky": boolean, "search": boolean, "languages": boolean}, "hero": {"variant": ${choices(HERO_VARIANTS)}, "align": "left"|"center", "size": "sm"|"md"|"lg"}, "search": {"variant": ${choices(SEARCH_VARIANTS)}, "size": "md"|"lg"}, "sections": {"variant": ${choices(SECTION_VARIANTS)}, "columns": 1-4, "counts": boolean, "descriptions": boolean}, "list": {"variant": ${choices(LIST_VARIANTS)}, "excerpts": boolean}, "article": {"layout": ${choices(ARTICLE_LAYOUTS)}, "toc": boolean, "width": ${choices(WIDTHS)}, "updated": boolean, "breadcrumbs": boolean}, "callout": {"variant": ${choices(CALLOUT_VARIANTS)}}, "button": {"variant": ${choices(BUTTON_VARIANTS)}, "shape": ${choices(BUTTON_SHAPES)}}, "footer": {"variant": ${choices(FOOTER_VARIANTS)}, "text": string}},
"blocks": [{"type": ${choices(BLOCK_TYPES)}, "enabled": boolean, "texts": [{"language": language code, "title": string, "body": string}], "limit": 1-24, "tone": ${choices(TONES)}, "links": [{"label": string, "url": string}], "section": section slug | null}],
"customCss": string}`;

export interface DesignSubject {
  title: string;
  description: string | null;
  purpose: string | null;
  language: string;
  languages: readonly string[];
  sections: readonly { slug: string; title: string }[];
  pages: number;
}

export function designContext(subject: DesignSubject, current: Design | null): string {
  const lines = [
    `Title: ${subject.title}`,
    ...(subject.purpose ? [`Purpose: ${subject.purpose}`] : []),
    ...(subject.description ? [`Description: ${subject.description}`] : []),
    `Default language: ${subject.language}`,
    `Other languages: ${subject.languages.join(', ') || '-'}`,
    `Published or draft pages: ${subject.pages}`,
    `Sections: ${subject.sections.map((section) => `${section.slug} (${section.title})`).join(', ') || '-'}`,
  ];
  const blocks = [`<help_center>\n${lines.join('\n')}\n</help_center>`];
  if (current) blocks.push(`<current_design>\n${JSON.stringify(current)}\n</current_design>`);
  blocks.push(`<ready_made_themes>\n${PRESETS.map((preset) => `${preset.id}: ${JSON.stringify({ mode: preset.design.mode, font: preset.design.font, radius: preset.design.radius, accent: preset.design.light.accent, components: preset.design.components })}`).join('\n')}\n</ready_made_themes>`);
  return blocks.join('\n\n');
}

export function designInstruction(subject: Pick<DesignSubject, 'language' | 'languages'>, hasCurrent: boolean): string {
  const languages = [subject.language, ...subject.languages];
  return [
    'You design the look of a public help center: its colours, type, shapes and the blocks of its home page. The request in <request> describes what the owner wants; <help_center> says what the help center is about.',
    hasCurrent ? 'Start from <current_design> and change what the request asks for; keep everything the request does not mention.' : 'Design it from scratch; <ready_made_themes> shows the available building blocks and good combinations.',
    'Colours are six-digit hex codes. "light" is the light palette and "dark" the dark one; fill both even when mode is "light" or "dark". Keep readable contrast (at least 4.5:1) for text on background and surface, accentText on accent, headerText on headerBackground and heroText on heroFrom and heroTo. "muted" is for secondary text, "border" for lines, "link" for links inside articles.',
    'mode "auto" follows the reader\'s system and lets them switch. scale is the text size factor between 0.85 and 1.25 (1 is normal).',
    'Header: "bar" brand and search in one bar, "centered" brand centred above, "transparent" no background, "minimal" just the name. Hero: "gradient" from heroFrom to heroTo, "solid" heroFrom, "split" text beside the search, "plain" no background. Search: "pill", "box" or "underline". Sections: "cards" with page lists, "tiles" compact boxes, "list" plain rows, "icons" large icons. Page lists: "plain", "divided" or "cards". Article layout: "single" without the side menu, "sidebar-left" or "sidebar-right". Callouts: "soft", "bordered" or "solid". Footer: "simple", "columns" or "minimal".',
    'Blocks are the home page from top to bottom: "hero" title, intro and search; "search" a search bar on its own; "sections" the sections of the help center; "popular" the first pages; "recent" the latest updated pages; "faq" questions and answers written in the body or the FAQ pages; "banner" a short notice with a tone and an optional link; "markdown" free text; "links" a list of links; "contact" the contact box. limit is how many items a list block shows. section limits popular, recent and faq to one section slug from <help_center>, or null.',
    `Block texts are optional: leave title and body empty to use the built-in wording. When you write them, add one entry per language in texts, using only these codes: ${languages.join(', ')}; write each in that language (${languages.filter(isLanguage).map((code) => `${code} = ${languageName(code)}`).join(', ')}). Bodies may use Markdown. For a faq body write each question as ":::faq The question?" followed by its answer and a ":::" line.`,
    'Link urls are full https:// addresses or the slug of a help page. Never invent facts, prices, addresses or links the request does not give.',
    'Use customCss only when nothing above can express the request. It is plain CSS for the help site, aimed at its .hc- classes, with no @import and no url() other than https.',
    'Write summary in the language of the request: one or two sentences on the look you chose.',
  ].join('\n\n');
}

function color(value: string, fallback: string): string {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : fallback;
}

function palette(raw: Record<string, string>, base: Palette): Palette {
  return Object.fromEntries(PALETTE_KEYS.map((key) => [key, color(raw[key] ?? '', base[key])])) as unknown as Palette;
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export interface CleanContext {
  base: Design;
  language: string;
  languages: readonly string[];
  sections: readonly string[];
}

function cleanBlocks(raw: HelpDesignDraft['blocks'], context: CleanContext): Block[] {
  const allowed = new Set([context.language, ...context.languages]);
  const sections = new Set(context.sections);
  const out: Block[] = [];
  for (const item of raw.slice(0, 30)) {
    const base = newBlock(
      item.type,
      out.map((block) => block.id),
    );
    const title: Record<string, string> = {};
    const body: Record<string, string> = {};
    for (const text of item.texts) {
      if (!allowed.has(text.language)) continue;
      if (text.title.trim()) title[text.language] = text.title.trim().slice(0, 4000);
      if (text.body.trim()) body[text.language] = text.body.trim().slice(0, 4000);
    }
    const links = item.links
      .filter((link) => linkKind(link.url) !== 'invalid' && link.label.trim())
      .slice(0, 12)
      .map((link) => ({ label: { [context.language]: link.label.trim().slice(0, 4000) }, url: link.url.trim().slice(0, 500) }));
    out.push({
      ...base,
      enabled: item.enabled,
      title,
      body,
      limit: Math.round(clamp(item.limit, 1, 24, base.limit)),
      tone: item.tone,
      links,
      section: item.section && sections.has(item.section) ? item.section : null,
    });
  }
  return out;
}

export function cleanDesignDraft(raw: HelpDesignDraft, context: CleanContext): Design {
  const base = context.base;
  const parts = raw.components;
  const css = raw.customCss.slice(0, CUSTOM_CSS_MAX);
  const blocks = cleanBlocks(raw.blocks, context);
  const candidate = {
    preset: CLAUDE_PRESET,
    mode: raw.mode,
    light: palette(raw.light, base.light),
    dark: palette(raw.dark, base.dark),
    font: raw.font,
    headingFont: raw.headingFont,
    scale: Math.round(clamp(raw.scale, 0.85, 1.25, base.scale) * 100) / 100,
    radius: raw.radius,
    density: raw.density,
    shadow: raw.shadow,
    components: {
      ...parts,
      sections: { ...parts.sections, columns: Math.round(clamp(parts.sections.columns, 1, 4, base.components.sections.columns)) },
      footer: { ...parts.footer, text: parts.footer.text.slice(0, 400) },
    },
    blocks: blocks.length ? blocks : base.blocks,
    customCss: css.trim() ? cleanCustomCss(css) : '',
  };
  const parsed = designSchema.safeParse(candidate);
  return parsed.success ? parsed.data : { ...base, preset: CLAUDE_PRESET };
}
