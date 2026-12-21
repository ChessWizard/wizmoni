import type { Block, BlockType, Design } from './model';

export const LIST_BLOCKS: readonly BlockType[] = ['popular', 'recent', 'faq'];
export const TEXT_BLOCKS: readonly BlockType[] = ['hero', 'search', 'sections', 'popular', 'recent', 'faq', 'banner', 'markdown', 'links', 'contact'];
export const BODY_BLOCKS: readonly BlockType[] = ['hero', 'faq', 'banner', 'markdown', 'contact'];
export const LIMIT_BLOCKS: readonly BlockType[] = ['sections', 'popular', 'recent', 'faq'];
export const TONE_BLOCKS: readonly BlockType[] = ['banner'];
export const LINK_BLOCKS: readonly BlockType[] = ['links', 'banner'];
export const SECTION_BLOCKS: readonly BlockType[] = ['popular', 'recent', 'faq'];

export function visibleBlocks(design: Pick<Design, 'blocks'>): Block[] {
  return design.blocks.filter((block) => block.enabled);
}

export function heroHasSearch(design: Pick<Design, 'blocks'>): boolean {
  return !design.blocks.some((block) => block.enabled && block.type === 'search');
}

export function ownText(block: Pick<Block, 'title' | 'body'>, field: 'title' | 'body', language: string): string {
  const value = block[field][language];
  return value && value.trim() ? value.trim() : '';
}

export function blockText(block: Pick<Block, 'title' | 'body'>, field: 'title' | 'body', language: string, fallback: string): string {
  return ownText(block, field, language) || ownText(block, field, fallback);
}

export function linkLabel(link: Block['links'][number], language: string, fallback: string): string {
  const own = link.label[language]?.trim();
  if (own) return own;
  const base = link.label[fallback]?.trim();
  if (base) return base;
  return Object.values(link.label).find((value) => value.trim())?.trim() ?? link.url;
}

export interface PickablePage {
  slug: string;
  section: string | null;
  publishedAt: number;
  kind: string;
}

export function pickPages<T extends PickablePage>(pages: readonly T[], type: BlockType, limit: number, section: string | null = null): T[] {
  const scoped = section ? pages.filter((page) => page.section === section) : [...pages];
  if (type === 'recent') return [...scoped].sort((a, b) => b.publishedAt - a.publishedAt || a.slug.localeCompare(b.slug)).slice(0, limit);
  if (type === 'faq') return scoped.filter((page) => page.kind === 'faq').slice(0, limit);
  return scoped.slice(0, limit);
}

export function linkKind(url: string): 'external' | 'mail' | 'page' | 'invalid' {
  const value = url.trim();
  if (/^https?:\/\/[^\s]+$/i.test(value)) return 'external';
  if (/^mailto:[^\s]+$/i.test(value)) return 'mail';
  if (/^[a-z0-9][a-z0-9-]*(?:#[a-z0-9-]+)?$/.test(value)) return 'page';
  return 'invalid';
}
