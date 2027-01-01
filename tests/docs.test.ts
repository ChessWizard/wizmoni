import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bodyOf, DOCS, LANGUAGES, renderFile, renderIndex, SECTIONS } from '../scripts/docs-nav.mjs';

/**
 * The documentation is part of the product: both languages carry the same sections, each
 * page opens with a heading and a summary, the navigation is what the generator writes,
 * and no relative link points at a missing file.
 */
const LINK = /(?:\]\(|(?:src|srcset)=")(?!https?:|mailto:|#)([^)\s"]+)[)"]/g;
const HEADING_LINK = /\]\((?!https?:|mailto:)([^)\s#]*)#([^)\s]+)\)/g;

const withoutCode = (text: string) => text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
const slugOf = (heading: string) => heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replaceAll(' ', '-');

function headingsOf(path: string): Set<string> {
  const seen = new Map<string, number>();
  return new Set(
    [...withoutCode(readFileSync(path, 'utf8')).matchAll(/^#{1,6} +(.+?) *$/gm)].map((match) => {
      const slug = slugOf(match[1]);
      const before = seen.get(slug) ?? 0;
      seen.set(slug, before + 1);
      return before ? `${slug}-${before}` : slug;
    }),
  );
}

describe('sections', () => {
  it.each(LANGUAGES)('%s has exactly the listed sections', (language) => {
    const onDisk = readdirSync(join(DOCS, language))
      .filter((name) => name.endsWith('.md') && name !== 'README.md')
      .map((name) => name.replace(/\.md$/, ''))
      .sort();
    expect(onDisk).toEqual(SECTIONS.map((section) => section.slug).sort());
  });

  it('names every section in both languages', () => {
    for (const section of SECTIONS) for (const language of LANGUAGES) expect(section[language], section.slug).toBeTruthy();
  });
});

describe('pages', () => {
  const pages = LANGUAGES.flatMap((language) =>
    SECTIONS.map((section, index) => ({ language, section, index, path: join(DOCS, language, `${section.slug}.md`) })),
  );

  it.each(pages.map((page) => [`${page.language}/${page.section.slug}`, page] as const))('%s has current navigation', (_name, page) => {
    expect(readFileSync(page.path, 'utf8')).toBe(renderFile(page.path, page.section, page.index, page.language));
  });

  it.each(pages.map((page) => [`${page.language}/${page.section.slug}`, page] as const))('%s opens with its title and a summary', (_name, page) => {
    const body = bodyOf(readFileSync(page.path, 'utf8'));
    expect(body.split('\n')[0]).toBe(`# ${page.section[page.language]}`);
    expect(body.split('\n').slice(1).find((line) => line.trim() && !line.startsWith('#'))).toBeTruthy();
  });

  it('resolves every relative link', () => {
    const files = [
      ...pages.map((page) => page.path),
      ...LANGUAGES.map((language) => join(DOCS, language, 'README.md')),
      join(DOCS, 'README.md'),
      join(process.cwd(), 'README.md'),
      join(process.cwd(), 'README.tr.md'),
      join(process.cwd(), 'CLAUDE.md'),
    ];
    const broken: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
      for (const match of text.matchAll(LINK)) {
        const target = match[1].split('#')[0];
        if (target && !target.startsWith('/') && !existsSync(join(file, '..', target))) broken.push(`${file} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('points every heading link at a heading that exists', () => {
    const files = [
      ...pages.map((page) => page.path),
      ...LANGUAGES.map((language) => join(DOCS, language, 'README.md')),
      ...['README.md', 'README.tr.md', 'CHANGELOG.md', 'CHANGELOG.tr.md'].map((name) => join(process.cwd(), name)),
    ];
    const headings = new Map<string, Set<string>>();
    const broken: string[] = [];
    for (const file of files) {
      for (const [, target, heading] of withoutCode(readFileSync(file, 'utf8')).replace(/`[^`\n]*`/g, '').matchAll(HEADING_LINK)) {
        const path = target ? join(file, '..', target) : file;
        if (!path.endsWith('.md') || !existsSync(path)) continue;
        if (!headings.has(path)) headings.set(path, headingsOf(path));
        if (!headings.get(path)?.has(decodeURIComponent(heading))) broken.push(`${file} → ${target}#${heading}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

describe('indexes', () => {
  it.each(LANGUAGES)('%s index is current', (language) => {
    expect(readFileSync(join(DOCS, language, 'README.md'), 'utf8')).toBe(renderIndex(language));
  });

  it('link the two languages', () => {
    expect(readFileSync(join(DOCS, 'en', 'README.md'), 'utf8')).toContain('../tr/README.md');
    expect(readFileSync(join(DOCS, 'tr', 'README.md'), 'utf8')).toContain('../en/README.md');
    expect(readFileSync('README.md', 'utf8')).toContain('README.tr.md');
    expect(readFileSync('README.tr.md', 'utf8')).toContain('README.md');
  });
});
