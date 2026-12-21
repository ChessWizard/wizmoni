import { describe, expect, it } from 'vitest';
import { cleanCustomCss, designClasses, designCss } from '@/core/help-design/css';
import { DEFAULT_BLOCKS, defaultDesign, moveItem, newBlock, parseDesign } from '@/core/help-design/model';
import { PRESETS, applyPreset, presetOf } from '@/core/help-design/presets';

describe('help center design', () => {
  it('has a default design and valid presets', () => {
    const design = defaultDesign();
    expect(design.preset).toBe('default');
    expect(design.blocks.map((block) => block.type)).toEqual(DEFAULT_BLOCKS.map((block) => block.type));
    expect(PRESETS.map((preset) => preset.id)).toEqual(['default', 'minimal', 'midnight', 'friendly', 'corporate', 'docs']);
    expect(presetOf('nope').id).toBe('default');
    expect(presetOf('docs').design.blocks[0].type).toBe('search');
  });

  it('reads stored designs leniently and keeps the old accent colour', () => {
    expect(parseDesign(null, '#ff0000').light.accent).toBe('#ff0000');
    const stored = parseDesign({ font: 'serif', components: { hero: { variant: 'split' } }, light: { text: '#000000' } });
    expect(stored.font).toBe('serif');
    expect(stored.components.hero).toEqual({ variant: 'split', align: 'center', size: 'md' });
    expect(stored.components.search.variant).toBe('pill');
    expect(stored.light.text).toBe('#000000');
    expect(parseDesign({ radius: 'enormous' }).radius).toBe('md');
  });

  it('switches presets while keeping blocks and custom CSS', () => {
    const mine = { ...defaultDesign(), customCss: '.hc-title { letter-spacing: 0; }', blocks: [newBlock('faq', [])] };
    const next = applyPreset(mine, 'midnight');
    expect(next.preset).toBe('midnight');
    expect(next.mode).toBe('dark');
    expect(next.blocks).toEqual(mine.blocks);
    expect(next.customCss).toBe(mine.customCss);
    expect(applyPreset(mine, 'docs', false).blocks[0].type).toBe('search');
  });

  it('adds blocks with unique ids and reorders them', () => {
    expect(newBlock('banner', []).id).toBe('banner');
    expect(newBlock('banner', ['banner']).id).toBe('banner-1');
    expect(newBlock('banner', ['banner', 'banner-1']).id).toBe('banner-2');
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });

  it('writes scoped CSS variables for light, dark and automatic modes', () => {
    const light = designCss(defaultDesign(), '.hc-site');
    expect(light).toContain('.hc-site { --hc-font:');
    expect(light).toContain('--hc-accent: #2563eb');
    expect(light).not.toContain('prefers-color-scheme');
    const auto = designCss({ ...defaultDesign(), mode: 'auto' }, '.hc-site');
    expect(auto).toContain('@media (prefers-color-scheme: dark)');
    expect(designClasses(defaultDesign())).toEqual(expect.arrayContaining(['hc-header-bar', 'hc-sections-cards', 'hc-cols-3', 'hc-article-sidebar-left']));
  });

  it('cleans custom CSS so it cannot escape the page or load outside code', () => {
    expect(cleanCustomCss('.a { color: red; } </style><script>alert(1)</script>')).toBe('.a { color: red; } alert(1)');
    expect(cleanCustomCss('@import url(https://evil.test/x.css); .a > .b { color: blue }')).toBe('.a > .b { color: blue }');
    expect(cleanCustomCss('.a { background: url(javascript:alert(1)) }')).toBe('.a { background: none }');
    expect(cleanCustomCss('.a { background: url(http://plain.test/x.png) }')).toBe('.a { background: none }');
    expect(cleanCustomCss('.a { background: url("https://cdn.test/x.png") }')).toContain('https://cdn.test/x.png');
    expect(cleanCustomCss('} body { display: none')).toBe('');
    expect(designCss({ ...defaultDesign(), customCss: '.hc-title { color: red; }' }, '.hc-site')).toContain('.hc-site { .hc-title { color: red; } }');
  });
});
