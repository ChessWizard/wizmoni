import { z } from 'zod';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const paletteSchema = z.object({
  accent: color,
  accentText: color,
  background: color,
  surface: color,
  text: color,
  muted: color,
  border: color,
  link: color,
  headerBackground: color,
  headerText: color,
  heroFrom: color,
  heroTo: color,
  heroText: color,
});
export type Palette = z.infer<typeof paletteSchema>;

export const FONTS = ['system', 'inter', 'humanist', 'serif', 'rounded', 'mono'] as const;
export const RADII = ['none', 'sm', 'md', 'lg', 'xl'] as const;
export const DENSITIES = ['compact', 'comfortable', 'spacious'] as const;
export const SHADOWS = ['none', 'soft', 'strong'] as const;
export const MODES = ['light', 'dark', 'auto'] as const;

export const HEADER_VARIANTS = ['bar', 'centered', 'transparent', 'minimal'] as const;
export const HERO_VARIANTS = ['gradient', 'solid', 'split', 'plain'] as const;
export const SEARCH_VARIANTS = ['pill', 'box', 'underline'] as const;
export const SECTION_VARIANTS = ['cards', 'tiles', 'list', 'icons'] as const;
export const LIST_VARIANTS = ['plain', 'divided', 'cards'] as const;
export const ARTICLE_LAYOUTS = ['single', 'sidebar-left', 'sidebar-right'] as const;
export const WIDTHS = ['narrow', 'normal', 'wide'] as const;
export const CALLOUT_VARIANTS = ['soft', 'bordered', 'solid'] as const;
export const BUTTON_VARIANTS = ['solid', 'outline', 'soft'] as const;
export const BUTTON_SHAPES = ['rounded', 'pill', 'square'] as const;
export const FOOTER_VARIANTS = ['simple', 'columns', 'minimal'] as const;

export const componentsSchema = z.object({
  header: z.object({ variant: z.enum(HEADER_VARIANTS).default('bar'), sticky: z.boolean().default(true), search: z.boolean().default(true), languages: z.boolean().default(true) }).default({ variant: 'bar', sticky: true, search: true, languages: true }),
  hero: z.object({ variant: z.enum(HERO_VARIANTS).default('gradient'), align: z.enum(['left', 'center']).default('center'), size: z.enum(['sm', 'md', 'lg']).default('md') }).default({ variant: 'gradient', align: 'center', size: 'md' }),
  search: z.object({ variant: z.enum(SEARCH_VARIANTS).default('pill'), size: z.enum(['md', 'lg']).default('lg') }).default({ variant: 'pill', size: 'lg' }),
  sections: z.object({ variant: z.enum(SECTION_VARIANTS).default('cards'), columns: z.number().int().min(1).max(4).default(3), counts: z.boolean().default(true), descriptions: z.boolean().default(true) }).default({ variant: 'cards', columns: 3, counts: true, descriptions: true }),
  list: z.object({ variant: z.enum(LIST_VARIANTS).default('divided'), excerpts: z.boolean().default(true) }).default({ variant: 'divided', excerpts: true }),
  article: z.object({ layout: z.enum(ARTICLE_LAYOUTS).default('sidebar-left'), toc: z.boolean().default(true), width: z.enum(WIDTHS).default('normal'), updated: z.boolean().default(true), breadcrumbs: z.boolean().default(true) }).default({ layout: 'sidebar-left', toc: true, width: 'normal', updated: true, breadcrumbs: true }),
  callout: z.object({ variant: z.enum(CALLOUT_VARIANTS).default('soft') }).default({ variant: 'soft' }),
  button: z.object({ variant: z.enum(BUTTON_VARIANTS).default('solid'), shape: z.enum(BUTTON_SHAPES).default('rounded') }).default({ variant: 'solid', shape: 'rounded' }),
  footer: z.object({ variant: z.enum(FOOTER_VARIANTS).default('simple'), text: z.string().max(400).default('') }).default({ variant: 'simple', text: '' }),
});
export type Components = z.infer<typeof componentsSchema>;

export const BLOCK_TYPES = ['hero', 'search', 'sections', 'popular', 'recent', 'faq', 'banner', 'markdown', 'links', 'contact'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

const localized = z.record(z.string().max(12), z.string().max(4000)).default({});

export const blockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(BLOCK_TYPES),
  enabled: z.boolean().default(true),
  title: localized,
  body: localized,
  limit: z.number().int().min(1).max(24).default(6),
  tone: z.enum(['info', 'ok', 'warn', 'accent']).default('info'),
  links: z.array(z.object({ label: localized, url: z.string().max(500) })).max(12).default([]),
  section: z.string().max(80).nullable().default(null),
});
export type Block = z.infer<typeof blockSchema>;

export const CUSTOM_CSS_MAX = 20_000;

export const designSchema = z.object({
  preset: z.string().max(40).default('default'),
  mode: z.enum(MODES).default('light'),
  light: paletteSchema,
  dark: paletteSchema,
  font: z.enum(FONTS).default('system'),
  headingFont: z.enum(FONTS).default('system'),
  scale: z.number().min(0.85).max(1.25).default(1),
  radius: z.enum(RADII).default('md'),
  density: z.enum(DENSITIES).default('comfortable'),
  shadow: z.enum(SHADOWS).default('soft'),
  components: componentsSchema,
  blocks: z.array(blockSchema).max(30),
  customCss: z.string().max(CUSTOM_CSS_MAX).default(''),
});
export type Design = z.infer<typeof designSchema>;
export type DesignInput = z.input<typeof designSchema>;

export const LIGHT: Palette = {
  accent: '#2563eb',
  accentText: '#ffffff',
  background: '#ffffff',
  surface: '#f6f8fb',
  text: '#111827',
  muted: '#5b6474',
  border: '#e3e7ee',
  link: '#1d4ed8',
  headerBackground: '#ffffff',
  headerText: '#111827',
  heroFrom: '#1e3a8a',
  heroTo: '#2563eb',
  heroText: '#ffffff',
};

export const DARK: Palette = {
  accent: '#60a5fa',
  accentText: '#0b1220',
  background: '#0b1220',
  surface: '#111a2e',
  text: '#e5e9f2',
  muted: '#9aa4b6',
  border: '#22304a',
  link: '#93c5fd',
  headerBackground: '#0b1220',
  headerText: '#e5e9f2',
  heroFrom: '#0f172a',
  heroTo: '#1e3a8a',
  heroText: '#ffffff',
};

export const DEFAULT_BLOCKS: Block[] = [
  { id: 'hero', type: 'hero', enabled: true, title: {}, body: {}, limit: 6, tone: 'info', links: [], section: null },
  { id: 'sections', type: 'sections', enabled: true, title: {}, body: {}, limit: 12, tone: 'info', links: [], section: null },
  { id: 'popular', type: 'popular', enabled: true, title: {}, body: {}, limit: 6, tone: 'info', links: [], section: null },
  { id: 'contact', type: 'contact', enabled: true, title: {}, body: {}, limit: 6, tone: 'info', links: [], section: null },
];

export function defaultDesign(): Design {
  return designSchema.parse({ light: LIGHT, dark: DARK, components: {}, blocks: DEFAULT_BLOCKS });
}

export function parseDesign(value: unknown, accent?: string | null): Design {
  const base = defaultDesign();
  const withAccent = accent && /^#[0-9a-fA-F]{6}$/.test(accent) ? { ...base, light: { ...base.light, accent, link: accent, heroTo: accent } } : base;
  if (!value || typeof value !== 'object') return withAccent;
  const raw = value as Record<string, unknown>;
  const merged = {
    ...withAccent,
    ...raw,
    light: { ...withAccent.light, ...(raw.light as object | undefined) },
    dark: { ...withAccent.dark, ...(raw.dark as object | undefined) },
    components: mergeComponents(withAccent.components, raw.components),
    blocks: Array.isArray(raw.blocks) ? raw.blocks : withAccent.blocks,
  };
  const parsed = designSchema.safeParse(merged);
  return parsed.success ? parsed.data : withAccent;
}

function mergeComponents(base: Components, raw: unknown): Components {
  if (!raw || typeof raw !== 'object') return base;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key in base && value && typeof value === 'object') out[key] = { ...(base as Record<string, object>)[key], ...(value as object) };
  }
  return out as Components;
}

export function newBlock(type: BlockType, taken: readonly string[]): Block {
  let index = 1;
  while (taken.includes(`${type}-${index}`)) index += 1;
  return blockSchema.parse({ id: taken.includes(type) ? `${type}-${index}` : type, type, limit: type === 'sections' ? 12 : 6 });
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved);
  return next;
}
