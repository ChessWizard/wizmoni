import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';
import type { ChatChunk, ChatTools } from '@/services/claude/engines';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  structured: [] as { context: string; instruction: string }[],
  answer: null as unknown,
  active: 0,
  peak: 0,
  chats: [] as { tools: string[] }[],
  steps: [] as { name: string; input: Record<string, unknown> }[],
  results: [] as unknown[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })),
  };
});

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.structured.push({ context: input.context, instruction: input.instruction });
    fake.active += 1;
    fake.peak = Math.max(fake.peak, fake.active);
    await new Promise((resolve) => setTimeout(resolve, 30));
    fake.active -= 1;
    const result = typeof fake.answer === 'function' ? (fake.answer as (call: { context: string; instruction: string }) => unknown)(input) : fake.answer;
    return { result, text: '', model: 'claude-test' };
  }),
  apiChat: async function* (input: { tools?: ChatTools }): AsyncGenerator<ChatChunk> {
    fake.chats.push({ tools: (input.tools?.definitions ?? []).map((tool) => tool.name) });
    for (const step of fake.steps) if (input.tools) fake.results.push(JSON.parse((await input.tools.run(step.name, step.input)).content));
    yield { kind: 'delta', text: 'ok' };
    yield { kind: 'done', text: 'ok', meta: { model: 'claude-test', inputTokens: 1, outputTokens: 1 } };
  },
}));

const GUIDE = `Mesajlar iletilmiyorsa sırayla kontrol edin.

:::steps
### Anahtarı kontrol edin
API anahtarının aktif olduğundan emin olun.
:::

## Hata kodları

:::error AUTH_001 Geçersiz anahtar
Yeni bir anahtar oluşturup isteği tekrarlayın.
:::`;

describe.skipIf(!url)('help center on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const saved = { url: process.env.WIZMONI_URL };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.com';
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (saved.url === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (projects.length) {
      await prisma.analysis.deleteMany({ where: { projectId: { in: projects } } });
      await prisma.auditEvent.deleteMany({ where: { projectId: { in: projects } } });
      await prisma.project.deleteMany({ where: { id: { in: projects } } });
    }
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  async function signIn(role: Role) {
    const user = await prisma.user.create({ data: { email: `help-${role.toLowerCase()}-${suffix}-${users.length}@example.test`, name: `${role} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(user.id);
    fake.user = { id: user.id, email: user.email, name: user.name, role, locale: 'tr' };
    return user;
  }

  async function newProject(name: string) {
    const project = await prisma.project.create({ data: { slug: `help-${name}-${suffix}`, name: `${name} ${suffix}` } });
    projects.push(project.id);
    return project;
  }

  async function newCenter(projectId: string, input: Record<string, unknown>): Promise<string> {
    const actions = await import('@/features/help/actions');
    const created = await actions.createHelpCenterAction(projectId, input);
    if (!('id' in created)) throw new Error(JSON.stringify(created));
    return created.id;
  }

  async function idOf<T extends object>(promise: Promise<T>): Promise<string> {
    const result = await promise;
    if (!('id' in result)) throw new Error(JSON.stringify(result));
    return (result as { id: string }).id;
  }

  it('keeps drafts private until they are published and serves the published copy', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    const { publicHelp, publicHelpPage, searchHelp } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('store');
    const slug = `destek-${suffix}`;

    expect(await actions.createHelpCenterAction(project.id, { title: 'D', slug })).toEqual({ error: 'help.error.title' });
    const created = await actions.createHelpCenterAction(project.id, { title: 'Destek merkezi', slug, language: 'tr' });
    expect(created).toMatchObject({ ok: true, slug });
    const center = (created as { id: string }).id;
    expect(await actions.addHelpDomainAction(center, { host: 'wizmoni.example.com' })).toEqual({ error: 'help.error.domainConsole' });

    const startId = await idOf(actions.saveHelpSectionAction(center, null, { title: 'Başlarken', slug: 'baslarken', icon: 'rocket' }));
    const problemsId = await idOf(actions.saveHelpSectionAction(center, null, { title: 'Sorunlar', slug: 'sorunlar', icon: 'wrench' }));
    expect(await actions.saveHelpSectionAction(center, null, { title: 'Boş bölüm', slug: 'bos' })).toMatchObject({ ok: true });
    expect(await actions.saveHelpSectionAction(center, null, { title: 'Kopya', slug: 'baslarken' })).toEqual({ error: 'help.error.sectionSlugTaken' });

    const first = await idOf(actions.saveHelpPageAction(center, null, { title: 'İlk mesajınızı gönderin', slug: 'ilk-mesaj', sectionId: startId, kind: 'guide', summary: 'Beş dakikada ilk mesaj', body: 'Panelden bir anahtar oluşturun ve isteği gönderin.' }));
    const second = await idOf(actions.saveHelpPageAction(center, null, { title: 'Mesajlar iletilmiyor', slug: 'mesajlar-iletilmiyor', sectionId: problemsId, kind: 'troubleshooting', tags: ['teslimat'], body: GUIDE }));
    const draft = await idOf(actions.saveHelpPageAction(center, null, { title: 'Taslak sayfa', slug: 'taslak', sectionId: problemsId }));
    expect(await actions.saveHelpPageAction(center, null, { title: 'Kopya', slug: 'ilk-mesaj' })).toEqual({ error: 'help.error.pageSlugTaken' });
    expect(await actions.publishHelpPageAction(center, draft, true)).toEqual({ error: 'help.error.emptyBody' });

    expect(await publicHelp(slug)).toBeNull();
    expect(await actions.publishAllHelpAction(center)).toEqual({ ok: true, count: 2 });
    expect(await publicHelp(slug)).toBeNull();
    expect(await actions.saveHelpCenterAction(center, { title: 'Destek merkezi', slug, language: 'tr', enabled: true })).toEqual({ ok: true, slug });

    const help = await publicHelp(slug);
    expect(help?.sections.map((section) => section.slug)).toEqual(['baslarken', 'sorunlar']);
    expect(help?.sections[1].pages.map((page) => page.slug)).toEqual(['mesajlar-iletilmiyor']);
    expect(help?.url).toBe(`https://wizmoni.example.com/help/${slug}`);

    const page = await publicHelpPage(slug, 'mesajlar-iletilmiyor');
    expect(page).toMatchObject({ page: { title: 'Mesajlar iletilmiyor', kind: 'troubleshooting', tags: ['teslimat'], section: 'sorunlar', path: 'mesajlar-iletilmiyor' }, section: { slug: 'sorunlar' }, previous: { slug: 'ilk-mesaj' }, next: null });
    expect(await publicHelpPage(slug, 'taslak')).toBeNull();

    expect(await actions.saveHelpPageAction(center, second, { title: 'Mesajlar iletilmiyor', slug: 'mesajlar-iletilmiyor', sectionId: problemsId, kind: 'troubleshooting', body: `${GUIDE}\n\nYeni paragraf.` })).toMatchObject({ ok: true });
    const view = await helpCenterOf(center);
    expect(view?.pages.find((row) => row.id === second)).toMatchObject({ live: true, changed: true });
    expect(view?.pages.find((row) => row.id === first)).toMatchObject({ live: true, changed: false });
    expect(view?.pages.find((row) => row.id === draft)).toMatchObject({ live: false, empty: true });
    expect((await publicHelpPage(slug, 'mesajlar-iletilmiyor'))?.body).not.toContain('Yeni paragraf.');
    expect(await actions.publishAllHelpAction(center)).toEqual({ ok: true, count: 1 });
    expect((await publicHelpPage(slug, 'mesajlar-iletilmiyor'))?.body).toContain('Yeni paragraf.');

    const found = await searchHelp(slug, 'auth_001');
    expect(found?.hits.map((hit) => hit.page.slug)).toEqual(['mesajlar-iletilmiyor']);
    expect(found?.hits[0]).toMatchObject({ section: 'Sorunlar' });
    expect(found?.hits[0].snippet).toContain('AUTH_001');
    expect(found?.help.slug).toBe(slug);
    expect((await searchHelp(slug, 'iletilmiyor mesaj'))?.hits[0]?.page.slug).toBe('mesajlar-iletilmiyor');

    expect(await actions.publishHelpPageAction(center, first, false)).toEqual({ ok: true });
    expect(await publicHelpPage(slug, 'ilk-mesaj')).toBeNull();
    expect((await publicHelp(slug))?.sections.map((section) => section.slug)).toEqual(['sorunlar']);

    expect(await actions.moveHelpSectionAction(center, problemsId, -1)).toEqual({ ok: true });
    expect((await helpCenterOf(center))?.sections.map((section) => section.slug)).toEqual(['sorunlar', 'baslarken', 'bos']);
    expect(await actions.deleteHelpSectionAction(center, problemsId)).toEqual({ ok: true });
    const loose = await prisma.helpPage.findMany({ where: { id: { in: [second, draft] } }, select: { sectionId: true } });
    expect(loose.every((row) => row.sectionId === null)).toBe(true);
    expect((await publicHelp(slug))?.loose.map((item) => item.slug)).toEqual(['mesajlar-iletilmiyor']);

    expect(await actions.deleteHelpCenterAction(center)).toEqual({ ok: true });
    expect(await prisma.helpPage.count({ where: { id: { in: [first, second, draft] } } })).toBe(0);
    expect(await publicHelp(slug)).toBeNull();
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(new Set(events.map((event) => event.kind))).toEqual(new Set(['help.created', 'help.saved', 'help.section.created', 'help.page.created', 'help.page.updated', 'help.published', 'help.page.unpublished', 'help.section.deleted', 'help.deleted']));
  });

  it('runs several help centers in one project and lets bots search all of them', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCentersOf } = await import('@/services/help/centers');
    const { helpReadFor, helpSearchFor, enabledHelpProjects, publicHelp } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('many');
    const customers = await newCenter(project.id, { title: 'Müşteri yardımı', slug: `musteri-${suffix}`, purpose: 'Mağaza müşterileri', language: 'tr', enabled: true });
    const developers = await newCenter(project.id, { title: 'Geliştirici belgeleri', slug: `gelistirici-${suffix}`, purpose: 'API kullanan ekipler', language: 'tr', enabled: true });
    expect((await helpCentersOf(project.id)).map((center) => [center.slug, center.position, center.purpose])).toEqual([
      [`musteri-${suffix}`, 0, 'Mağaza müşterileri'],
      [`gelistirici-${suffix}`, 1, 'API kullanan ekipler'],
    ]);
    expect(await actions.createHelpCenterAction(project.id, { title: 'Kopya', slug: `musteri-${suffix}` })).toEqual({ error: 'help.error.slugTaken' });

    const customerPage = await idOf(actions.saveHelpPageAction(customers, null, { title: 'Giriş yapamıyorum', slug: 'giris', kind: 'troubleshooting', body: 'AUTH_001 görürseniz şifrenizi yenileyin.' }));
    const developerPage = await idOf(actions.saveHelpPageAction(developers, null, { title: 'Kimlik doğrulama hataları', slug: 'giris', kind: 'errors', body: GUIDE }));
    await actions.saveHelpPageAction(developers, null, { title: 'Webhook imzası', slug: 'webhook', kind: 'guide', body: 'Webhook isteklerini HMAC ile doğrulayın.' });
    expect(await actions.publishAllHelpAction(customers)).toEqual({ ok: true, count: 1 });
    expect(await actions.publishAllHelpAction(developers)).toEqual({ ok: true, count: 2 });
    expect(customerPage).not.toBe(developerPage);

    const search = (await helpSearchFor(project.id, 'AUTH_001')) as { helpCenter: string; helpCenters: { center: string; purpose: string | null }[]; results: { center: string; page: string; url: string }[] };
    expect(search.helpCenter).toBe('Müşteri yardımı');
    expect(search.helpCenters.map((center) => [center.center, center.purpose])).toEqual([
      [`musteri-${suffix}`, 'Mağaza müşterileri'],
      [`gelistirici-${suffix}`, 'API kullanan ekipler'],
    ]);
    expect(search.results.map((result) => result.center).sort()).toEqual([`gelistirici-${suffix}`, `musteri-${suffix}`]);
    expect(search.results.find((result) => result.center === `gelistirici-${suffix}`)?.url).toBe(`https://wizmoni.example.com/help/gelistirici-${suffix}/giris`);
    expect(await helpSearchFor(project.id, 'hmac')).toMatchObject({ results: [{ center: `gelistirici-${suffix}`, page: 'webhook' }] });
    expect(await helpReadFor(project.id, 'giris')).toMatchObject({ center: `musteri-${suffix}`, title: 'Giriş yapamıyorum' });
    expect(await helpReadFor(project.id, `gelistirici-${suffix}/giris`)).toMatchObject({ center: `gelistirici-${suffix}`, helpCenter: 'Geliştirici belgeleri', title: 'Kimlik doğrulama hataları', content: expect.stringContaining('AUTH_001') });
    expect(await helpReadFor(project.id, `musteri-${suffix}/webhook`)).toMatchObject({ error: expect.stringContaining('No published page') });

    expect(await actions.moveHelpCenterAction(developers, -1)).toEqual({ ok: true });
    expect((await helpCentersOf(project.id)).map((center) => center.slug)).toEqual([`gelistirici-${suffix}`, `musteri-${suffix}`]);
    expect(await helpReadFor(project.id, 'giris')).toMatchObject({ center: `gelistirici-${suffix}` });

    const copy = await actions.duplicateHelpCenterAction(developers, { title: 'Geliştirici belgeleri v2', slug: `gelistirici-v2-${suffix}` });
    if (!('id' in copy)) throw new Error(JSON.stringify(copy));
    const copied = await prisma.helpCenter.findUniqueOrThrow({ where: { id: copy.id }, include: { pages: true, domains: true } });
    expect(copied).toMatchObject({ enabled: false, title: 'Geliştirici belgeleri v2', purpose: 'API kullanan ekipler', position: 2 });
    expect(copied.pages.map((page) => [page.slug, page.publishedAt])).toEqual(expect.arrayContaining([['giris', null], ['webhook', null]]));
    expect(copied.domains).toEqual([]);
    expect(await publicHelp(`gelistirici-v2-${suffix}`)).toBeNull();

    expect(await actions.deleteHelpCenterAction(developers)).toEqual({ ok: true });
    expect((await enabledHelpProjects([project.id])).has(project.id)).toBe(true);
    expect(await helpSearchFor(project.id, 'AUTH_001')).toMatchObject({ helpCenter: 'Müşteri yardımı', results: [{ center: `musteri-${suffix}`, page: 'giris' }] });
    expect(await helpSearchFor(project.id, 'AUTH_001')).not.toHaveProperty('helpCenters');
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(events.map((event) => event.kind)).toEqual(expect.arrayContaining(['help.created', 'help.duplicated', 'help.deleted']));
  });

  it('offers a help center in several languages and tracks which translations fell behind', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    const { publicHelp, publicHelpPage, routeOfHelp, searchHelp, helpReadFor, helpSearchFor, helpUrl } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('langs');
    const slug = `cok-dil-${suffix}`;
    const blank = { title: '', description: '', links: [], contact: '' };
    const base = { title: 'Destek', slug, language: 'tr', enabled: true, links: [{ label: 'Ürün', url: 'https://example.com' }], contact: { label: 'Bize yazın', url: 'mailto:help@example.com' } };
    const center = await newCenter(project.id, base);
    expect(await actions.saveHelpCenterAction(center, { ...base, languages: ['de', 'en', 'tr'], texts: { en: { title: 'Support', description: 'Answers in English', links: ['Product'], contact: 'Write to us' }, de: blank, fr: { ...blank, title: 'Aide' } } })).toEqual({ ok: true, slug });
    const view = await helpCenterOf(center);
    expect(view?.languages).toEqual(['en', 'de']);
    expect(Object.keys(view?.texts ?? {})).toEqual(['en']);
    expect(view?.textStatuses).toEqual({ en: 'published', de: 'missing' });

    const section = await idOf(actions.saveHelpSectionAction(center, null, { title: 'Başlarken', slug: 'baslarken', texts: { en: { title: 'Getting started', description: '' }, de: { title: '', description: '' } } }));
    const first = await idOf(actions.saveHelpPageAction(center, null, { title: 'İlk mesaj', slug: 'ilk-mesaj', sectionId: section, kind: 'guide', body: 'Panelden bir anahtar oluşturun.' }));
    const second = await idOf(actions.saveHelpPageAction(center, null, { title: 'Hata kodları', slug: 'hata-kodlari', sectionId: section, kind: 'troubleshooting', body: GUIDE }));
    expect(await actions.publishAllHelpAction(center)).toEqual({ ok: true, count: 2 });
    expect((await helpCenterOf(center))?.sections[0].statuses).toEqual({ en: 'published', de: 'missing' });

    for (const code of ['fr', 'tr', 'xx']) expect(await actions.saveHelpTranslationAction(center, first, code, { title: 'Premier message', body: 'x' })).toEqual({ error: 'help.error.language' });
    expect(await actions.saveHelpTranslationAction(center, first, 'en', { title: 'Y', body: 'x' })).toEqual({ error: 'help.error.pageTitle' });
    expect(await actions.saveHelpTranslationAction(center, first, 'en', { title: 'Your first message', summary: 'In five minutes', tags: ['start'], body: 'Create a key in the panel and send the request.' })).toEqual({ ok: true });
    expect(await actions.saveHelpTranslationAction(center, first, 'de', { title: 'Ihre erste Nachricht', body: '' })).toEqual({ ok: true });
    expect(await actions.publishHelpTranslationAction(center, first, 'de', true)).toEqual({ error: 'help.error.emptyBody' });
    const statusOf = async (pageId: string, language: string) => (await helpCenterOf(center))?.pages.find((row) => row.id === pageId)?.translations.find((row) => row.language === language)?.status ?? 'missing';
    expect([await statusOf(first, 'en'), await statusOf(first, 'de'), await statusOf(second, 'en')]).toEqual(['draft', 'missing', 'missing']);

    expect(await publicHelp(slug, 'tr')).toMatchObject({ language: 'tr', prefix: null });
    expect(await publicHelp(slug, 'fr')).toBeNull();
    const english = await publicHelp(slug, 'en');
    expect(english).toMatchObject({ title: 'Support', description: 'Answers in English', language: 'en', defaultLanguage: 'tr', languages: ['tr', 'en', 'de'], prefix: 'en', url: `https://wizmoni.example.com/help/${slug}/en`, config: { links: [{ label: 'Product' }], contact: { label: 'Write to us' } } });
    expect(english?.sections[0].title).toBe('Getting started');
    expect((await publicHelp(slug, 'de'))?.sections[0].title).toBe('Başlarken');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'en')).toMatchObject({ page: { title: 'İlk mesaj', language: 'tr', languages: ['tr'] } });

    expect(await actions.publishHelpTranslationAction(center, first, 'en', true)).toEqual({ ok: true });
    expect(await statusOf(first, 'en')).toBe('published');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'en')).toMatchObject({ page: { title: 'Your first message', summary: 'In five minutes', language: 'en', languages: ['tr', 'en'] }, section: { title: 'Getting started' } });
    expect(await publicHelpPage(slug, 'ilk-mesaj')).toMatchObject({ page: { title: 'İlk mesaj', language: 'tr' } });
    expect((await searchHelp(slug, 'request', 20, 'en'))?.hits.map((hit) => hit.page.slug)).toEqual(['ilk-mesaj']);
    expect((await searchHelp(slug, 'request'))?.hits).toEqual([]);
    expect((await searchHelp(slug, 'auth_001', 20, 'en'))?.hits.map((hit) => [hit.page.slug, hit.page.language])).toEqual([['hata-kodlari', 'tr']]);
    const route = await routeOfHelp(slug);
    if (!route) throw new Error('no route');
    expect(helpUrl(route, { kind: 'page', page: 'ilk-mesaj' }, 'en')).toBe(`https://wizmoni.example.com/help/${slug}/en/ilk-mesaj`);
    expect(helpUrl(route, { kind: 'home' }, 'de')).toBe(`https://wizmoni.example.com/help/${slug}/de`);

    expect(await helpSearchFor(project.id, 'request', 'EN')).toMatchObject({ helpCenter: 'Support', language: 'en', results: [{ center: slug, page: 'ilk-mesaj', language: 'en', url: `https://wizmoni.example.com/help/${slug}/en/ilk-mesaj` }] });
    expect(await helpSearchFor(project.id, 'request', 'xx')).toMatchObject({ helpCenter: 'Destek', language: 'tr', results: [] });
    expect(await helpReadFor(project.id, 'hata-kodlari', 'en')).toMatchObject({ language: 'tr', languages: ['tr'], url: `https://wizmoni.example.com/help/${slug}/en/hata-kodlari`, content: expect.stringContaining('AUTH_001') });

    expect(await actions.saveHelpPageAction(center, first, { title: 'İlk mesaj', slug: 'ilk-mesaj', sectionId: section, kind: 'guide', body: 'Panelden bir anahtar oluşturun ve gönderin.' })).toMatchObject({ ok: true });
    expect(await statusOf(first, 'en')).toBe('outdated');
    expect(await actions.markHelpTranslationsSyncedAction(center, [{ pageId: first, language: 'en' }])).toEqual({ ok: true, count: 1 });
    expect(await statusOf(first, 'en')).toBe('published');
    expect(await actions.saveHelpPageAction(center, first, { title: 'İlk mesaj', slug: 'ilk-mesaj', sectionId: section, kind: 'guide', body: 'Panelden bir anahtar oluşturun ve hemen gönderin.' })).toMatchObject({ ok: true });
    expect(await actions.saveHelpTranslationAction(center, first, 'en', { title: 'Your first message', summary: 'In five minutes', tags: ['start'], body: 'Create a key in the panel and send the request at once.' })).toEqual({ ok: true });
    expect(await statusOf(first, 'en')).toBe('outdated');
    expect(await actions.saveHelpTranslationAction(center, first, 'en', { title: 'Your first message', summary: 'In five minutes', tags: ['start'], body: 'Create a key in the panel and send the request at once.', synced: true })).toEqual({ ok: true });
    expect(await statusOf(first, 'en')).toBe('published');
    expect(await actions.publishAllHelpAction(center)).toEqual({ ok: true, count: 2 });

    expect(await actions.saveHelpGlossaryAction(center, { terms: [{ term: 'anahtar', note: 'API key', translations: { de: 'Schlüssel', en: 'key' } }, { term: 'Anahtar', translations: {} }], keep: ['wizmoni', 'AUTH_001', 'wizmoni'] })).toEqual({ ok: true });
    expect((await helpCenterOf(center))?.glossary).toEqual({ terms: [{ term: 'anahtar', note: 'API key', translations: { de: 'Schlüssel', en: 'key' } }], keep: ['wizmoni', 'AUTH_001'] });
    expect(await actions.saveHelpGlossaryAction(center, { terms: [{ term: '' }] })).toEqual({ error: 'help.error.glossaryTerm' });

    fake.answer = { title: 'Fehlercodes', summary: 'Was die Codes bedeuten', tags: ['fehler'], body: ':::error AUTH_001 Ungültiger Schlüssel\nErstellen Sie einen neuen Schlüssel.\n:::', notes: '' };
    expect(await actions.translateHelpPageAction(center, second, 'de')).toMatchObject({ draft: { title: 'Fehlercodes', body: expect.stringContaining('AUTH_001') } });
    const call = fake.structured.at(-1);
    expect(call?.instruction).toContain('from Turkish into German');
    expect(call?.instruction).toContain('Follow the glossary');
    expect(call?.context).toContain('Geçersiz anahtar');
    expect(call?.context).toContain('- anahtar → Schlüssel (API key)');
    expect(call?.context).toContain('Never translate these words; write them exactly as given: wizmoni, AUTH_001.');
    expect(call?.context).not.toContain('→ key');
    expect(await prisma.helpPageTranslation.count({ where: { pageId: second } })).toBe(0);
    expect(await actions.translateHelpPageAction(center, second, 'tr')).toEqual({ error: 'help.error.language' });
    expect(await actions.translateHelpPageAction(center, second, 'fr')).toEqual({ error: 'help.error.language' });
    expect(await prisma.analysis.count({ where: { projectId: project.id, kind: 'help', status: 'SUCCEEDED' } })).toBe(1);

    expect(await actions.saveHelpTranslationAction(center, first, 'en', { title: 'Your first message', summary: 'In five minutes', tags: ['start'], body: 'Create a key in the panel and send the request. Then check the delivery.' })).toEqual({ ok: true });
    expect((await helpCenterOf(center))?.pages.find((row) => row.id === first)?.translations.find((row) => row.language === 'en')).toMatchObject({ live: true, changed: true });
    expect(await actions.saveHelpTranslationAction(center, first, 'de', { title: 'Ihre erste Nachricht', body: 'Erstellen Sie einen Schlüssel.' })).toEqual({ ok: true });
    expect(await actions.publishAllHelpAction(center)).toEqual({ ok: true, count: 2 });
    expect((await publicHelpPage(slug, 'ilk-mesaj', 'en'))?.body).toContain('Then check the delivery.');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'de')).toMatchObject({ page: { title: 'Ihre erste Nachricht', language: 'de', languages: ['tr', 'en', 'de'] } });
    expect(await actions.publishHelpTranslationsAction(center, [{ pageId: first, language: 'de' }])).toEqual({ ok: true, count: 0 });

    expect(await actions.publishHelpTranslationAction(center, first, 'de', false)).toEqual({ ok: true });
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'de')).toMatchObject({ page: { language: 'tr' } });
    expect(await actions.publishHelpTranslationsAction(center, [{ pageId: first, language: 'de' }])).toEqual({ ok: true, count: 1 });
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'de')).toMatchObject({ page: { language: 'de' } });
    expect(await actions.deleteHelpTranslationAction(center, first, 'de')).toEqual({ ok: true });
    expect(await prisma.helpPageTranslation.count({ where: { pageId: first, language: 'de' } })).toBe(0);

    await actions.saveHelpCenterAction(center, { ...base, languages: ['en'], texts: { en: { title: 'Support', description: 'Answers in English', links: ['Product'], contact: 'Write to us' } } });
    expect(await publicHelp(slug, 'de')).toBeNull();
    expect(await actions.saveHelpTranslationAction(center, first, 'de', { title: 'Ihre erste Nachricht', body: 'x' })).toEqual({ error: 'help.error.language' });

    expect(await actions.saveHelpCenterAction(center, { ...base, title: 'Support', description: 'Answers in English', language: 'en', languages: ['tr'], links: [{ label: 'Product', url: 'https://example.com' }], contact: { label: 'Write to us', url: 'mailto:help@example.com' }, texts: { tr: { title: 'Destek', description: '', links: ['Ürün'], contact: 'Bize yazın' } } })).toEqual({ ok: true, slug });
    const swapped = await prisma.helpPage.findUniqueOrThrow({ where: { id: first }, include: { translations: true } });
    expect(swapped).toMatchObject({ title: 'Your first message', publishedAt: expect.any(Date) });
    expect(swapped.translations.map((row) => [row.language, row.title, row.publishedAt !== null])).toEqual([['tr', 'İlk mesaj', true]]);
    const kept = await prisma.helpPage.findUniqueOrThrow({ where: { id: second }, include: { translations: true } });
    expect(kept.title).toBe('Hata kodları');
    expect(kept.translations.map((row) => [row.language, row.title, row.publishedAt !== null])).toEqual([['tr', 'Hata kodları', true]]);
    const sectionRow = await prisma.helpSection.findUniqueOrThrow({ where: { id: section } });
    expect(sectionRow.title).toBe('Getting started');
    expect(sectionRow.texts).toMatchObject({ tr: { title: 'Başlarken' } });
    expect(await publicHelp(slug)).toMatchObject({ title: 'Support', language: 'en', defaultLanguage: 'en', languages: ['en', 'tr'], prefix: null });
    expect(await publicHelp(slug, 'tr')).toMatchObject({ title: 'Destek', prefix: 'tr', config: { links: [{ label: 'Ürün' }] } });
    expect((await publicHelp(slug, 'tr'))?.sections[0].title).toBe('Başlarken');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'tr')).toMatchObject({ page: { title: 'İlk mesaj', language: 'tr' } });
    expect(await publicHelpPage(slug, 'hata-kodlari', 'tr')).toMatchObject({ page: { title: 'Hata kodları', language: 'tr' } });

    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(new Set(events.map((event) => event.kind))).toEqual(
      new Set(['help.created', 'help.saved', 'help.section.created', 'help.page.created', 'help.page.updated', 'help.published', 'help.translation.saved', 'help.translation.published', 'help.translation.unpublished', 'help.translations.published', 'help.translations.synced', 'help.translation.deleted', 'help.glossary.saved', 'help.translated']),
    );
  });

  it('translates many pages into many languages with the glossary, three at a time, as drafts', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    const { translateHelpBatch, translationJobs } = await import('@/services/help/writer');
    const user = await signIn('ADMIN');
    const project = await newProject('batch');
    const center = await newCenter(project.id, { title: 'Yardım', slug: `toplu-${suffix}`, language: 'tr', languages: ['en', 'de', 'fr'], enabled: true, links: [{ label: 'Durum', url: 'https://status.example.com' }] });
    const section = await idOf(actions.saveHelpSectionAction(center, null, { title: 'Başlarken', slug: 'baslarken', description: 'İlk adımlar' }));
    const pages: string[] = [];
    for (const [index, title] of ['Kurulum', 'Anahtarlar', 'Webhooklar', 'Faturalar'].entries()) pages.push(await idOf(actions.saveHelpPageAction(center, null, { title, slug: `sayfa-${index}`, sectionId: section, body: `${title} hakkında. wizmoni anahtarı ile AUTH_001 kodunu çözün. [Bağlantı](sayfa-0)` })));
    await actions.saveHelpPageAction(center, null, { title: 'Boş', slug: 'bos', sectionId: section });
    await actions.saveHelpGlossaryAction(center, { terms: [{ term: 'anahtar', translations: { en: 'key', de: 'Schlüssel' } }], keep: ['wizmoni'] });
    await actions.saveHelpTranslationAction(center, pages[0], 'en', { title: 'Installation', body: 'Install it.' });

    expect(await translationJobs(center, { items: 'all', languages: ['en', 'de', 'tr'], only: 'missing' })).toHaveLength(2 + 3 + 4);
    expect(await translationJobs(center, { items: 'all', languages: ['en'], only: 'outdated' })).toEqual([]);

    fake.structured = [];
    fake.peak = 0;
    fake.answer = (call: { context: string; instruction: string }) => {
      if (call.context.includes('<texts>')) {
        const items = (JSON.parse(call.context.split('<texts>\n')[1].split('\n</texts>')[0]) as { items: { id: string; title: string; labels: string[] }[] }).items;
        return { items: items.map((item) => ({ id: item.id, title: `T: ${item.title}`, description: 'translated', labels: item.labels.map((label) => `T: ${label}`) })) };
      }
      const title = /Title: (.+)/.exec(call.context.split('<page>')[1] ?? '')?.[1] ?? 'x';
      return { title: `T: ${title}`, summary: '', tags: [], body: `Translated ${title}. wizmoni AUTH_001 [Link](sayfa-0)`, notes: '' };
    };
    const progress: string[] = [];
    const results = await translateHelpBatch({ centerId: center, userId: user.id, items: 'all', languages: ['en', 'de'], only: 'both', publish: false }, (result) => progress.push(`${result.language}:${result.ok}`));
    expect(results).toHaveLength(1 + 3 + 1 + 4);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(progress).toHaveLength(9);
    expect(fake.peak).toBeGreaterThan(1);
    expect(fake.peak).toBeLessThanOrEqual(3);
    expect(fake.structured.filter((call) => call.instruction.includes('into German')).every((call) => call.context.includes('- anahtar → Schlüssel'))).toBe(true);
    expect(fake.structured.every((call) => call.context.includes('Never translate these words; write them exactly as given: wizmoni.'))).toBe(true);

    const view = await helpCenterOf(center);
    const states = view?.pages.filter((page) => page.title !== 'Boş').flatMap((page) => page.translations.map((translation) => [page.slug, translation.language, translation.status]));
    expect(states).toHaveLength(8);
    expect(states?.every(([, , status]) => status === 'draft')).toBe(true);
    expect(view?.pages.find((page) => page.id === pages[0])?.translations.find((row) => row.language === 'en')).toMatchObject({ status: 'draft' });
    expect(await prisma.helpPageTranslation.findFirstOrThrow({ where: { pageId: pages[0], language: 'en' } })).toMatchObject({ title: 'Installation' });
    expect(view?.textStatuses).toEqual({ en: 'published', de: 'published', fr: 'missing' });
    expect(view?.texts.de).toMatchObject({ title: 'T: Yardım', links: ['T: Durum'] });
    expect(view?.sections[0].statuses).toEqual({ en: 'published', de: 'published', fr: 'missing' });
    expect(view?.sections[0].texts.en).toMatchObject({ title: 'T: Başlarken', description: 'translated' });
    expect(await prisma.analysis.count({ where: { projectId: project.id, kind: 'help', status: 'SUCCEEDED' } })).toBe(9);

    expect(await actions.saveHelpSectionAction(center, section, { title: 'İlk adımlar', slug: 'baslarken', texts: view?.sections[0].texts })).toMatchObject({ ok: true });
    expect((await helpCenterOf(center))?.sections[0].statuses).toEqual({ en: 'outdated', de: 'outdated', fr: 'missing' });
    expect(await translationJobs(center, { items: [{ kind: 'texts' }], languages: ['en', 'de', 'fr'], only: 'outdated' })).toEqual([
      { item: { kind: 'texts' }, language: 'en' },
      { item: { kind: 'texts' }, language: 'de' },
    ]);

    const published = await translateHelpBatch({ centerId: center, userId: user.id, items: [{ kind: 'page', pageId: pages[1] }], languages: ['fr'], only: 'missing', publish: true });
    expect(published).toMatchObject([{ ok: true, language: 'fr' }]);
    expect(await prisma.helpPageTranslation.findFirstOrThrow({ where: { pageId: pages[1], language: 'fr' } })).toMatchObject({ title: 'T: Anahtarlar', publishedAt: expect.any(Date) });
    expect(await actions.helpTranslationJobsAction(center, { items: 'all', languages: ['fr'], only: 'missing' })).toMatchObject({ jobs: expect.arrayContaining([{ item: { kind: 'texts' }, language: 'fr' }]) });
    fake.answer = null;
  });

  it('routes custom domain addresses from the stored pages, paths and redirects', async () => {
    const actions = await import('@/features/help/actions');
    const { markHelpDomain } = await import('@/services/help/centers');
    const { helpUrl, routeOfHelp, helpSearchFor, publicHelpPage } = await import('@/services/help/public');
    const { resolveHelpPath } = await import('@/core/help/routing');
    await signIn('ADMIN');
    const project = await newProject('routes');
    const slug = `yollar-${suffix}`;
    const host = `docs-${suffix}.example.com`;
    const center = await newCenter(project.id, { title: 'Belgeler', slug, language: 'tr', languages: ['en'], enabled: true });
    const section = await idOf(actions.saveHelpSectionAction(center, null, { title: 'Başlarken', slug: 'baslarken' }));
    const install = await idOf(actions.saveHelpPageAction(center, null, { title: 'Kurulum', slug: 'kurulum', sectionId: section, path: 'Rehber/Kurulum/', body: 'Kurun.' }));
    const faq = await idOf(actions.saveHelpPageAction(center, null, { title: 'SSS', slug: 'sss', body: 'Sorular.' }));
    expect(await actions.saveHelpPageAction(center, null, { title: 'Diğer', slug: 'diger', path: 'en/kurulum' })).toEqual({ error: 'help.error.pathLanguage' });
    expect(await actions.saveHelpPageAction(center, null, { title: 'Diğer', slug: 'diger', path: 'rehber/kurulum' })).toEqual({ error: 'help.error.pathTaken' });
    expect(await actions.saveHelpPageAction(center, null, { title: 'Diğer', slug: 'diger', path: 'search' })).toEqual({ error: 'help.error.pathReserved' });
    expect(await actions.saveHelpPageAction(center, faq, { title: 'SSS', slug: 'sss', path: 'kurulum', body: 'Sorular.' })).toMatchObject({ ok: true });
    expect(await actions.saveHelpPageAction(center, faq, { title: 'SSS', slug: 'sss', path: null, body: 'Sorular.' })).toMatchObject({ ok: true });

    expect(await actions.saveHelpRoutingAction(center, { searchPath: 'de' })).toEqual({ error: 'help.error.searchPath' });
    expect(await actions.saveHelpRoutingAction(center, { redirects: [{ from: '/a', to: '/a' }] })).toEqual({ error: 'help.error.redirectLoop' });
    expect(await actions.saveHelpRoutingAction(center, { pageStyle: 'section', searchPath: 'ara', basePath: '/Docs/', redirects: [{ from: '/eski/kurulum', to: '/rehber/kurulum' }] })).toEqual({ ok: true });
    expect(await actions.saveHelpPageAction(center, faq, { title: 'SSS', slug: 'sss', path: 'baslarken', body: 'Sorular.' })).toEqual({ error: 'help.error.pathSection' });
    expect(await actions.saveHelpTranslationAction(center, install, 'en', { title: 'Install', body: 'Install it.', path: 'sss' })).toEqual({ error: 'help.error.pathTaken' });
    expect(await actions.saveHelpTranslationAction(center, install, 'en', { title: 'Install', body: 'Install it.', path: 'guide/install' })).toEqual({ ok: true });
    expect(await actions.publishAllHelpAction(center)).toEqual({ ok: true, count: 3 });
    expect(await publicHelpPage(slug, 'kurulum', 'en')).toMatchObject({ page: { path: 'guide/install' } });

    expect(await actions.addHelpDomainAction(center, { host: host.toUpperCase() })).toEqual({ ok: true });
    let route = await routeOfHelp(slug);
    if (!route) throw new Error('no route');
    expect(route.routing).toMatchObject({ pageStyle: 'section', searchPath: 'ara', basePath: '/docs' });
    expect(route.domains).toEqual([{ host, language: null, primary: true, verified: false }]);
    expect(helpUrl(route, { kind: 'page', page: 'kurulum' }, 'en')).toBe(`https://wizmoni.example.com/help/${slug}/en/guide/install`);
    const where = { host, language: null };
    expect(resolveHelpPath(['rehber', 'kurulum'], route, where)).toEqual({ kind: 'page', language: 'tr', page: 'kurulum' });
    expect(resolveHelpPath(['en', 'guide', 'install'], route, where)).toEqual({ kind: 'page', language: 'en', page: 'kurulum' });
    expect(resolveHelpPath(['en', 'rehber', 'kurulum'], route, where)).toEqual({ kind: 'redirect', permanent: true, to: { language: 'en', target: { kind: 'page', page: 'kurulum' } } });
    expect(resolveHelpPath(['baslarken'], route, where)).toEqual({ kind: 'section', language: 'tr', section: 'baslarken' });
    expect(resolveHelpPath(['sss'], route, where)).toEqual({ kind: 'page', language: 'tr', page: 'sss' });
    expect(resolveHelpPath(['ara'], route, where)).toEqual({ kind: 'search', language: 'tr' });
    expect(resolveHelpPath(['eski', 'kurulum'], route, where)).toEqual({ kind: 'redirect', permanent: true, to: { path: '/rehber/kurulum' } });

    const domain = await prisma.helpDomain.findUniqueOrThrow({ where: { host } });
    await markHelpDomain(center, domain.id, true);
    route = await routeOfHelp(slug);
    if (!route) throw new Error('no route');
    expect(helpUrl(route, { kind: 'page', page: 'kurulum' }, 'en')).toBe(`https://${host}/docs/en/guide/install`);
    expect(helpUrl(route, { kind: 'search', query: 'kur' }, 'tr')).toBe(`https://${host}/docs/ara?q=kur`);
    expect(await helpSearchFor(project.id, 'kurun')).toMatchObject({ results: [{ page: 'kurulum', url: `https://${host}/docs/rehber/kurulum` }] });
  });

  it('moves an old single domain into the domain list when the migration runs', async () => {
    await signIn('ADMIN');
    const project = await newProject('migrate');
    const center = await newCenter(project.id, { title: 'Eski yardım', slug: `eski-${suffix}` });
    const sql = readFileSync('prisma/migrations/20261231130000_help_centers/migration.sql', 'utf8');
    const insert = /INSERT INTO "HelpDomain"[\s\S]*?;/.exec(sql)?.[0];
    expect(insert).toBeTruthy();
    const host = `Help.Old-${suffix}.Example.com`;
    let moved: { id: string; host: string; language: string | null; primary: boolean; verifiedAt: Date | null }[] = [];
    let updatedAt: Date | null = null;
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe('ALTER TABLE "HelpCenter" ADD COLUMN "domain" TEXT');
        await tx.$executeRawUnsafe('UPDATE "HelpCenter" SET "domain" = $1 WHERE "id" = $2', host, center);
        await tx.$executeRawUnsafe(insert ?? '');
        moved = await tx.helpDomain.findMany({ where: { centerId: center }, select: { id: true, host: true, language: true, primary: true, verifiedAt: true } });
        updatedAt = (await tx.helpCenter.findUniqueOrThrow({ where: { id: center } })).updatedAt;
        throw new Error('rollback');
      })
      .catch((error: Error) => {
        if (error.message !== 'rollback') throw error;
      });
    expect(moved).toEqual([{ id: `hd${createHash('md5').update(`${center}:help-domain`).digest('hex').slice(0, 23)}`, host: host.toLowerCase(), language: null, primary: true, verifiedAt: updatedAt }]);
    expect(await prisma.helpDomain.count({ where: { centerId: center } })).toBe(0);
    const columns = await prisma.$queryRawUnsafe<{ column_name: string }[]>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'HelpCenter' AND column_name = 'domain'`);
    expect(columns).toEqual([]);
  });

  it('lets viewers read nothing new and stops them from changing content', async () => {
    const actions = await import('@/features/help/actions');
    await signIn('ADMIN');
    const project = await newProject('locked');
    const center = await newCenter(project.id, { title: 'Yardım', slug: `kilit-${suffix}` });
    await signIn('VIEWER');
    await expect(actions.saveHelpSectionAction(center, null, { title: 'Bölüm', slug: 'bolum' })).rejects.toThrow('forbidden');
    await expect(actions.saveHelpCenterAction(center, { title: 'Yardım', slug: `kilit-${suffix}`, enabled: true })).rejects.toThrow('forbidden');
    await expect(actions.deleteHelpCenterAction(center)).rejects.toThrow('forbidden');
    await expect(actions.createHelpCenterAction(project.id, { title: 'Yeni', slug: `kilit-yeni-${suffix}` })).rejects.toThrow('forbidden');
    await signIn('DEVELOPER');
    await expect(actions.saveHelpSectionAction(center, null, { title: 'Bölüm', slug: 'bolum' })).rejects.toThrow('forbidden');
    await signIn('SUPPORT');
    expect(await actions.saveHelpSectionAction(center, null, { title: 'Bölüm', slug: 'bolum' })).toMatchObject({ ok: true });
    expect(await actions.saveHelpGlossaryAction(center, { keep: ['wizmoni'] })).toEqual({ ok: true });
    await expect(actions.saveHelpCenterAction(center, { title: 'Yardım', slug: `kilit-${suffix}`, enabled: true })).rejects.toThrow('forbidden');
    await expect(actions.saveHelpRoutingAction(center, { pageStyle: 'section' })).rejects.toThrow('forbidden');
    await expect(actions.addHelpDomainAction(center, { host: `kilit-${suffix}.example.com` })).rejects.toThrow('forbidden');
    await expect(actions.createHelpCenterAction(project.id, { title: 'Yeni', slug: `kilit-yeni-${suffix}` })).rejects.toThrow('forbidden');
    const other = await newProject('other');
    await signIn('ADMIN');
    const foreign = await newCenter(other.id, { title: 'Başka', slug: `baska-${suffix}` });
    await expect(actions.blueprintHelpAction(project.id, foreign, { prompt: 'x' })).rejects.toThrow('forbidden');
  });

  it('keeps custom domains apart from status pages and other help centers', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    const { saveStatusPage } = await import('@/services/status/page');
    const { statusPageInputSchema } = await import('@/core/status/model');
    const { helpDomains, forgetHelpDomains } = await import('@/services/help/domains');
    await signIn('ADMIN');
    const one = await newProject('alpha');
    const two = await newProject('beta');
    const domain = `help-${suffix}.example.com`;
    const alpha = await newCenter(one.id, { title: 'Alfa yardım', slug: `alfa-${suffix}`, enabled: true, languages: ['en'] });
    const beta = await newCenter(two.id, { title: 'Beta yardım', slug: `beta-${suffix}` });
    expect(await actions.addHelpDomainAction(alpha, { host: domain })).toEqual({ ok: true });
    expect(await actions.addHelpDomainAction(beta, { host: domain })).toEqual({ error: 'help.error.domainTaken' });
    expect(await actions.addHelpDomainAction(alpha, { host: domain })).toEqual({ error: 'help.error.domainTaken' });
    expect(await actions.addHelpDomainAction(alpha, { host: 'not a domain' })).toEqual({ error: 'help.error.domain' });
    expect(await actions.addHelpDomainAction(alpha, { host: `de-${suffix}.example.com`, language: 'de' })).toEqual({ error: 'help.error.language' });
    expect(await actions.addHelpDomainAction(alpha, { host: `en-${suffix}.example.com`, language: 'en' })).toEqual({ ok: true });
    await expect(saveStatusPage(two.id, statusPageInputSchema.parse({ enabled: false, slug: `beta-status-${suffix}`, title: 'Beta', components: [], uptimeDays: 90, historyDays: 14, domain }))).rejects.toThrow('statusPage.error.domainTaken');
    await saveStatusPage(two.id, statusPageInputSchema.parse({ enabled: false, slug: `beta-status-${suffix}`, title: 'Beta', components: [], uptimeDays: 90, historyDays: 14, domain: `status-${suffix}.example.com` }));
    expect(await actions.addHelpDomainAction(beta, { host: `status-${suffix}.example.com` })).toEqual({ error: 'help.error.domainTaken' });

    const domains = (await helpCenterOf(alpha))?.domains ?? [];
    expect(domains.map((item) => [item.host, item.language, item.primary, item.verifiedAt])).toEqual([
      [domain, null, true, null],
      [`en-${suffix}.example.com`, 'en', false, null],
    ]);
    forgetHelpDomains();
    const served = await helpDomains();
    expect(served.get(domain)).toMatchObject({ slug: `alfa-${suffix}`, language: null, basePath: '' });
    expect(served.get(`en-${suffix}.example.com`)).toMatchObject({ slug: `alfa-${suffix}`, language: 'en' });
    expect(served.has(`status-${suffix}.example.com`)).toBe(false);

    expect(await actions.updateHelpDomainAction(alpha, domains[1].id, { primary: true, language: null })).toEqual({ ok: true });
    expect((await helpCenterOf(alpha))?.domains.map((item) => [item.host, item.primary, item.language])).toEqual([
      [`en-${suffix}.example.com`, true, null],
      [domain, false, null],
    ]);
    expect(await actions.removeHelpDomainAction(alpha, domains[1].id)).toEqual({ ok: true });
    expect((await helpCenterOf(alpha))?.domains.map((item) => [item.host, item.primary])).toEqual([[domain, true]]);
    expect(await actions.checkHelpDomainAction(beta, 'missing')).toEqual({ error: 'help.error.noDomain' });
    expect(await actions.checkHelpDomainAction(beta, domains[0].id)).toEqual({ error: 'help.error.noDomain' });
    await actions.deleteHelpCenterAction(alpha);
    expect(await prisma.helpDomain.count({ where: { host: domain } })).toBe(0);
  });

  it('builds a structure with Claude from what the user gives, without project data', async () => {
    const actions = await import('@/features/help/actions');
    const user = await signIn('ADMIN');
    const project = await newProject('claude');
    await prisma.resource.create({ data: { projectId: project.id, name: `secret-db-${suffix}`, kind: 'postgres', config: {} } }).catch(() => null);
    await expect(actions.planHelpAction('missing-center', { prompt: 'Destek sayfaları' })).rejects.toThrow('forbidden');
    const center = await newCenter(project.id, { title: 'Claude yardım', slug: `claude-${suffix}`, language: 'en', purpose: 'Guides for store owners' });
    const existing = await idOf(actions.saveHelpSectionAction(center, null, { title: 'Getting started', slug: 'getting-started' }));
    await actions.saveHelpPageAction(center, null, { title: 'Overview', slug: 'overview', sectionId: existing, body: 'Hello.' });
    expect(await actions.planHelpAction(center, { prompt: '  ' })).toEqual({ error: 'help.claude.error.empty' });

    fake.answer = {
      summary: 'Two sections',
      sections: [
        { title: 'Getting started', slug: 'getting-started', description: '', icon: 'rocket', pages: [{ title: 'Overview', slug: 'overview', kind: 'guide', summary: 'Again', tags: [], body: 'Overview again.' }] },
        { title: 'Errors', slug: 'errors', description: 'Error codes', icon: 'alert', pages: [{ title: 'Error codes', slug: 'error-codes', kind: 'errors', summary: 'What each code means', tags: ['Errors'], body: ':::error E1 First error\nRetry.\n:::' }] },
      ],
    };
    const plan = await actions.planHelpAction(center, { prompt: 'Write the error pages', reference: 'E1 means retry.' });
    if (!('sections' in plan)) throw new Error(JSON.stringify(plan));
    expect(plan.sections.map((section) => [section.slug, section.pages.map((page) => page.slug)])).toEqual([
      ['getting-started', ['overview-2']],
      ['errors', ['error-codes']],
    ]);
    const call = fake.structured.at(-1);
    expect(call?.context).toContain('Write the error pages');
    expect(call?.context).toContain('E1 means retry.');
    expect(call?.context).toContain('overview');
    expect(call?.context).toContain('Purpose: Guides for store owners');
    expect(call?.context).not.toContain(`secret-db-${suffix}`);
    expect(call?.context).not.toContain(project.slug);
    expect(call?.instruction).toContain('in English');
    const analysis = await prisma.analysis.findUniqueOrThrow({ where: { id: plan.analysisId } });
    expect(analysis).toMatchObject({ kind: 'help', status: 'SUCCEEDED', createdById: user.id, input: expect.objectContaining({ centerId: center }) });

    const applied = await actions.applyHelpPlanAction(center, plan.sections);
    expect(applied).toEqual({ ok: true, sections: 1, pages: 2 });
    const sections = await prisma.helpSection.findMany({ where: { centerId: center }, orderBy: { position: 'asc' }, include: { pages: { orderBy: { position: 'asc' }, select: { slug: true, published: true } } } });
    expect(sections.map((section) => [section.slug, section.pages.map((page) => page.slug)])).toEqual([
      ['getting-started', ['overview', 'overview-2']],
      ['errors', ['error-codes']],
    ]);
    expect(sections.flatMap((section) => section.pages).every((page) => page.published === null)).toBe(true);

    const page = await prisma.helpPage.findFirstOrThrow({ where: { slug: 'error-codes', centerId: center } });
    expect(await actions.draftHelpPageAction(center, page.id, { mode: 'improve', current: { title: 'Error codes', body: ' ' } })).toEqual({ error: 'help.claude.error.nothingToImprove' });
    fake.answer = { title: 'Error codes', summary: 'Every code', tags: ['Errors', 'errors'], body: ':::error E1 First error\nRetry once.\n:::', notes: 'Kept E1.' };
    const drafted = await actions.draftHelpPageAction(center, page.id, { mode: 'improve', prompt: 'Shorter', current: { title: 'Error codes', body: ':::error E1 First error\nRetry.\n:::' } });
    expect(drafted).toMatchObject({ draft: { title: 'Error codes', tags: ['errors'], notes: 'Kept E1.' } });
    expect(fake.structured.at(-1)?.context).toContain('Retry.');
    fake.answer = { title: 'Error codes', summary: '', tags: [], body: '   ', notes: '' };
    const failed = await actions.draftHelpPageAction(center, page.id, { mode: 'write', current: { title: 'Error codes' } });
    expect('error' in failed).toBe(true);
    expect(await prisma.analysis.count({ where: { projectId: project.id, kind: 'help', status: 'FAILED' } })).toBe(1);

    fake.answer = { title: 'Refunds', summary: 'How refunds work', tags: ['refund'], body: 'Refunds take five days.', notes: '' };
    const written = await actions.writeHelpPageAction(center, { title: 'Refunds', slug: 'refunds', sectionId: existing, kind: 'faq', path: 'money/refunds', prompt: 'Explain refunds' });
    if (!('id' in written)) throw new Error(JSON.stringify(written));
    expect(await prisma.helpPage.findUniqueOrThrow({ where: { id: written.id } })).toMatchObject({ title: 'Refunds', body: 'Refunds take five days.', path: 'money/refunds', kind: 'faq', publishedAt: null });
    expect(await actions.writeHelpPageAction(center, { title: 'Empty', slug: 'empty' })).toEqual({ error: 'help.claude.error.empty' });
  });

  it('sets up a whole help center from a Claude blueprint, keeping only what was ticked', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    await signIn('ADMIN');
    const project = await newProject('blueprint');
    const taken = `taken-${suffix}.example.com`;
    const owner = await newProject('blueprint-owner');
    const holder = await newCenter(owner.id, { title: 'Sahip', slug: `sahip-${suffix}` });
    await actions.addHelpDomainAction(holder, { host: taken });
    fake.answer = {
      summary: 'A developer portal',
      title: 'Developer portal',
      slug: `portal-${suffix}`,
      purpose: 'For teams that call the payments API',
      description: 'Guides and references',
      language: 'en',
      languages: ['de', 'en', 'xx'],
      routing: { languageStyle: 'domain', pageStyle: 'section', searchPath: 'find' },
      domains: [
        { host: `portal-docs-${suffix}.example.com`, language: 'en' },
        { host: `doku-${suffix}.example.com`, language: 'de' },
        { host: 'bad host', language: null },
      ],
      sections: [{ title: 'Start', slug: 'start', description: 'First steps', icon: 'rocket', pages: [{ title: 'Quickstart', slug: 'quickstart', path: 'start/quick', kind: 'guide', summary: 'Five minutes', tags: [], body: 'Do this.' }, { title: 'Keys', slug: 'keys', path: '', kind: 'guide', summary: '', tags: [], body: 'Keys.' }] }],
    };
    const proposed = await actions.blueprintHelpAction(project.id, null, { prompt: 'A developer portal for our payments API' });
    if (!('blueprint' in proposed)) throw new Error(JSON.stringify(proposed));
    expect(proposed.blueprint).toMatchObject({ title: 'Developer portal', language: 'en', languages: ['de'], routing: { languageStyle: 'domain', pageStyle: 'section', searchPath: 'find' }, domains: [{ host: `portal-docs-${suffix}.example.com`, language: 'en' }, { host: `doku-${suffix}.example.com`, language: 'de' }] });
    expect(proposed.blueprint.sections[0].pages.map((page) => [page.slug, page.path ?? null])).toEqual([
      ['quickstart', 'start/quick'],
      ['keys', null],
    ]);
    expect(fake.structured.at(-1)?.context).toContain('A developer portal for our payments API');

    const blueprint = proposed.blueprint;
    const applied = await actions.applyHelpBlueprintAction(project.id, null, {
      center: { title: blueprint.title, slug: blueprint.slug, purpose: blueprint.purpose, description: blueprint.description, language: blueprint.language, languages: blueprint.languages },
      routing: blueprint.routing,
      domains: [{ host: `portal-docs-${suffix}.example.com`, language: 'en' }, { host: taken, language: null }],
      sections: blueprint.sections.map((section) => ({ ...section, pages: section.pages.filter((page) => page.slug === 'quickstart').map((page) => ({ ...page, path: page.path ?? null })) })),
    });
    if (!('id' in applied)) throw new Error(JSON.stringify(applied));
    expect(applied).toMatchObject({ ok: true, sections: 1, pages: 1, domains: 1, skipped: [taken] });
    const view = await helpCenterOf(applied.id);
    expect(view).toMatchObject({ title: 'Developer portal', slug: `portal-${suffix}`, purpose: 'For teams that call the payments API', language: 'en', languages: ['de'], enabled: false, routing: { languageStyle: 'domain', pageStyle: 'section', searchPath: 'find' } });
    expect(view?.domains.map((domain) => [domain.host, domain.language, domain.primary, domain.verifiedAt])).toEqual([[`portal-docs-${suffix}.example.com`, 'en', true, null]]);
    expect(view?.pages.map((page) => [page.slug, page.path, page.live])).toEqual([['quickstart', 'start/quick', false]]);

    fake.answer = { ...(fake.answer as object), title: 'Payments portal', languages: ['fr'], domains: [] };
    const again = await actions.blueprintHelpAction(project.id, applied.id, { prompt: 'Add French' });
    if (!('blueprint' in again)) throw new Error(JSON.stringify(again));
    expect(again.blueprint.language).toBe('en');
    expect(fake.structured.at(-1)?.context).toContain('<current_help_center>');
    expect(await actions.applyHelpBlueprintAction(project.id, applied.id, { center: { title: 'Payments portal', slug: `portal-${suffix}`, language: 'en', languages: ['fr'] }, routing: null, domains: [], sections: [] })).toMatchObject({ ok: true, id: applied.id, pages: 0 });
    expect(await helpCenterOf(applied.id)).toMatchObject({ title: 'Payments portal', languages: ['fr'], routing: { languageStyle: 'domain' } });
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(events.map((event) => event.kind)).toEqual(expect.arrayContaining(['help.blueprinted', 'help.blueprintApplied']));
  });

  it('gives support bots the help center only while it is live', async () => {
    const actions = await import('@/features/help/actions');
    const { answerAsBot } = await import('@/services/bots/answer');
    const { botConfigSchema } = await import('@/core/bots/model');
    const { helpReadFor, helpSearchFor } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('bot');
    const slug = `bot-${suffix}`;
    const center = await newCenter(project.id, { title: 'Bot yardım', slug });
    const page = await idOf(actions.saveHelpPageAction(center, null, { title: 'Mesajlar iletilmiyor', slug: 'mesajlar-iletilmiyor', kind: 'troubleshooting', body: GUIDE }));
    await actions.publishHelpPageAction(center, page, true);

    const access = [{ projectId: project.id, slug: project.slug, name: project.name, scopes: new Set(['status', 'help'] as const), resources: null, propose: false }];
    const ask = () => answerAsBot({ bot: { name: 'Deniz', description: '', audience: 'external', config: botConfigSchema.parse({}) }, knowledge: [], access, provider: 'whatsapp', mode: 'chat', asker: null, focus: access[0], history: [], question: 'AUTH_001 hatası alıyorum' });

    expect(await helpSearchFor(project.id, 'auth_001')).toMatchObject({ exists: false });
    await ask();
    expect(fake.chats.at(-1)?.tools).toEqual(['get_public_status']);

    await actions.saveHelpCenterAction(center, { title: 'Bot yardım', slug, enabled: true });
    fake.steps = [
      { name: 'search_help_center', input: { project: project.slug, query: 'AUTH_001' } },
      { name: 'read_help_page', input: { project: project.slug, page: 'mesajlar-iletilmiyor' } },
    ];
    fake.results = [];
    const answered = await ask();
    fake.steps = [];
    expect(fake.chats.at(-1)?.tools.sort()).toEqual(['get_public_status', 'read_help_page', 'search_help_center']);
    expect(fake.results[0]).toMatchObject({ helpCenter: 'Bot yardım', results: [{ center: slug, page: 'mesajlar-iletilmiyor', kind: 'troubleshooting', url: `https://wizmoni.example.com/help/${slug}/mesajlar-iletilmiyor` }] });
    expect(fake.results[1]).toMatchObject({ center: slug, title: 'Mesajlar iletilmiyor', kind: 'troubleshooting' });
    expect((fake.results[1] as { content: string }).content).toContain(':::error AUTH_001');
    expect(answered.meta.tools.map((use) => [use.tool, use.ok])).toEqual([['search_help_center', true], ['read_help_page', true]]);
    expect(await helpReadFor(project.id, 'yok')).toMatchObject({ error: expect.stringContaining('No published page') });
    expect(await helpSearchFor(project.id, 'a')).toMatchObject({ error: expect.any(String) });
  });
});
