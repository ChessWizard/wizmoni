import { describe, expect, it } from 'vitest';
import { blockText, heroHasSearch, linkKind, linkLabel, ownText, pickPages, visibleBlocks } from '@/core/help-design/blocks';
import type { HelpDesignDraft } from '@/core/help-design/claude';
import { CLAUDE_PRESET, cleanDesignDraft, designContext, designInstruction, helpDesignDraftSchema } from '@/core/help-design/claude';
import { DEFAULT_BLOCKS, defaultDesign, newBlock, parseDesign } from '@/core/help-design/model';
import { DESIGN_SITE_TEXT, articleCount, designSiteText } from '@/core/help-design/site-text';
import { addBlock, choosePreset, commit, dropIndex, historyOf, moveBlock, prepareDesign, redo, removeBlock, sameDesign, setBlockText, setComponent, setPalette, undo, updateBlock } from '@/core/help-design/studio';
import { LANGUAGES } from '@/core/languages/model';

function draftOf(patch: Partial<HelpDesignDraft> = {}): HelpDesignDraft {
  const base = defaultDesign();
  return {
    summary: 'Calm and clear.',
    mode: 'auto',
    light: { ...base.light, accent: '#0F766E' },
    dark: { ...base.dark },
    font: 'inter',
    headingFont: 'serif',
    scale: 1.1,
    radius: 'lg',
    density: 'spacious',
    shadow: 'none',
    components: { ...base.components, sections: { ...base.components.sections, columns: 2 } },
    blocks: [{ type: 'hero', enabled: true, texts: [{ language: 'en', title: 'How can we help?', body: '' }], limit: 6, tone: 'info', links: [], section: null }],
    customCss: '',
    ...patch,
  };
}

describe('design history', () => {
  it('undoes and redoes, keeps a bounded past and merges repeated edits of one control', () => {
    let history = historyOf(1);
    history = commit(history, 2);
    history = commit(history, 3, 'color');
    history = commit(history, 4, 'color');
    expect(history.past).toEqual([1, 2]);
    expect(history.present).toBe(4);
    history = undo(history);
    expect(history.present).toBe(2);
    expect(history.future).toEqual([4]);
    history = redo(history);
    expect(history.present).toBe(4);
    expect(undo(historyOf(1))).toEqual(historyOf(1));
    expect(redo(historyOf(1))).toEqual(historyOf(1));
    let long = historyOf(0);
    for (let index = 1; index <= 10; index++) long = commit(long, index, null, 3);
    expect(long.past).toEqual([7, 8, 9]);
    const branched = commit(undo(commit(historyOf('a'), 'b')), 'c');
    expect(branched.future).toEqual([]);
  });
});

describe('design editing helpers', () => {
  it('adds, updates, hides, moves and removes home page blocks', () => {
    const base = defaultDesign();
    const added = addBlock(base, 'banner', 1);
    expect(added.id).toBe('banner');
    expect(added.design.blocks[1].type).toBe('banner');
    const twice = addBlock(added.design, 'banner');
    expect(twice.id).toBe('banner-1');
    const hidden = updateBlock(twice.design, 'banner', { enabled: false });
    expect(visibleBlocks(hidden).map((block) => block.id)).not.toContain('banner');
    const moved = moveBlock(hidden, 'banner-1', 0);
    expect(moved.blocks[0].id).toBe('banner-1');
    expect(moveBlock(hidden, 'missing', 0)).toBe(hidden);
    expect(removeBlock(moved, 'banner-1').blocks.map((block) => block.id)).toEqual(hidden.blocks.filter((block) => block.id !== 'banner-1').map((block) => block.id));
  });

  it('works out where a dragged block lands', () => {
    expect(dropIndex(0, 2, false)).toBe(1);
    expect(dropIndex(0, 2, true)).toBe(2);
    expect(dropIndex(3, 0, false)).toBe(0);
    expect(dropIndex(3, 0, true)).toBe(1);
    expect(dropIndex(1, 1, true)).toBe(1);
  });

  it('edits colours, components and per-language texts without touching the rest', () => {
    const base = defaultDesign();
    const coloured = setPalette(base, 'dark', 'accent', '#ff0000');
    expect(coloured.dark.accent).toBe('#ff0000');
    expect(coloured.light).toBe(base.light);
    const hero = setComponent(base, 'hero', { size: 'lg' });
    expect(hero.components.hero).toEqual({ ...base.components.hero, size: 'lg' });
    expect(hero.components.footer).toBe(base.components.footer);
    const block = setBlockText(setBlockText(base.blocks[0], 'title', 'en', 'Hello'), 'title', 'tr', 'Merhaba');
    expect(block.title).toEqual({ en: 'Hello', tr: 'Merhaba' });
    expect(setBlockText(block, 'title', 'en', '').title).toEqual({ tr: 'Merhaba' });
    expect(sameDesign(base, defaultDesign())).toBe(true);
    expect(sameDesign(base, hero)).toBe(false);
  });

  it('switches to a ready-made theme, using the accent for the default one', () => {
    const mine = { ...defaultDesign(), customCss: '.hc-hero { opacity: 1; }', blocks: [newBlock('faq', [])] };
    const classic = choosePreset(mine, 'default', '#ff6600', true);
    expect(classic.light.accent).toBe('#ff6600');
    expect(classic.blocks).toEqual(mine.blocks);
    expect(classic.customCss).toBe(mine.customCss);
    const docs = choosePreset(mine, 'docs', '#ff6600', false);
    expect(docs.preset).toBe('docs');
    expect(docs.blocks[0].type).toBe('search');
  });

  it('checks a design before it is saved', () => {
    expect(prepareDesign({ nope: true })).toEqual({ error: 'help.design.error.invalid' });
    expect(prepareDesign({ ...defaultDesign(), customCss: '.a { color: red' })).toEqual({ error: 'help.design.error.css' });
    const cleaned = prepareDesign({ ...defaultDesign(), customCss: '@import url(https://x.test/a.css); .a { color: red; }' });
    expect('design' in cleaned && cleaned.design.customCss).toBe('.a { color: red; }');
    const doubled = prepareDesign({ ...defaultDesign(), blocks: [newBlock('faq', []), newBlock('faq', [])] });
    expect('design' in doubled && doubled.design.blocks.map((block) => block.id)).toEqual(['faq', 'faq-1']);
  });
});

describe('home page blocks on the site', () => {
  it('falls back to the default language and knows when the hero carries the search', () => {
    const block = { ...newBlock('markdown', []), title: { tr: 'Başlık', en: '  ' }, body: { tr: 'Gövde' } };
    expect(ownText(block, 'title', 'en')).toBe('');
    expect(blockText(block, 'title', 'en', 'tr')).toBe('Başlık');
    expect(blockText(block, 'body', 'de', 'tr')).toBe('Gövde');
    expect(heroHasSearch(defaultDesign())).toBe(true);
    expect(heroHasSearch({ blocks: [...DEFAULT_BLOCKS, newBlock('search', [])] })).toBe(false);
    expect(heroHasSearch({ blocks: [...DEFAULT_BLOCKS, { ...newBlock('search', []), enabled: false }] })).toBe(true);
    expect(linkLabel({ label: { tr: 'Durum' }, url: 'https://x.test' }, 'en', 'tr')).toBe('Durum');
    expect(linkLabel({ label: {}, url: 'https://x.test' }, 'en', 'tr')).toBe('https://x.test');
  });

  it('picks popular, recent and FAQ pages, optionally from one section', () => {
    const pages = [
      { slug: 'a', section: 'start', publishedAt: 1, kind: 'guide' },
      { slug: 'b', section: 'start', publishedAt: 5, kind: 'faq' },
      { slug: 'c', section: 'billing', publishedAt: 3, kind: 'faq' },
    ];
    expect(pickPages(pages, 'popular', 2).map((page) => page.slug)).toEqual(['a', 'b']);
    expect(pickPages(pages, 'recent', 2).map((page) => page.slug)).toEqual(['b', 'c']);
    expect(pickPages(pages, 'faq', 5).map((page) => page.slug)).toEqual(['b', 'c']);
    expect(pickPages(pages, 'faq', 5, 'billing').map((page) => page.slug)).toEqual(['c']);
  });

  it('accepts only safe link targets', () => {
    expect(linkKind('https://status.example.com')).toBe('external');
    expect(linkKind('mailto:help@example.com')).toBe('mail');
    expect(linkKind('getting-started#install')).toBe('page');
    expect(linkKind('javascript:alert(1)')).toBe('invalid');
    expect(linkKind('/etc/passwd')).toBe('invalid');
  });

  it('has the built-in block wording in every site language', () => {
    for (const code of LANGUAGES) {
      const text = DESIGN_SITE_TEXT[code];
      for (const value of Object.values(text)) expect(value.trim(), code).toBeTruthy();
      expect(text.articles, code).toContain('{count}');
    }
    expect(designSiteText('xx')).toBe(DESIGN_SITE_TEXT.en);
    expect(articleCount('en', 1)).toBe('1 article');
    expect(articleCount('tr', 1200, 'tr-TR')).toBe('1.200 makale');
  });
});

describe('designing with Claude', () => {
  it('describes the help center, the current design and the languages to write in', () => {
    const subject = { title: 'Yardım', description: null, purpose: 'Müşteriler için', language: 'tr', languages: ['en'], sections: [{ slug: 'start', title: 'Başlangıç' }], pages: 4 };
    const context = designContext(subject, defaultDesign());
    expect(context).toContain('<current_design>');
    expect(context).toContain('start (Başlangıç)');
    expect(context).toContain('<ready_made_themes>');
    expect(designContext(subject, null)).not.toContain('<current_design>');
    expect(designInstruction(subject, true)).toContain('tr = Turkish');
    expect(designInstruction(subject, false)).toContain('from scratch');
  });

  it('turns an answer into a valid design and drops what it may not contain', () => {
    const base = parseDesign({}, '#123456');
    const raw = draftOf({
      light: { ...base.light, accent: '#ABC', text: 'blue', heroFrom: '#0F766E' },
      scale: 3,
      components: { ...base.components, sections: { ...base.components.sections, columns: 9 }, footer: { variant: 'columns', text: 'x'.repeat(900) } },
      blocks: [
        { type: 'hero', enabled: true, texts: [{ language: 'en', title: 'Hi', body: '' }, { language: 'tr', title: 'Merhaba', body: 'Nasıl yardımcı olabiliriz?' }, { language: 'xx', title: 'No', body: '' }], limit: 99, tone: 'info', links: [], section: null },
        { type: 'popular', enabled: true, texts: [], limit: 0.2, tone: 'info', links: [], section: 'missing' },
        { type: 'popular', enabled: false, texts: [], limit: 4, tone: 'info', links: [], section: 'start' },
        { type: 'links', enabled: true, texts: [], limit: 6, tone: 'accent', links: [{ label: 'Status', url: 'https://status.example.com' }, { label: 'Bad', url: 'javascript:alert(1)' }, { label: '', url: 'https://x.test' }], section: null },
      ],
      customCss: '@import url(https://evil.test/x.css); .hc-hero h1 { letter-spacing: -1px; }',
    });
    const design = cleanDesignDraft(raw, { base, language: 'tr', languages: ['en'], sections: ['start'] });
    expect(design.preset).toBe(CLAUDE_PRESET);
    expect(design.light.accent).toBe('#aabbcc');
    expect(design.light.text).toBe(base.light.text);
    expect(design.light.heroFrom).toBe('#0f766e');
    expect(design.scale).toBe(1.25);
    expect(design.components.sections.columns).toBe(4);
    expect(design.components.footer.text).toHaveLength(400);
    expect(design.blocks.map((block) => block.id)).toEqual(['hero', 'popular', 'popular-1', 'links']);
    expect(design.blocks[0].title).toEqual({ en: 'Hi', tr: 'Merhaba' });
    expect(design.blocks[0].body).toEqual({ tr: 'Nasıl yardımcı olabiliriz?' });
    expect(design.blocks[0].limit).toBe(24);
    expect(design.blocks[1].limit).toBe(1);
    expect(design.blocks[1].section).toBeNull();
    expect(design.blocks[2]).toMatchObject({ enabled: false, section: 'start' });
    expect(design.blocks[3].links).toEqual([{ label: { tr: 'Status' }, url: 'https://status.example.com' }]);
    expect(design.customCss).toBe('.hc-hero h1 { letter-spacing: -1px; }');
    expect(cleanDesignDraft(draftOf({ blocks: [] }), { base, language: 'tr', languages: [], sections: [] }).blocks).toEqual(base.blocks);
  });

  it('keeps the answer schema simple enough for structured output', () => {
    expect(helpDesignDraftSchema.safeParse(draftOf()).success).toBe(true);
  });
});
