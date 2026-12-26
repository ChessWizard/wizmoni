import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  structured: [] as { context: string; instruction: string }[],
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
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.structured.push({ context: input.context, instruction: input.instruction });
    return { result: fake.answer, text: '', model: 'claude-test' };
  }),
}));

const PROPOSAL = {
  summary: 'Müşteri destek botu olarak ayarlandı.',
  description: 'Mağaza müşterilerine destek verir',
  persona: 'Sen mağazanın destek asistanısın. Siparişler ve kargo hakkında yardım et.',
  tone: 'empathetic',
  answerLength: 'short',
  addressForm: 'formal',
  emoji: 'never',
  language: 'auto',
  languages: ['de', 'tr', 'en', 'de'],
  primaryLanguage: 'fr',
  greeting: 'Merhaba! Size nasıl yardımcı olabilirim?',
  unknownPolicy: 'handoff',
  handoffMessage: 'Sizi ekibimize aktarıyorum.',
  avoid: 'İndirim ve fiyat pazarlığı',
  knowledge: [
    { title: 'Kargo süreleri', content: 'Siparişler 2 iş günü içinde kargoya verilir.' },
    { title: 'İade', content: 'Var olan başlık, tekrar eklenmemeli.' },
    { title: 'kargo süreleri', content: 'Aynı başlığın küçük harfli kopyası.' },
    { title: '   ', content: 'Başlıksız kayıt.' },
  ],
};

describe.skipIf(!url)('bot design with Claude on PostgreSQL', () => {
  let prisma: typeof Client;
  const users: string[] = [];
  const bots: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  async function signIn(role: Role) {
    const user = await prisma.user.create({ data: { email: `design-${role.toLowerCase()}-${suffix}-${users.length}@example.test`, name: `${role} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(user.id);
    fake.user = { id: user.id, email: user.email, name: user.name, role, locale: 'tr' };
    return user;
  }

  it('proposes settings from the bot alone and applies only the chosen parts', async () => {
    const admin = await signIn('ADMIN');
    const actions = await import('@/features/bots/actions');
    const created = await actions.saveBotAction(null, { name: `Destek ${suffix}`, description: 'Eski açıklama', purpose: 'custom', audience: 'external', enabled: true, config: { persona: 'Eski kişilik', actions: 'none' } });
    expect(created && 'id' in created ? created.id : null).toBeTruthy();
    const botId = (created as { id: string }).id;
    bots.push(botId);
    await actions.saveKnowledgeAction(botId, null, { title: 'İade', content: gizli(), enabled: true });

    fake.answer = PROPOSAL;
    expect(await actions.designBotAction(botId, { prompt: '', reference: '', areas: ['identity'] })).toEqual({ error: 'bots.design.error.empty' });
    expect(await actions.designBotAction(botId, { prompt: 'x', areas: [] })).toEqual({ error: 'bots.design.error.areas' });
    expect(fake.structured).toHaveLength(0);

    const partial = await actions.designBotAction(botId, { prompt: 'Mağaza için destek botu', areas: ['style', 'boundaries'] });
    if ('error' in partial) throw new Error(partial.error);
    expect(partial.design.tone).toBe('empathetic');
    expect(partial.design.avoid).toBe('İndirim ve fiyat pazarlığı');
    expect(partial.design.persona).toBe('Eski kişilik');
    expect(partial.design.description).toBe('Eski açıklama');
    expect(partial.design.languages).toEqual([]);
    expect(partial.design.greeting).toBe('');
    expect(partial.design.knowledge).toEqual([]);
    expect(fake.structured[0].instruction).toContain('Change only these areas: style:');
    expect(fake.structured[0].instruction).not.toContain('identity: description');
    expect(fake.structured[0].instruction).toContain('keep internal names');
    expect(fake.structured[0].context).toContain('- İade');
    expect(fake.structured[0].context).not.toContain(gizli());

    const full = await actions.designBotAction(botId, { prompt: 'Mağaza için destek botu', reference: 'Siparişler 2 iş günü içinde kargoya verilir.', areas: ['identity', 'style', 'languages', 'messages', 'boundaries', 'knowledge'] });
    if ('error' in full) throw new Error(full.error);
    expect(full.design.languages).toEqual(['tr', 'en', 'de']);
    expect(full.design.primaryLanguage).toBe('tr');
    expect(full.design.knowledge).toEqual([{ title: 'Kargo süreleri', content: 'Siparişler 2 iş günü içinde kargoya verilir.' }]);
    expect(fake.structured[1].context).toContain('<reference_material>');

    expect(await actions.applyBotDesignAction(botId, { fields: { unknownPolicy: 'handoff' }, knowledge: [] })).toEqual({ error: 'bots.error.handoffMessage' });
    expect(await actions.applyBotDesignAction(botId, { fields: {}, knowledge: [] })).toEqual({ error: 'bots.design.error.nothing' });

    const applied = await actions.applyBotDesignAction(botId, {
      fields: { description: full.design.description, tone: full.design.tone, languages: full.design.languages, primaryLanguage: full.design.primaryLanguage, unknownPolicy: 'handoff', handoffMessage: full.design.handoffMessage },
      knowledge: [...full.design.knowledge, { title: 'iade', content: 'Var olan başlık.' }],
    });
    expect(applied).toEqual({ ok: 'bots.design.applied', fields: 6, knowledge: 1 });
    const { botById, botKnowledge } = await import('@/services/bots/repo');
    const bot = await botById(botId);
    expect(bot?.description).toBe('Mağaza müşterilerine destek verir');
    expect(bot?.config.tone).toBe('empathetic');
    expect(bot?.config.languages).toEqual(['tr', 'en', 'de']);
    expect(bot?.config.primaryLanguage).toBe('tr');
    expect(bot?.config.persona).toBe('Eski kişilik');
    expect(bot?.config.unknownPolicy).toBe('handoff');
    expect((await botKnowledge(botId)).map((entry) => entry.title)).toEqual(['İade', 'Kargo süreleri']);
    const audits = await prisma.auditEvent.findMany({ where: { userId: admin.id, kind: { in: ['bots.designed', 'bots.design.applied'] } }, orderBy: { at: 'asc' } });
    expect(audits.map((event) => event.kind)).toEqual(['bots.designed', 'bots.designed', 'bots.design.applied']);
  });

  it('drafts a bot from a description and creates it only when asked to', async () => {
    const admin = await signIn('ADMIN');
    const actions = await import('@/features/bots/actions');
    const { ROLE_SCOPES } = await import('@/core/bots/model');
    const project = await prisma.project.create({ data: { slug: `draft-${suffix}`, name: `Mağaza ${suffix}` } });
    try {
      const before = await prisma.bot.count();
      const calls = fake.structured.length;
      fake.answer = { ...PROPOSAL, name: `Yardımcı ${suffix}`, purpose: 'support', audience: 'external', actions: 'propose', projects: [{ slug: project.slug, access: 'full' }], channels: ['whatsapp'], questions: ['Mesai saatleri nedir?'] };
      expect(await actions.draftBotAction({ prompt: ' ', reference: '' })).toEqual({ error: 'bots.design.error.empty' });
      const first = await actions.draftBotAction({ prompt: 'Mağaza için destek botu' });
      if ('error' in first) throw new Error(first.error);
      expect(await prisma.bot.count()).toBe(before);
      expect(first.draft).toMatchObject({ audience: 'external', actions: 'none', projects: [{ slug: project.slug, access: 'public' }], questions: ['Mesai saatleri nedir?'] });
      expect(fake.structured[calls].context).toContain(`- ${project.slug}: Mağaza ${suffix} (nothing public)`);
      const edited = { ...first.draft, persona: 'Elle yazıldı.' };
      const second = await actions.draftBotAction({ prompt: 'Daha samimi olsun', earlier: ['Mağaza için destek botu'], current: edited });
      expect('draft' in second).toBe(true);
      expect(fake.structured[calls + 1].context).toContain('Elle yazıldı.');
      expect(fake.structured[calls + 1].instruction).toContain('word for word');

      const { formOfDraft } = await import('@/core/bots/draft');
      const grants = [{ projectId: project.id, role: 'public' as const, scopes: [...ROLE_SCOPES.public], resources: [] }];
      const created = await actions.saveBotAction(null, formOfDraft(edited), grants, [...edited.knowledge, { title: 'KARGO SÜRELERİ', content: 'Aynı başlık.' }]);
      if (!created || !('id' in created) || !created.id) throw new Error('not created');
      bots.push(created.id);
      const saved = await prisma.bot.findUniqueOrThrow({ where: { id: created.id }, include: { grants: true, knowledge: { orderBy: { position: 'asc' } } } });
      expect(saved).toMatchObject({ name: `Yardımcı ${suffix}`, audience: 'external', purpose: 'support', enabled: true });
      expect(saved.config).toMatchObject({ persona: 'Elle yazıldı.', actions: 'none' });
      expect(saved.grants.map((grant) => grant.scopes)).toEqual([[...ROLE_SCOPES.public]]);
      expect(saved.knowledge.map((entry) => [entry.title, entry.content])).toEqual([
        ['Kargo süreleri', 'Siparişler 2 iş günü içinde kargoya verilir.'],
        ['İade', 'Var olan başlık, tekrar eklenmemeli.'],
      ]);
      expect((await prisma.auditEvent.findMany({ where: { userId: admin.id, kind: { in: ['bots.drafted', 'bots.created'] } }, orderBy: { at: 'asc' } })).map((event) => event.kind)).toEqual(['bots.drafted', 'bots.drafted', 'bots.created']);
    } finally {
      await prisma.project.delete({ where: { id: project.id } });
    }
  });

  it('keeps the designer to admins', async () => {
    await signIn('VIEWER');
    const actions = await import('@/features/bots/actions');
    await expect(actions.designBotAction('missing', { prompt: 'x', areas: ['style'] })).rejects.toThrow();
    await expect(actions.draftBotAction({ prompt: 'x' })).rejects.toThrow();
    await expect(actions.applyBotDesignAction('missing', { fields: { tone: 'formal' } })).rejects.toThrow();
  });
});

function gizli(): string {
  return 'İade süresi 14 gündür ve iç süreç kodu RX-42 ile işlenir.';
}
