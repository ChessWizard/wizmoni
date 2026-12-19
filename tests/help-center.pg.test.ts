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
    return { result: fake.answer, text: '', model: 'claude-test' };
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
    const user = await prisma.user.create({ data: { email: `help-${role.toLowerCase()}-${suffix}-${users.length}@example.test`, name: `${role} ${suffix}`, passwordHash: 'x', role } });
    users.push(user.id);
    fake.user = { id: user.id, email: user.email, name: user.name, role, locale: 'tr' };
    return user;
  }

  async function newProject(name: string) {
    const project = await prisma.project.create({ data: { slug: `help-${name}-${suffix}`, name: `${name} ${suffix}` } });
    projects.push(project.id);
    return project;
  }

  it('keeps drafts private until they are published and serves the published copy', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    const { publicHelp, publicHelpPage, searchHelp, helpUrl } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('store');
    const slug = `destek-${suffix}`;

    expect(await actions.saveHelpCenterAction(project.id, { title: 'D', slug })).toEqual({ error: 'help.error.title' });
    expect(await actions.saveHelpCenterAction(project.id, { title: 'Destek', slug, domain: 'wizmoni.example.com' })).toEqual({ error: 'help.error.domainConsole' });
    expect(await actions.saveHelpCenterAction(project.id, { title: 'Destek merkezi', slug, language: 'tr' })).toEqual({ ok: true, slug });

    const start = await actions.saveHelpSectionAction(project.id, null, { title: 'Başlarken', slug: 'baslarken', icon: 'rocket' });
    const problems = await actions.saveHelpSectionAction(project.id, null, { title: 'Sorunlar', slug: 'sorunlar', icon: 'wrench' });
    const empty = await actions.saveHelpSectionAction(project.id, null, { title: 'Boş bölüm', slug: 'bos' });
    const startId = (start as { id: string }).id;
    const problemsId = (problems as { id: string }).id;
    expect(empty).toMatchObject({ ok: true });
    expect(await actions.saveHelpSectionAction(project.id, null, { title: 'Kopya', slug: 'baslarken' })).toEqual({ error: 'help.error.sectionSlugTaken' });

    const first = (await actions.saveHelpPageAction(project.id, null, { title: 'İlk mesajınızı gönderin', slug: 'ilk-mesaj', sectionId: startId, kind: 'guide', summary: 'Beş dakikada ilk mesaj', body: 'Panelden bir anahtar oluşturun ve isteği gönderin.' })) as { id: string };
    const second = (await actions.saveHelpPageAction(project.id, null, { title: 'Mesajlar iletilmiyor', slug: 'mesajlar-iletilmiyor', sectionId: problemsId, kind: 'troubleshooting', tags: ['teslimat'], body: GUIDE })) as { id: string };
    const draft = (await actions.saveHelpPageAction(project.id, null, { title: 'Taslak sayfa', slug: 'taslak', sectionId: problemsId })) as { id: string };
    expect(await actions.saveHelpPageAction(project.id, null, { title: 'Kopya', slug: 'ilk-mesaj' })).toEqual({ error: 'help.error.pageSlugTaken' });
    expect(await actions.publishHelpPageAction(project.id, draft.id, true)).toEqual({ error: 'help.error.emptyBody' });

    expect(await publicHelp(slug)).toBeNull();
    expect(await actions.publishAllHelpAction(project.id)).toEqual({ ok: true, count: 2 });
    expect(await publicHelp(slug)).toBeNull();
    expect(await actions.saveHelpCenterAction(project.id, { title: 'Destek merkezi', slug, language: 'tr', enabled: true })).toEqual({ ok: true, slug });

    const help = await publicHelp(slug);
    expect(help?.sections.map((section) => section.slug)).toEqual(['baslarken', 'sorunlar']);
    expect(help?.sections[1].pages.map((page) => page.slug)).toEqual(['mesajlar-iletilmiyor']);
    expect(help?.url).toBe(`https://wizmoni.example.com/help/${slug}`);

    const page = await publicHelpPage(slug, 'mesajlar-iletilmiyor');
    expect(page).toMatchObject({ page: { title: 'Mesajlar iletilmiyor', kind: 'troubleshooting', tags: ['teslimat'] }, section: { slug: 'sorunlar' }, previous: { slug: 'ilk-mesaj' }, next: null });
    expect(await publicHelpPage(slug, 'taslak')).toBeNull();

    expect(await actions.saveHelpPageAction(project.id, second.id, { title: 'Mesajlar iletilmiyor', slug: 'mesajlar-iletilmiyor', sectionId: problemsId, kind: 'troubleshooting', body: `${GUIDE}\n\nYeni paragraf.` })).toMatchObject({ ok: true });
    const view = await helpCenterOf(project.id);
    expect(view?.pages.find((row) => row.id === second.id)).toMatchObject({ live: true, changed: true });
    expect(view?.pages.find((row) => row.id === first.id)).toMatchObject({ live: true, changed: false });
    expect(view?.pages.find((row) => row.id === draft.id)).toMatchObject({ live: false, empty: true });
    expect((await publicHelpPage(slug, 'mesajlar-iletilmiyor'))?.body).not.toContain('Yeni paragraf.');
    expect(await actions.publishAllHelpAction(project.id)).toEqual({ ok: true, count: 1 });
    expect((await publicHelpPage(slug, 'mesajlar-iletilmiyor'))?.body).toContain('Yeni paragraf.');

    const found = await searchHelp(slug, 'auth_001');
    expect(found?.hits.map((hit) => hit.page.slug)).toEqual(['mesajlar-iletilmiyor']);
    expect(found?.hits[0]).toMatchObject({ section: 'Sorunlar' });
    expect(found?.hits[0].snippet).toContain('AUTH_001');
    expect((await searchHelp(slug, 'iletilmiyor mesaj'))?.hits[0]?.page.slug).toBe('mesajlar-iletilmiyor');

    expect(await actions.publishHelpPageAction(project.id, first.id, false)).toEqual({ ok: true });
    expect(await publicHelpPage(slug, 'ilk-mesaj')).toBeNull();
    expect((await publicHelp(slug))?.sections.map((section) => section.slug)).toEqual(['sorunlar']);
    expect(helpUrl({ slug, domain: 'help.store.test' }, 'ilk-mesaj')).toBe('https://help.store.test/ilk-mesaj');

    expect(await actions.moveHelpSectionAction(project.id, problemsId, -1)).toEqual({ ok: true });
    expect((await helpCenterOf(project.id))?.sections.map((section) => section.slug)).toEqual(['sorunlar', 'baslarken', 'bos']);
    expect(await actions.deleteHelpSectionAction(project.id, problemsId)).toEqual({ ok: true });
    const loose = await prisma.helpPage.findMany({ where: { id: { in: [second.id, draft.id] } }, select: { sectionId: true } });
    expect(loose.every((row) => row.sectionId === null)).toBe(true);
    expect((await publicHelp(slug))?.loose.map((item) => item.slug)).toEqual(['mesajlar-iletilmiyor']);

    expect(await actions.deleteHelpCenterAction(project.id)).toEqual({ ok: true });
    expect(await prisma.helpPage.count({ where: { id: { in: [first.id, second.id, draft.id] } } })).toBe(0);
    expect(await publicHelp(slug)).toBeNull();
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(new Set(events.map((event) => event.kind))).toEqual(new Set(['help.saved', 'help.section.created', 'help.page.created', 'help.page.updated', 'help.published', 'help.page.unpublished', 'help.section.deleted', 'help.deleted']));
  });

  it('offers the help center in several languages with its own pages, sections and fallbacks', async () => {
    const actions = await import('@/features/help/actions');
    const { helpCenterOf } = await import('@/services/help/centers');
    const { publicHelp, publicHelpPage, searchHelp, helpUrl, helpReadFor, helpSearchFor } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('langs');
    const slug = `cok-dil-${suffix}`;
    const blank = { title: '', description: '', links: [], contact: '' };
    const base = { title: 'Destek', slug, language: 'tr', enabled: true, links: [{ label: 'Ürün', url: 'https://example.com' }], contact: { label: 'Bize yazın', url: 'mailto:help@example.com' } };
    expect(await actions.saveHelpCenterAction(project.id, { ...base, languages: ['de', 'en', 'tr'], texts: { en: { title: 'Support', description: 'Answers in English', links: ['Product'], contact: 'Write to us' }, de: blank, fr: { ...blank, title: 'Aide' } } })).toEqual({ ok: true, slug });
    const view = await helpCenterOf(project.id);
    expect(view?.languages).toEqual(['en', 'de']);
    expect(Object.keys(view?.texts ?? {})).toEqual(['en']);

    const section = (await actions.saveHelpSectionAction(project.id, null, { title: 'Başlarken', slug: 'baslarken', texts: { en: { title: 'Getting started', description: '' }, de: { title: '', description: '' } } })) as { id: string };
    const first = (await actions.saveHelpPageAction(project.id, null, { title: 'İlk mesaj', slug: 'ilk-mesaj', sectionId: section.id, kind: 'guide', body: 'Panelden bir anahtar oluşturun.' })) as { id: string };
    const second = (await actions.saveHelpPageAction(project.id, null, { title: 'Hata kodları', slug: 'hata-kodlari', sectionId: section.id, kind: 'troubleshooting', body: GUIDE })) as { id: string };
    expect(await actions.publishAllHelpAction(project.id)).toEqual({ ok: true, count: 2 });

    for (const code of ['fr', 'tr', 'xx']) expect(await actions.saveHelpTranslationAction(project.id, first.id, code, { title: 'Premier message', body: 'x' })).toEqual({ error: 'help.error.language' });
    expect(await actions.saveHelpTranslationAction(project.id, first.id, 'en', { title: 'Y', body: 'x' })).toEqual({ error: 'help.error.pageTitle' });
    expect(await actions.saveHelpTranslationAction(project.id, first.id, 'en', { title: 'Your first message', summary: 'In five minutes', tags: ['start'], body: 'Create a key in the panel and send the request.' })).toEqual({ ok: true });
    expect(await actions.saveHelpTranslationAction(project.id, first.id, 'de', { title: 'Ihre erste Nachricht', body: '' })).toEqual({ ok: true });
    expect(await actions.publishHelpTranslationAction(project.id, first.id, 'de', true)).toEqual({ error: 'help.error.emptyBody' });

    expect(await publicHelp(slug, 'tr')).toBeNull();
    expect(await publicHelp(slug, 'fr')).toBeNull();
    const english = await publicHelp(slug, 'en');
    expect(english).toMatchObject({ title: 'Support', description: 'Answers in English', language: 'en', defaultLanguage: 'tr', languages: ['tr', 'en', 'de'], prefix: 'en', url: `https://wizmoni.example.com/help/${slug}/en`, config: { links: [{ label: 'Product' }], contact: { label: 'Write to us' } } });
    expect(english?.sections[0].title).toBe('Getting started');
    expect((await publicHelp(slug, 'de'))?.sections[0].title).toBe('Başlarken');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'en')).toMatchObject({ page: { title: 'İlk mesaj', language: 'tr', languages: ['tr'] } });

    expect(await actions.publishHelpTranslationAction(project.id, first.id, 'en', true)).toEqual({ ok: true });
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'en')).toMatchObject({ page: { title: 'Your first message', summary: 'In five minutes', language: 'en', languages: ['tr', 'en'] }, section: { title: 'Getting started' } });
    expect(await publicHelpPage(slug, 'ilk-mesaj')).toMatchObject({ page: { title: 'İlk mesaj', language: 'tr' } });
    expect((await searchHelp(slug, 'request', 20, 'en'))?.hits.map((hit) => hit.page.slug)).toEqual(['ilk-mesaj']);
    expect((await searchHelp(slug, 'request'))?.hits).toEqual([]);
    expect((await searchHelp(slug, 'auth_001', 20, 'en'))?.hits.map((hit) => [hit.page.slug, hit.page.language])).toEqual([['hata-kodlari', 'tr']]);
    expect(helpUrl({ slug, domain: 'help.store.test' }, 'ilk-mesaj', 'en')).toBe('https://help.store.test/en/ilk-mesaj');
    expect(helpUrl({ slug, domain: null }, undefined, 'de')).toBe(`https://wizmoni.example.com/help/${slug}/de`);

    expect(await helpSearchFor(project.id, 'request', 'EN')).toMatchObject({ helpCenter: 'Support', language: 'en', results: [{ page: 'ilk-mesaj', language: 'en', url: `https://wizmoni.example.com/help/${slug}/en/ilk-mesaj` }] });
    expect(await helpSearchFor(project.id, 'request', 'xx')).toMatchObject({ helpCenter: 'Destek', language: 'tr', results: [] });
    expect(await helpReadFor(project.id, 'hata-kodlari', 'en')).toMatchObject({ language: 'tr', languages: ['tr'], url: `https://wizmoni.example.com/help/${slug}/en/hata-kodlari`, content: expect.stringContaining('AUTH_001') });

    fake.answer = { title: 'Fehlercodes', summary: 'Was die Codes bedeuten', tags: ['fehler'], body: ':::error AUTH_001 Ungültiger Schlüssel\nErstellen Sie einen neuen Schlüssel.\n:::', notes: '' };
    expect(await actions.translateHelpPageAction(project.id, second.id, 'de')).toMatchObject({ draft: { title: 'Fehlercodes', body: expect.stringContaining('AUTH_001') } });
    expect(fake.structured.at(-1)?.instruction).toContain('from Turkish into German');
    expect(fake.structured.at(-1)?.context).toContain('Geçersiz anahtar');
    expect(await prisma.helpPageTranslation.count({ where: { pageId: second.id } })).toBe(0);
    expect(await actions.translateHelpPageAction(project.id, second.id, 'tr')).toEqual({ error: 'help.error.language' });
    expect(await actions.translateHelpPageAction(project.id, second.id, 'fr')).toEqual({ error: 'help.error.language' });
    expect(await prisma.analysis.count({ where: { projectId: project.id, kind: 'help', status: 'SUCCEEDED' } })).toBe(1);

    expect(await actions.saveHelpTranslationAction(project.id, first.id, 'en', { title: 'Your first message', summary: 'In five minutes', tags: ['start'], body: 'Create a key in the panel and send the request. Then check the delivery.' })).toEqual({ ok: true });
    expect((await helpCenterOf(project.id))?.pages.find((row) => row.id === first.id)?.translations.find((row) => row.language === 'en')).toMatchObject({ live: true, changed: true });
    expect(await actions.saveHelpTranslationAction(project.id, first.id, 'de', { title: 'Ihre erste Nachricht', body: 'Erstellen Sie einen Schlüssel.' })).toEqual({ ok: true });
    expect(await actions.publishAllHelpAction(project.id)).toEqual({ ok: true, count: 2 });
    expect((await publicHelpPage(slug, 'ilk-mesaj', 'en'))?.body).toContain('Then check the delivery.');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'de')).toMatchObject({ page: { title: 'Ihre erste Nachricht', language: 'de', languages: ['tr', 'en', 'de'] } });

    expect(await actions.publishHelpTranslationAction(project.id, first.id, 'de', false)).toEqual({ ok: true });
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'de')).toMatchObject({ page: { language: 'tr' } });
    expect(await actions.deleteHelpTranslationAction(project.id, first.id, 'de')).toEqual({ ok: true });
    expect(await prisma.helpPageTranslation.count({ where: { pageId: first.id, language: 'de' } })).toBe(0);

    await actions.saveHelpCenterAction(project.id, { ...base, languages: ['en'], texts: { en: { title: 'Support', description: 'Answers in English', links: ['Product'], contact: 'Write to us' } } });
    expect(await publicHelp(slug, 'de')).toBeNull();
    expect(await actions.saveHelpTranslationAction(project.id, first.id, 'de', { title: 'Ihre erste Nachricht', body: 'x' })).toEqual({ error: 'help.error.language' });

    expect(await actions.saveHelpCenterAction(project.id, { ...base, title: 'Support', description: 'Answers in English', language: 'en', languages: ['tr'], links: [{ label: 'Product', url: 'https://example.com' }], contact: { label: 'Write to us', url: 'mailto:help@example.com' }, texts: { tr: { title: 'Destek', description: '', links: ['Ürün'], contact: 'Bize yazın' } } })).toEqual({ ok: true, slug });
    const swapped = await prisma.helpPage.findUniqueOrThrow({ where: { id: first.id }, include: { translations: true } });
    expect(swapped).toMatchObject({ title: 'Your first message', publishedAt: expect.any(Date) });
    expect(swapped.translations.map((row) => [row.language, row.title, row.publishedAt !== null])).toEqual([['tr', 'İlk mesaj', true]]);
    const kept = await prisma.helpPage.findUniqueOrThrow({ where: { id: second.id }, include: { translations: true } });
    expect(kept.title).toBe('Hata kodları');
    expect(kept.translations.map((row) => [row.language, row.title, row.publishedAt !== null])).toEqual([['tr', 'Hata kodları', true]]);
    const sectionRow = await prisma.helpSection.findUniqueOrThrow({ where: { id: section.id } });
    expect(sectionRow.title).toBe('Getting started');
    expect(sectionRow.texts).toMatchObject({ tr: { title: 'Başlarken' } });
    expect(await publicHelp(slug)).toMatchObject({ title: 'Support', language: 'en', defaultLanguage: 'en', languages: ['en', 'tr'], prefix: null });
    expect(await publicHelp(slug, 'tr')).toMatchObject({ title: 'Destek', prefix: 'tr', config: { links: [{ label: 'Ürün' }] } });
    expect((await publicHelp(slug, 'tr'))?.sections[0].title).toBe('Başlarken');
    expect(await publicHelpPage(slug, 'ilk-mesaj', 'tr')).toMatchObject({ page: { title: 'İlk mesaj', language: 'tr' } });
    expect(await publicHelpPage(slug, 'hata-kodlari', 'tr')).toMatchObject({ page: { title: 'Hata kodları', language: 'tr' } });

    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(new Set(events.map((event) => event.kind))).toEqual(new Set(['help.saved', 'help.section.created', 'help.page.created', 'help.published', 'help.translation.saved', 'help.translation.published', 'help.translation.unpublished', 'help.translation.deleted', 'help.translated']));
  });

  it('lets viewers read nothing new and stops them from changing content', async () => {
    const actions = await import('@/features/help/actions');
    await signIn('ADMIN');
    const project = await newProject('locked');
    expect(await actions.saveHelpCenterAction(project.id, { title: 'Yardım', slug: `kilit-${suffix}` })).toMatchObject({ ok: true });
    await signIn('VIEWER');
    await expect(actions.saveHelpSectionAction(project.id, null, { title: 'Bölüm', slug: 'bolum' })).rejects.toThrow('forbidden');
    await expect(actions.saveHelpCenterAction(project.id, { title: 'Yardım', slug: `kilit-${suffix}`, enabled: true })).rejects.toThrow('forbidden');
    await expect(actions.deleteHelpCenterAction(project.id)).rejects.toThrow('forbidden');
    await signIn('OPERATOR');
    expect(await actions.saveHelpSectionAction(project.id, null, { title: 'Bölüm', slug: 'bolum' })).toMatchObject({ ok: true });
    await expect(actions.saveHelpCenterAction(project.id, { title: 'Yardım', slug: `kilit-${suffix}`, enabled: true })).rejects.toThrow('forbidden');
  });

  it('keeps custom domains apart from status pages and other help centers', async () => {
    const actions = await import('@/features/help/actions');
    const { saveStatusPage } = await import('@/services/status/page');
    const { statusPageInputSchema } = await import('@/core/status/model');
    const { helpDomains, forgetHelpDomains } = await import('@/services/help/domains');
    await signIn('ADMIN');
    const one = await newProject('alpha');
    const two = await newProject('beta');
    const domain = `help-${suffix}.example.com`;
    expect(await actions.saveHelpCenterAction(one.id, { title: 'Alfa yardım', slug: `alfa-${suffix}`, domain, enabled: true })).toMatchObject({ ok: true });
    expect(await actions.saveHelpCenterAction(two.id, { title: 'Beta yardım', slug: `beta-${suffix}`, domain })).toEqual({ error: 'help.error.domainTaken' });
    expect(await actions.saveHelpCenterAction(two.id, { title: 'Beta yardım', slug: `alfa-${suffix}` })).toEqual({ error: 'help.error.slugTaken' });
    await expect(saveStatusPage(two.id, statusPageInputSchema.parse({ enabled: false, slug: `beta-status-${suffix}`, title: 'Beta', components: [], uptimeDays: 90, historyDays: 14, domain }))).rejects.toThrow('statusPage.error.domainTaken');
    await saveStatusPage(two.id, statusPageInputSchema.parse({ enabled: false, slug: `beta-status-${suffix}`, title: 'Beta', components: [], uptimeDays: 90, historyDays: 14, domain: `status-${suffix}.example.com` }));
    expect(await actions.saveHelpCenterAction(two.id, { title: 'Beta yardım', slug: `beta-${suffix}`, domain: `status-${suffix}.example.com` })).toEqual({ error: 'help.error.domainTaken' });
    forgetHelpDomains();
    expect((await helpDomains()).get(domain)?.slug).toBe(`alfa-${suffix}`);
    expect(await actions.checkHelpDomainAction(two.id)).toEqual({ error: 'help.error.noDomain' });
  });

  it('builds a structure with Claude from what the user gives, without project data', async () => {
    const actions = await import('@/features/help/actions');
    const user = await signIn('ADMIN');
    const project = await newProject('claude');
    await prisma.resource.create({ data: { projectId: project.id, name: `secret-db-${suffix}`, kind: 'postgres', config: {} } }).catch(() => null);
    expect(await actions.planHelpAction(project.id, { prompt: 'Destek sayfaları' })).toEqual({ error: 'help.error.missing' });
    await actions.saveHelpCenterAction(project.id, { title: 'Claude yardım', slug: `claude-${suffix}`, language: 'en' });
    const existing = (await actions.saveHelpSectionAction(project.id, null, { title: 'Getting started', slug: 'getting-started' })) as { id: string };
    await actions.saveHelpPageAction(project.id, null, { title: 'Overview', slug: 'overview', sectionId: existing.id, body: 'Hello.' });
    expect(await actions.planHelpAction(project.id, { prompt: '  ' })).toEqual({ error: 'help.claude.error.empty' });

    fake.answer = {
      summary: 'Two sections',
      sections: [
        { title: 'Getting started', slug: 'getting-started', description: '', icon: 'rocket', pages: [{ title: 'Overview', slug: 'overview', kind: 'guide', summary: 'Again', tags: [], body: 'Overview again.' }] },
        { title: 'Errors', slug: 'errors', description: 'Error codes', icon: 'alert', pages: [{ title: 'Error codes', slug: 'error-codes', kind: 'errors', summary: 'What each code means', tags: ['Errors'], body: ':::error E1 First error\nRetry.\n:::' }] },
      ],
    };
    const plan = await actions.planHelpAction(project.id, { prompt: 'Write the error pages', reference: 'E1 means retry.' });
    if (!('sections' in plan)) throw new Error(JSON.stringify(plan));
    expect(plan.sections.map((section) => [section.slug, section.pages.map((page) => page.slug)])).toEqual([
      ['getting-started', ['overview-2']],
      ['errors', ['error-codes']],
    ]);
    const call = fake.structured.at(-1);
    expect(call?.context).toContain('Write the error pages');
    expect(call?.context).toContain('E1 means retry.');
    expect(call?.context).toContain('overview');
    expect(call?.context).not.toContain(`secret-db-${suffix}`);
    expect(call?.context).not.toContain(project.slug);
    expect(call?.instruction).toContain('in English');
    const analysis = await prisma.analysis.findUniqueOrThrow({ where: { id: plan.analysisId } });
    expect(analysis).toMatchObject({ kind: 'help', status: 'SUCCEEDED', createdById: user.id });

    const applied = await actions.applyHelpPlanAction(project.id, plan.sections);
    expect(applied).toEqual({ ok: true, sections: 1, pages: 2 });
    const sections = await prisma.helpSection.findMany({ where: { center: { projectId: project.id } }, orderBy: { position: 'asc' }, include: { pages: { orderBy: { position: 'asc' }, select: { slug: true, published: true } } } });
    expect(sections.map((section) => [section.slug, section.pages.map((page) => page.slug)])).toEqual([
      ['getting-started', ['overview', 'overview-2']],
      ['errors', ['error-codes']],
    ]);
    expect(sections.flatMap((section) => section.pages).every((page) => page.published === null)).toBe(true);

    const page = await prisma.helpPage.findFirstOrThrow({ where: { slug: 'error-codes', center: { projectId: project.id } } });
    expect(await actions.draftHelpPageAction(project.id, page.id, { mode: 'improve', current: { title: 'Error codes', body: ' ' } })).toEqual({ error: 'help.claude.error.nothingToImprove' });
    fake.answer = { title: 'Error codes', summary: 'Every code', tags: ['Errors', 'errors'], body: ':::error E1 First error\nRetry once.\n:::', notes: 'Kept E1.' };
    const drafted = await actions.draftHelpPageAction(project.id, page.id, { mode: 'improve', prompt: 'Shorter', current: { title: 'Error codes', body: ':::error E1 First error\nRetry.\n:::' } });
    expect(drafted).toMatchObject({ draft: { title: 'Error codes', tags: ['errors'], notes: 'Kept E1.' } });
    expect(fake.structured.at(-1)?.context).toContain('Retry.');
    fake.answer = { title: 'Error codes', summary: '', tags: [], body: '   ', notes: '' };
    const failed = await actions.draftHelpPageAction(project.id, page.id, { mode: 'write', current: { title: 'Error codes' } });
    expect('error' in failed).toBe(true);
    expect(await prisma.analysis.count({ where: { projectId: project.id, kind: 'help', status: 'FAILED' } })).toBe(1);
  });

  it('gives support bots the help center only while it is live', async () => {
    const actions = await import('@/features/help/actions');
    const { answerAsBot } = await import('@/services/bots/answer');
    const { botConfigSchema } = await import('@/core/bots/model');
    const { helpReadFor, helpSearchFor } = await import('@/services/help/public');
    await signIn('ADMIN');
    const project = await newProject('bot');
    const slug = `bot-${suffix}`;
    await actions.saveHelpCenterAction(project.id, { title: 'Bot yardım', slug });
    const page = (await actions.saveHelpPageAction(project.id, null, { title: 'Mesajlar iletilmiyor', slug: 'mesajlar-iletilmiyor', kind: 'troubleshooting', body: GUIDE })) as { id: string };
    await actions.publishHelpPageAction(project.id, page.id, true);

    const access = [{ projectId: project.id, slug: project.slug, name: project.name, scopes: new Set(['status', 'help'] as const), resources: null, propose: false }];
    const ask = () => answerAsBot({ bot: { name: 'Deniz', description: '', audience: 'external', config: botConfigSchema.parse({}) }, knowledge: [], access, provider: 'whatsapp', mode: 'chat', asker: null, focus: access[0], history: [], question: 'AUTH_001 hatası alıyorum' });

    expect(await helpSearchFor(project.id, 'auth_001')).toMatchObject({ exists: false });
    await ask();
    expect(fake.chats.at(-1)?.tools).toEqual(['get_public_status']);

    await actions.saveHelpCenterAction(project.id, { title: 'Bot yardım', slug, enabled: true });
    fake.steps = [
      { name: 'search_help_center', input: { project: project.slug, query: 'AUTH_001' } },
      { name: 'read_help_page', input: { project: project.slug, page: 'mesajlar-iletilmiyor' } },
    ];
    fake.results = [];
    const answered = await ask();
    fake.steps = [];
    expect(fake.chats.at(-1)?.tools.sort()).toEqual(['get_public_status', 'read_help_page', 'search_help_center']);
    expect(fake.results[0]).toMatchObject({ helpCenter: 'Bot yardım', results: [{ page: 'mesajlar-iletilmiyor', kind: 'troubleshooting', url: `https://wizmoni.example.com/help/${slug}/mesajlar-iletilmiyor` }] });
    expect(fake.results[1]).toMatchObject({ title: 'Mesajlar iletilmiyor', kind: 'troubleshooting' });
    expect((fake.results[1] as { content: string }).content).toContain(':::error AUTH_001');
    expect(answered.meta.tools.map((use) => [use.tool, use.ok])).toEqual([['search_help_center', true], ['read_help_page', true]]);
    expect(await helpReadFor(project.id, 'yok')).toMatchObject({ error: expect.stringContaining('No published page') });
    expect(await helpSearchFor(project.id, 'a')).toMatchObject({ error: expect.any(String) });
  });
});
