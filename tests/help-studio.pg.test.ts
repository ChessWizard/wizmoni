import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { HelpDesignDraft } from '@/core/help-design/claude';
import { defaultDesign, parseDesign } from '@/core/help-design/model';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  calls: [] as { context: string; instruction: string; jsonShape: string }[],
  answer: null as unknown,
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
  structuredCall: vi.fn(async (input: { context: string; instruction: string; jsonShape: string }) => {
    fake.calls.push({ context: input.context, instruction: input.instruction, jsonShape: input.jsonShape });
    return { result: fake.answer, text: 'no design', model: 'claude-test' };
  }),
}));

function answer(): HelpDesignDraft {
  const base = defaultDesign();
  return {
    summary: 'Lacivert ve altın, tırnaklı başlıklar.',
    mode: 'auto',
    light: { ...base.light, accent: '#1e3a8a', heroFrom: '#0b1f4d', heroTo: '#1e3a8a' },
    dark: { ...base.dark, accent: '#fbbf24' },
    font: 'humanist',
    headingFont: 'serif',
    scale: 1,
    radius: 'sm',
    density: 'comfortable',
    shadow: 'soft',
    components: { ...base.components, hero: { variant: 'split', align: 'left', size: 'lg' }, footer: { variant: 'columns', text: '© Banka' } },
    blocks: [
      { type: 'banner', enabled: true, texts: [{ language: 'tr', title: 'Yeni mobil uygulama', body: 'Hemen indirin.' }, { language: 'en', title: 'New mobile app', body: 'Get it now.' }], limit: 6, tone: 'accent', links: [{ label: 'İndir', url: 'https://example.com/app' }], section: null },
      { type: 'hero', enabled: true, texts: [], limit: 6, tone: 'info', links: [], section: null },
      { type: 'sections', enabled: true, texts: [], limit: 12, tone: 'info', links: [], section: null },
    ],
    customCss: '',
  };
}

describe.skipIf(!url)('help center design studio on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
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
    const user = await prisma.user.create({ data: { email: `studio-${role.toLowerCase()}-${suffix}-${users.length}@example.test`, name: `${role} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(user.id);
    fake.user = { id: user.id, email: user.email, name: user.name, role, locale: 'tr' };
    return user;
  }

  async function newCenter(name: string, input: Record<string, unknown> = {}) {
    const actions = await import('@/features/help/actions');
    const project = await prisma.project.create({ data: { slug: `studio-${name}-${suffix}`, name: `${name} ${suffix}` } });
    projects.push(project.id);
    const slug = `tasarim-${name}-${suffix}`;
    const created = await actions.createHelpCenterAction(project.id, { title: 'Yardım merkezi', slug, language: 'tr', languages: ['en'], enabled: true, ...input });
    if (!('id' in created)) throw new Error(JSON.stringify(created));
    return { project, id: created.id, slug };
  }

  it('renders old centers like the default theme with their accent, then saves, switches and resets the design', async () => {
    const actions = await import('@/features/help/actions');
    const studio = await import('@/features/help/design-actions');
    const { helpDesignOf, helpStudioOf } = await import('@/services/help/design');
    const { publicHelp } = await import('@/services/help/public');
    const admin = await signIn('ADMIN');
    const { project, id, slug } = await newCenter('main', { accent: '#e11d48' });
    const section = await actions.saveHelpSectionAction(id, null, { title: 'Başlarken', slug: 'baslarken' });
    const sectionId = (section as { id: string }).id;
    const page = await actions.saveHelpPageAction(id, null, { title: 'İlk adım', slug: 'ilk-adim', sectionId, body: 'Panelden başlayın.' });
    await actions.saveHelpPageAction(id, null, { title: 'Taslak', slug: 'taslak', sectionId, body: '' });

    const fresh = await helpDesignOf(id);
    expect(fresh.stored).toBe(false);
    expect(fresh.design).toEqual(parseDesign({}, '#e11d48'));
    const before = await publicHelp(slug);
    expect(before?.design.preset).toBe('default');
    expect(before?.design.light.accent).toBe('#e11d48');

    const previews = await helpStudioOf(id);
    expect(Object.keys(previews.previews).sort()).toEqual(['en', 'tr']);
    expect(previews.previews.tr?.help.sections[0].pages.map((item) => item.slug)).toEqual(['ilk-adim']);
    expect(previews.previews.tr?.article?.page.slug).toBe('ilk-adim');
    expect(previews.previews.tr?.article?.body).toBe('Panelden başlayın.');
    expect('id' in page).toBe(true);

    const mine = { ...fresh.design, preset: 'midnight', mode: 'auto' as const, customCss: '@import url(https://evil.test/a.css); .hc-hero { letter-spacing: 0; }', components: { ...fresh.design.components, hero: { variant: 'split' as const, align: 'left' as const, size: 'lg' as const } } };
    const saved = await studio.saveHelpDesignAction(id, mine);
    expect(saved).toMatchObject({ ok: true });
    if (!('design' in saved)) throw new Error('not saved');
    expect(saved.design.customCss).toBe('.hc-hero { letter-spacing: 0; }');
    expect((await helpDesignOf(id)).stored).toBe(true);
    const after = await publicHelp(slug);
    expect(after?.design.components.hero.variant).toBe('split');
    expect(after?.design.mode).toBe('auto');
    expect((await publicHelp(slug, 'en'))?.design.components.hero.variant).toBe('split');

    expect(await studio.saveHelpDesignAction(id, { ...mine, radius: 'huge' })).toEqual({ error: 'help.design.error.invalid' });
    expect(await studio.saveHelpDesignAction(id, { ...mine, customCss: '.a { color: red' })).toEqual({ error: 'help.design.error.css' });
    expect((await helpDesignOf(id)).design.components.hero.variant).toBe('split');

    expect(await studio.applyHelpPresetAction(id, { preset: 'nope' })).toEqual({ error: 'help.design.error.preset' });
    const docs = await studio.applyHelpPresetAction(id, { preset: 'docs', keepBlocks: false });
    expect(docs).toMatchObject({ ok: true });
    const docsDesign = (await helpDesignOf(id)).design;
    expect(docsDesign.preset).toBe('docs');
    expect(docsDesign.blocks[0].type).toBe('search');
    expect(docsDesign.customCss).toBe('.hc-hero { letter-spacing: 0; }');
    expect((await publicHelp(slug))?.design.preset).toBe('docs');
    await studio.applyHelpPresetAction(id, { preset: 'default' });
    expect((await helpDesignOf(id)).design.light.accent).toBe('#e11d48');

    expect(await studio.resetHelpDesignAction(id)).toMatchObject({ ok: true });
    const reset = await helpDesignOf(id);
    expect(reset.stored).toBe(false);
    expect(reset.design).toEqual(parseDesign({}, '#e11d48'));
    expect((await publicHelp(slug))?.design.preset).toBe('default');

    const kinds = (await prisma.auditEvent.findMany({ where: { projectId: project.id, userId: admin.id }, select: { kind: true } })).map((row) => row.kind);
    expect(kinds).toEqual(expect.arrayContaining(['help.design.saved', 'help.design.preset', 'help.design.reset']));
  });

  it('copies the design when a help center is duplicated', async () => {
    const actions = await import('@/features/help/actions');
    const studio = await import('@/features/help/design-actions');
    const { helpDesignOf } = await import('@/services/help/design');
    await signIn('ADMIN');
    const { id } = await newCenter('copy');
    await studio.applyHelpPresetAction(id, { preset: 'friendly' });
    const copy = await actions.duplicateHelpCenterAction(id, { title: 'Kopya', slug: `tasarim-kopya-${suffix}` });
    if (!('id' in copy)) throw new Error(JSON.stringify(copy));
    const copied = await helpDesignOf(copy.id);
    expect(copied.stored).toBe(true);
    expect(copied.design.preset).toBe('friendly');
  });

  it('designs with Claude as a preview that is never saved on its own', async () => {
    const studio = await import('@/features/help/design-actions');
    const { helpDesignOf } = await import('@/services/help/design');
    await signIn('OWNER');
    const { project, id } = await newCenter('claude');
    await (await import('@/features/help/actions')).saveHelpSectionAction(id, null, { title: 'Hesap', slug: 'hesap' });
    fake.calls.length = 0;
    fake.answer = answer();
    expect(await studio.designHelpWithClaudeAction(id, { prompt: '   ' })).toEqual({ error: 'help.design.error.prompt' });
    expect(fake.calls).toHaveLength(0);

    const result = await studio.designHelpWithClaudeAction(id, { prompt: 'Bir banka için güven veren, lacivert ve altın.', current: null });
    if (!('design' in result)) throw new Error(JSON.stringify(result));
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].context).toContain('<request>\nBir banka için güven veren, lacivert ve altın.\n</request>');
    expect(fake.calls[0].context).toContain('hesap (Hesap)');
    expect(fake.calls[0].context).not.toContain('<current_design>');
    expect(fake.calls[0].instruction).toContain('tr = Turkish');
    expect(result.summary).toBe('Lacivert ve altın, tırnaklı başlıklar.');
    expect(result.design.preset).toBe('custom');
    expect(result.design.components.hero.variant).toBe('split');
    expect(result.design.blocks.map((block) => block.type)).toEqual(['banner', 'hero', 'sections']);
    expect(result.design.blocks[0].title).toEqual({ tr: 'Yeni mobil uygulama', en: 'New mobile app' });
    expect((await helpDesignOf(id)).stored).toBe(false);
    const analysis = await prisma.analysis.findUnique({ where: { id: result.analysisId } });
    expect(analysis).toMatchObject({ projectId: project.id, status: 'SUCCEEDED', kind: 'help' });

    const current = { ...defaultDesign(), font: 'mono' as const };
    await studio.designHelpWithClaudeAction(id, { prompt: 'Sadece rengi değiştir.', current });
    expect(fake.calls[1].context).toContain('<current_design>');
    expect(fake.calls[1].instruction).toContain('Start from <current_design>');

    fake.answer = null;
    const failed = await studio.designHelpWithClaudeAction(id, { prompt: 'Bir şey yap.' });
    expect(failed).toEqual({ error: 'no design' });
    expect(await prisma.analysis.count({ where: { projectId: project.id, status: 'FAILED' } })).toBe(1);
  });

  it('lets only people who configure the help center change its design', async () => {
    const studio = await import('@/features/help/design-actions');
    const { helpDesignOf } = await import('@/services/help/design');
    await signIn('ADMIN');
    const { id } = await newCenter('locked');
    const other = await newCenter('other');
    for (const role of ['VIEWER', 'DEVELOPER', 'SUPPORT'] as const) {
      await signIn(role);
      await expect(studio.saveHelpDesignAction(id, defaultDesign())).rejects.toThrow('forbidden');
      await expect(studio.applyHelpPresetAction(id, { preset: 'docs' })).rejects.toThrow('forbidden');
      await expect(studio.resetHelpDesignAction(id)).rejects.toThrow('forbidden');
      await expect(studio.designHelpWithClaudeAction(id, { prompt: 'x' })).rejects.toThrow('forbidden');
    }
    expect((await helpDesignOf(id)).stored).toBe(false);
    await signIn('EDITOR');
    expect(await studio.applyHelpPresetAction(other.id, { preset: 'docs' })).toMatchObject({ ok: true });
  });
});
