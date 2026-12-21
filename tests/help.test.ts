import { describe, expect, it } from 'vitest';
import { ACCESS_SCOPES, PUBLIC_SCOPES, ROLE_SCOPES, grantProblem } from '@/core/bots/model';
import { HELP_READ_TOOL, HELP_SEARCH_TOOL, scopeOfTool, toolNames } from '@/core/bots/tools';
import { errorId, helpErrorCodes, helpText, helpToc, pageReference, parseHelp, safeHref, stripInline } from '@/core/help/content';
import { centerTextsSchema, extraLanguages, helpCenterInputSchema, helpDomainInputSchema, helpLanguagesOf, helpPageInputSchema, helpSectionInputSchema, publishedSchema } from '@/core/help/model';
import { HELP_SITE_KEYS, HELP_SITE_TEXT } from '@/core/help/site-text';
import { LANGUAGES } from '@/core/languages/model';
import { siteTranslator } from '@/features/help/site-text';
import { createTranslator, hasKey } from '@/shared/i18n/translate';
import type { MessageKey } from '@/shared/i18n/translate';
import { cleanDraft, cleanPlan, cleanTags, draftInstruction, planInstruction } from '@/core/help/plan';
import { fold, highlight, scoreOf, searchTerms, snippetOf } from '@/core/help/search';

const PAGE = `Mesaj gönderemiyorsanız aşağıdaki adımları izleyin.

## Hızlı kontrol

:::tip Önce bunu deneyin
API anahtarınızın **aktif** olduğundan emin olun.
:::

:::steps
### Anahtarı kontrol edin
Panelde \`Geliştirici\` sekmesini açın.

### Bakiyeyi kontrol edin
Bakiye yetersizse [faturalama](billing#bakiye) sayfasına bakın.
:::

## Hata kodları

:::error AUTH_001 Geçersiz API anahtarı
Anahtarı yeniden oluşturun.
:::

:::error BILL_001 Yetersiz bakiye
Bakiye yükleyin.
:::

:::faq Mesajım neden iletilmedi?
Alıcı 24 saat penceresinin dışında olabilir.
:::

:::tabs
@tab cURL
\`\`\`bash
curl -X POST https://api.example.com/v1/messages
:::
\`\`\`

@tab Node.js
\`\`\`js
await fetch(url);
\`\`\`
:::

:::cards
- [Faturalama](billing) — Bakiye ve ücretler
- **Webhook** Olay bildirimleri
:::

| Kod | Anlamı |
| --- | --- |
| 401 | Yetkisiz |

:::mystery
İçerik yine görünür.
:::
`;

describe('help center content', () => {
  const blocks = parseHelp(PAGE);

  it('parses every component a page can hold', () => {
    expect(blocks.map((block) => block.kind)).toEqual(['paragraph', 'heading', 'callout', 'steps', 'heading', 'error', 'error', 'faq', 'tabs', 'cards', 'table', 'paragraph']);
    expect(blocks[1]).toEqual({ kind: 'heading', level: 2, text: 'Hızlı kontrol', id: 'hizli-kontrol' });
    expect(blocks[2]).toMatchObject({ kind: 'callout', tone: 'tip', title: 'Önce bunu deneyin', blocks: [{ kind: 'paragraph' }] });
    const steps = blocks[3];
    expect(steps.kind === 'steps' && steps.steps.map((step) => step.title)).toEqual(['Anahtarı kontrol edin', 'Bakiyeyi kontrol edin']);
    expect(blocks[5]).toMatchObject({ kind: 'error', code: 'AUTH_001', title: 'Geçersiz API anahtarı' });
    expect(blocks[7]).toMatchObject({ kind: 'faq', question: 'Mesajım neden iletilmedi?' });
    const tabs = blocks[8];
    expect(tabs.kind === 'tabs' && tabs.tabs.map((tab) => tab.title)).toEqual(['cURL', 'Node.js']);
    expect(tabs.kind === 'tabs' && tabs.tabs[0].blocks[0]).toEqual({ kind: 'code', lang: 'bash', code: 'curl -X POST https://api.example.com/v1/messages\n:::' });
    const cards = blocks[9];
    expect(cards.kind === 'cards' && cards.cards).toEqual([
      { title: 'Faturalama', href: 'billing', text: 'Bakiye ve ücretler' },
      { title: 'Webhook', href: null, text: 'Olay bildirimleri' },
    ]);
    expect(blocks[10]).toEqual({ kind: 'table', head: ['Kod', 'Anlamı'], rows: [['401', 'Yetkisiz']] });
    expect(blocks[11]).toEqual({ kind: 'paragraph', text: 'İçerik yine görünür.' });
  });

  it('builds the outline, search text and error codes', () => {
    expect(helpToc(blocks)).toEqual([
      { id: 'hizli-kontrol', text: 'Hızlı kontrol', level: 2 },
      { id: 'hata-kodlari', text: 'Hata kodları', level: 2 },
      { id: 'AUTH_001', text: 'AUTH_001 · Geçersiz API anahtarı', level: 2 },
      { id: 'BILL_001', text: 'BILL_001 · Yetersiz bakiye', level: 2 },
    ]);
    expect(helpErrorCodes(blocks)).toEqual(['AUTH_001', 'BILL_001']);
    const text = helpText(blocks);
    expect(text).toContain('API anahtarınızın aktif olduğundan emin olun.');
    expect(text).toContain('Alıcı 24 saat penceresinin dışında olabilir.');
    expect(text).not.toContain('**');
  });

  it('keeps heading anchors unique and links safe', () => {
    expect(parseHelp('## Kurulum\n\n## Kurulum').map((block) => (block.kind === 'heading' ? block.id : ''))).toEqual(['kurulum', 'kurulum-2']);
    expect(errorId('#131 047')).toBe('-131-047');
    expect(stripInline('**Kalın** ve [bağlantı](https://x.test) `kod`')).toBe('Kalın ve bağlantı kod');
    expect(safeHref('https://example.com/a')).toBe('external');
    expect(safeHref('mailto:destek@example.com')).toBe('external');
    expect(safeHref('#hata-kodlari')).toBe('anchor');
    expect(safeHref('billing#bakiye')).toBe('page');
    expect(pageReference('billing#bakiye')).toEqual({ slug: 'billing', anchor: 'bakiye' });
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('//evil.test')).toBeNull();
    expect(parseHelp('![logo](http://insecure.test/a.png)')[0]?.kind).toBe('paragraph');
    expect(parseHelp('![logo](https://cdn.test/a.png)')[0]).toEqual({ kind: 'image', alt: 'logo', src: 'https://cdn.test/a.png' });
  });

  it('stops nesting at a safe depth', () => {
    const deep = ':::note\n:::note\n:::note\n:::note\niç\n:::\n:::\n:::\n:::';
    expect(() => parseHelp(deep)).not.toThrow();
    expect(helpText(parseHelp(deep))).toContain('iç');
  });
});

describe('help center search', () => {
  const pages = [
    { title: 'Mesajlar iletilmiyor', summary: 'Teslim edilmeyen mesajlar için kontrol listesi', tags: ['teslimat'], codes: [], text: 'Alıcı numarayı kontrol edin.' },
    { title: 'Hata kodları', summary: null, tags: ['hata'], codes: ['AUTH_001'], text: 'AUTH_001 geçersiz anahtar anlamına gelir. İletim sorunlarında mesajlar sayfasına bakın.' },
  ];

  it('folds Turkish letters and keeps codes whole', () => {
    expect(fold('İLETİM Şifre Çağrı')).toBe('iletim sifre cagri');
    expect(fold('İ').length).toBe(1);
    expect(searchTerms('Mesajım İLETİLMİYOR, AUTH_001!')).toEqual(['mesajim', 'iletilmiyor', 'auth_001']);
    expect(searchTerms('a')).toEqual([]);
  });

  it('ranks exact codes and titles above passing mentions', () => {
    expect(scoreOf(pages[1], searchTerms('auth_001'))).toBeGreaterThan(scoreOf(pages[0], searchTerms('auth_001')));
    expect(scoreOf(pages[0], searchTerms('mesajlar iletilmiyor'))).toBeGreaterThan(scoreOf(pages[1], searchTerms('mesajlar iletilmiyor')));
    expect(scoreOf(pages[0], searchTerms('fatura'))).toBe(0);
  });

  it('cuts a snippet around the match and marks the terms', () => {
    const text = `${'Giriş metni. '.repeat(30)}Burada AUTH_001 hatası anlatılıyor.${' Son.'.repeat(30)}`;
    const snippet = snippetOf(text, ['auth_001']);
    expect(snippet).toContain('AUTH_001');
    expect(snippet.length).toBeLessThanOrEqual(204);
    expect(highlight('Mesajlar İletilmiyor', ['iletilmiyor'])).toEqual([
      { text: 'Mesajlar ', hit: false },
      { text: 'İletilmiyor', hit: true },
    ]);
  });
});

describe('help center input', () => {
  it('normalizes the center settings', () => {
    const parsed = helpCenterInputSchema.parse({ title: 'Destek', slug: 'Destek-Merkezi', purpose: '  API müşterileri  ', accent: '#AABBCC', links: [{ label: 'Durum', url: 'https://status.example.com' }], contact: { label: 'Bize yazın', url: 'mailto:destek@example.com' } });
    expect(parsed).toMatchObject({ slug: 'destek-merkezi', purpose: 'API müşterileri', accent: '#aabbcc', language: 'tr', enabled: false, description: null });
    expect(helpCenterInputSchema.parse({ title: 'Destek', slug: 'destek', purpose: '   ' }).purpose).toBeNull();
    expect(helpCenterInputSchema.safeParse({ title: 'Destek', slug: 'destek', purpose: 'x'.repeat(601) }).error?.issues[0]?.message).toBe('help.error.purpose');
    expect(helpCenterInputSchema.safeParse({ title: 'Destek', slug: 'destek', links: [{ label: 'x', url: 'javascript:alert(1)' }] }).error?.issues[0]?.message).toBe('help.error.link');
    expect(helpDomainInputSchema.parse({ host: 'HTTPS://Help.Example.com/', language: 'de' })).toEqual({ host: 'help.example.com', language: 'de', primary: false });
    expect(helpDomainInputSchema.safeParse({ host: 'not a domain' }).error?.issues[0]?.message).toBe('help.error.domain');
    expect(helpCenterInputSchema.safeParse({ title: 'D', slug: 'destek' }).error?.issues[0]?.message).toBe('help.error.title');
  });

  it('checks sections and pages', () => {
    expect(helpSectionInputSchema.parse({ title: 'Başlarken', slug: 'baslarken', icon: 'rocket' })).toEqual({ title: 'Başlarken', slug: 'baslarken', description: null, icon: 'rocket', texts: {} });
    expect(helpPageInputSchema.safeParse({ title: 'Arama', slug: 'search' }).error?.issues[0]?.message).toBe('help.error.reserved');
    for (const slug of ['en', 'de', 'ar']) expect(helpPageInputSchema.safeParse({ title: 'Dil', slug }).error?.issues[0]?.message).toBe('help.error.reserved');
    expect(helpPageInputSchema.parse({ title: 'Webhook', slug: 'webhook', tags: ['Webhook', 'webhook ', 'HMAC'] }).tags).toEqual(['webhook', 'hmac']);
    expect(helpPageInputSchema.safeParse({ title: 'Uzun', slug: 'uzun', body: 'x'.repeat(60_001) }).error?.issues[0]?.message).toBe('help.error.body');
    expect(publishedSchema.parse({ title: 'A', summary: 5, kind: 'other', body: 'b', tags: 'x' })).toEqual({ title: 'A', summary: null, kind: 'guide', body: 'b', tags: [] });
  });
});

describe('help center languages', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

  it('has every public site text in every language it offers', () => {
    const english = createTranslator('en');
    for (const key of HELP_SITE_KEYS) expect(hasKey(key), key).toBe(true);
    for (const code of LANGUAGES.filter((item) => item !== 'en' && item !== 'tr')) {
      const table: Partial<Record<string, string>> = HELP_SITE_TEXT[code as keyof typeof HELP_SITE_TEXT];
      for (const key of HELP_SITE_KEYS) {
        expect(table[key]?.trim(), `${code} ${key}`).toBeTruthy();
        expect(placeholders(table[key] ?? ''), `${code} ${key}`).toEqual(placeholders(english(key as MessageKey)));
      }
    }
  });

  it('fills the texts of the reader language and falls back to English', () => {
    const german = siteTranslator('de');
    expect(german('help.site.fallback', { language: 'Deutsch', original: 'Türkçe' })).toContain('Deutsch');
    expect(german('help.site.fallback', { language: 'Deutsch', original: 'Türkçe' })).toContain('Türkçe');
    expect(siteTranslator('ar')('help.site.search')).not.toBe(createTranslator('en')('help.site.search'));
    expect(siteTranslator('fr')('common.save')).toBe(createTranslator('en')('common.save'));
    expect(siteTranslator('tr')('help.site.search')).toBe(createTranslator('tr')('help.site.search'));
  });

  it('keeps the default language first and drops unknown ones', () => {
    expect(extraLanguages('tr', ['de', 'tr', 'xx', 'en', 'de'])).toEqual(['en', 'de']);
    expect(helpLanguagesOf({ language: 'de', languages: ['tr', 'en'] })).toEqual(['de', 'tr', 'en']);
    expect(centerTextsSchema.parse({ en: { title: 'Support', links: ['Product', 5] }, xx: { title: 'No' }, de: 'broken' })).toEqual({ en: { title: 'Support', description: '', links: [], contact: '', source: '' } });
    expect(helpCenterInputSchema.parse({ title: 'Destek', slug: 'destek', languages: ['en'], texts: { en: { title: 'Support' } } })).toMatchObject({ languages: ['en'], texts: { en: { title: 'Support', description: '', links: [], contact: '', source: '' } } });
    expect(helpCenterInputSchema.safeParse({ title: 'Destek', slug: 'destek', languages: ['xx'] }).success).toBe(false);
  });
});

describe('help center writing with Claude', () => {
  it('cleans a plan: unique slugs, no reserved names, limits kept', () => {
    const page = (title: string, slug = '') => ({ title, slug, kind: 'faq' as const, summary: '  Kısa   özet ', tags: ['A', 'a', ' b '], body: '  :::faq Soru?\nCevap\n:::  ' });
    const sections = cleanPlan(
      {
        summary: 'plan',
        sections: [
          { title: 'Başlarken', slug: '', description: 'İlk adımlar', icon: 'rocket', pages: [page('Kurulum'), page('Kurulum'), page('Arama', 'search'), page('x')] },
          { title: 'Başlarken', slug: 'baslarken', description: '', icon: null, pages: [page('Fiyatlar', 'fiyatlar')] },
          { title: 'Boş', slug: 'bos', description: '', icon: null, pages: [] },
        ],
      },
      { sections: new Set(), pages: new Set(['fiyatlar']) },
    );
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ slug: 'baslarken', icon: 'rocket' });
    expect(sections[0].pages.map((item) => item.slug)).toEqual(['kurulum', 'kurulum-2', 'fiyatlar-2']);
    expect(sections[0].pages[0]).toMatchObject({ summary: 'Kısa özet', tags: ['a', 'b'], body: ':::faq Soru?\nCevap\n:::' });
    const many = cleanPlan({ summary: '', sections: [{ title: 'Çok', slug: 'cok', description: '', icon: null, pages: Array.from({ length: 40 }, (_, index) => page(`Sayfa ${index}`)) }] }, { sections: new Set(), pages: new Set() });
    expect(many[0].pages).toHaveLength(24);
  });

  it('cleans a single page draft', () => {
    expect(cleanDraft({ title: ' ', summary: 's'.repeat(400), tags: Array.from({ length: 20 }, (_, index) => `t${index}`), body: ' gövde ', notes: '' }, 'Eski başlık')).toEqual({ title: 'Eski başlık', summary: 's'.repeat(300), tags: Array.from({ length: 12 }, (_, index) => `t${index}`), body: 'gövde', notes: '' });
    expect(cleanTags(['x'.repeat(40)], 3)).toEqual(['x'.repeat(32)]);
  });

  it('tells Claude the language, the syntax and to keep internal details out', () => {
    for (const text of [planInstruction('tr', 'new'), planInstruction('en', 'extend'), draftInstruction('tr', 'write'), draftInstruction('en', 'improve')]) {
      expect(text).toContain(':::steps');
      expect(text).toContain(':::error CODE');
      expect(text).toContain('Never include internal details');
      expect(text).toContain('Never invent product facts');
    }
    expect(planInstruction('tr', 'new')).toContain('in Turkish');
    expect(planInstruction('en', 'extend')).toContain('Propose only new sections and pages');
  });
});

describe('help center access for bots', () => {
  it('is a public scope that every preset includes', () => {
    expect(ACCESS_SCOPES).toContain('help');
    expect(PUBLIC_SCOPES).toContain('help');
    for (const role of ['public', 'observer', 'engineer', 'full'] as const) expect(ROLE_SCOPES[role]).toContain('help');
    expect(grantProblem('external', [{ scopes: ['status', 'help'] }])).toBeNull();
  });

  it('offers the search and read tools to customer-facing bots', () => {
    const access = { projectId: 'p', slug: 'store', name: 'Store', scopes: new Set(['help'] as const), resources: null, propose: false };
    expect([...toolNames(access, 'external')].sort()).toEqual([HELP_READ_TOOL, HELP_SEARCH_TOOL]);
    expect([...toolNames({ ...access, scopes: new Set(['status'] as const) }, 'external')]).toEqual(['get_public_status']);
    expect(scopeOfTool(HELP_SEARCH_TOOL)).toBe('help');
    expect(scopeOfTool(HELP_READ_TOOL)).toBe('help');
  });
});
