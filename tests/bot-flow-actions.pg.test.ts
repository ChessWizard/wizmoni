import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import { stepById } from '@/core/botflow/model';
import { blankPlan, planOf } from '@/core/botflow/plan';
import type * as ActionsModule from '@/features/bots/flow-actions';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as LocaleModule from '@/services/panel/locale';
import type * as SettingsModule from '@/services/settings/settings';
import { everyStep } from './fixtures/bot-flow';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  engine: 'api' as 'api' | 'claude-code',
  asked: [] as { context: string; instruction: string; files: number }[],
  answer: null as unknown,
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('@/services/panel/locale', async (importOriginal) => ({ ...(await importOriginal<typeof LocaleModule>()), getLocale: vi.fn(async () => 'en' as const) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: fake.engine } };
    }),
    anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })),
  };
});

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  structuredCall: vi.fn(async (input: { context: string; instruction: string; files?: readonly unknown[] }) => {
    fake.asked.push({ context: input.context, instruction: input.instruction, files: input.files?.length ?? 0 });
    return { result: fake.answer, text: '', model: 'claude-test' };
  }),
}));

const message = (id: string, text: string, next = '') => ({ id, name: id, mark: '', media: 'none', title: '', mediaUrl: '', filename: '', text, footer: '', next });

function ok<T>(result: T): Exclude<NonNullable<T>, { error: string }> {
  if (!result || (typeof result === 'object' && 'error' in result)) throw new Error(JSON.stringify(result));
  return result as Exclude<NonNullable<T>, { error: string }>;
}

describe.skipIf(!url)('managing bot flows on PostgreSQL', () => {
  let prisma: typeof Client;
  let actions: typeof ActionsModule;
  let botId = '';
  const users: string[] = [];
  const bots: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const address = process.env.WIZMONI_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    ({ prisma } = await import('@/services/db/client'));
    actions = await import('@/features/bots/flow-actions');
  });

  async function brief() {
    const { storeUpload } = await import('@/services/files/store');
    return storeUpload({ place: 'bots', projectId: null, ownerId: fake.user!.id, name: 'brief.pdf', data: Buffer.from('%PDF-1.7 brief') });
  }

  beforeEach(async () => {
    await signIn('ADMIN');
    fake.engine = 'api';
    fake.asked = [];
    const { createBot } = await import('@/services/bots/repo');
    const { botFormSchema } = await import('@/core/bots/model');
    const bot = await createBot(botFormSchema.parse({ name: `Flows ${suffix} ${bots.length}`, description: '', purpose: 'support', audience: 'external', enabled: true, config: { persona: 'You help people.' } }), [], users[0]);
    botId = bot.id;
    bots.push(botId);
  });

  afterAll(async () => {
    if (address === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = address;
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  async function signIn(role: Role) {
    const user = await prisma.user.create({ data: { email: `flows-${role.toLowerCase()}-${suffix}-${users.length}@example.test`, name: `${role} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(user.id);
    fake.user = { id: user.id, email: user.email, name: user.name, role, locale: 'en' };
    return user;
  }

  const kinds = async (): Promise<string[]> => (await prisma.auditEvent.findMany({ where: { userId: fake.user?.id, kind: { startsWith: 'bots.flow.' } }, orderBy: { at: 'asc' } })).map((event) => event.kind);

  it('creates flows turned off, with names of their own and their links to one another', async () => {
    const form = everyStep();
    const linked = { ...form, definition: { ...form.definition, steps: form.definition.steps.map((step) => (step.kind === 'flow' ? { ...step, flow: '#2' } : step)) } };
    const { ids } = ok(await actions.createFlowsAction(botId, { source: 'claude', flows: [linked, everyStep()] }));
    const { botFlows } = await import('@/services/bots/flows');
    const flows = await botFlows(botId);
    expect(flows.map((flow) => flow.id)).toEqual(ids);
    expect(new Set(flows.map((flow) => flow.name)).size).toBe(2);
    expect(flows.every((flow) => !flow.enabled && flow.version === 0)).toBe(true);
    const step = stepById(flows[0].definition, 'other');
    expect(step?.kind === 'flow' && step.flow).toBe(ids[1]);
    const copy = ok(await actions.duplicateFlowAction(botId, ids[0]));
    const copied = (await botFlows(botId)).find((flow) => flow.id === copy.ids[0]);
    expect(copied?.definition.settings.words).toEqual([]);
    expect(copied?.definition.steps).toEqual(flows[0].definition.steps);
    expect(await actions.createFlowsAction('missing', { source: 'blank', flows: [form] })).toEqual({ error: 'bots.error.missing' });
    expect(await actions.createFlowsAction(botId, { source: 'import', flows: [{ name: 'x', definition: { start: 1 } }] })).toHaveProperty('error');
    expect(await kinds()).toEqual(['bots.flow.created', 'bots.flow.created', 'bots.flow.created']);
  });

  it('exports one flow with those it leads to, or all of them, for another bot to read', async () => {
    const { flowFile, readFlowFile } = await import('@/features/bots/flows/new-flow');
    const { botFlows } = await import('@/services/bots/flows');
    const { flowsDetail } = await import('@/services/bots/flow-views');
    const to = (flow: string, name: string) => ({ ...everyStep(), name, definition: { ...everyStep().definition, steps: everyStep().definition.steps.map((step) => (step.kind === 'flow' ? { ...step, flow } : step)) } });
    const alone = { ...everyStep(), name: 'Alone', definition: { ...everyStep().definition, steps: everyStep().definition.steps.filter((step) => step.kind !== 'flow') } };
    const { ids } = ok(await actions.createFlowsAction(botId, { source: 'claude', flows: [to('#3', 'First'), alone, to('#1', 'Third')] }));
    expect((await flowsDetail(botId)).flows.map((flow) => flow.linked)).toEqual([1, 0, 1]);

    expect(ok(await actions.exportFlowsAction(botId, ids[2])).flows.map((flow) => flow.name)).toEqual(['Third', 'First']);
    expect(ok(await actions.exportFlowsAction(botId, ids[1])).flows.map((flow) => flow.name)).toEqual(['Alone']);
    expect(await actions.exportFlowsAction(botId, 'missing')).toEqual({ error: 'botflow.error.missing' });

    const { flows } = ok(await actions.exportFlowsAction(botId, null));
    const text = flowFile(flows);
    for (const id of ids) expect(text).not.toContain(id);
    const { createBot } = await import('@/services/bots/repo');
    const { botFormSchema } = await import('@/core/bots/model');
    const other = await createBot(botFormSchema.parse({ name: `Other ${suffix}`, description: '', purpose: 'support', audience: 'external', enabled: true, config: { persona: 'You help people.' } }), [], users[0]);
    bots.push(other.id);
    expect(await actions.exportFlowsAction(other.id, null)).toEqual({ error: 'botflow.error.missing' });
    expect(await actions.exportFlowsAction(other.id, ids[0])).toEqual({ error: 'botflow.error.missing' });
    const made = ok(await actions.createFlowsAction(other.id, { source: 'import', flows: readFlowFile(text) ?? [] }));
    const read = await botFlows(other.id);
    expect(read.map((flow) => [flow.id, flow.name, flow.version])).toEqual([[made.ids[0], 'First', 0], [made.ids[1], 'Alone', 0], [made.ids[2], 'Third', 0]]);
    const target = (index: number) => read[index].definition.steps.flatMap((step) => (step.kind === 'flow' ? [step.flow] : []));
    expect([target(0), target(1), target(2)]).toEqual([[made.ids[2]], [], [made.ids[0]]]);
    expect(read[1].definition).toEqual((await botFlows(botId))[1].definition);
  });

  it('saves a draft, refuses an old copy, and publishes only what works', async () => {
    const { ids } = ok(await actions.createFlowsAction(botId, { source: 'blank', flows: [{ ...everyStep(), definition: { ...everyStep().definition, steps: everyStep().definition.steps.filter((step) => step.id !== 'other').map((step) => (step.id === 'tell' ? { ...step, next: 'end' } : step)) } }] }));
    const first = ok(await actions.currentFlowAction(botId, ids[0])).flow;
    const changed = { name: 'Demo flow', description: 'Short', definition: { ...first.definition, steps: first.definition.steps.map((step) => (step.id === 'end' ? { ...step, text: 'See you!' } : step)) } };
    const saved = ok(await actions.saveFlowAction(botId, ids[0], changed, first.revision)).flow;
    expect(saved).toMatchObject({ name: 'Demo flow', changed: true, version: 0 });
    expect(saved.revision).toBeGreaterThan(first.revision);
    expect(await actions.saveFlowAction(botId, ids[0], changed, first.revision)).toEqual({ error: 'botflow.error.changed' });
    expect(await actions.setFlowEnabledAction(botId, ids[0], true)).toEqual({ error: 'botflow.error.unpublished' });

    expect(await actions.publishFlowAction(botId, ids[0], saved.revision, true)).toEqual({ error: 'botflow.error.blocked' });
    ok(await actions.saveFlowSecretAction(botId, 'token', 'Bearer-value-123'));
    const { flowIssues } = await import('@/services/bots/flow-views');
    expect((await flowIssues(botId, ids[0], saved.definition)).filter((issue) => issue.level === 'error')).toEqual([]);
    const published = ok(await actions.publishFlowAction(botId, ids[0], saved.revision, true)).flow;
    expect(published).toMatchObject({ enabled: true, version: 1, changed: false });
    const { liveFlows } = await import('@/services/bots/flows');
    expect((await liveFlows(botId)).get(ids[0])?.name).toBe('Demo flow');

    const broken = { ...changed, definition: { ...changed.definition, start: 'gone' } };
    const draft = ok(await actions.saveFlowAction(botId, ids[0], broken, published.revision)).flow;
    expect(draft).toMatchObject({ enabled: true, changed: true });
    expect((await liveFlows(botId)).get(ids[0])?.definition.start).toBe('hello');
    expect(await actions.publishFlowAction(botId, ids[0], draft.revision, true)).toEqual({ error: 'botflow.error.blocked' });
    const restored = ok(await actions.restoreFlowAction(botId, ids[0])).flow;
    expect(restored).toMatchObject({ changed: false });
    expect(restored.definition.start).toBe('hello');

    ok(await actions.setFlowEnabledAction(botId, ids[0], false));
    expect((await liveFlows(botId)).size).toBe(0);
    ok(await actions.deleteFlowAction(botId, ids[0]));
    expect(await actions.currentFlowAction(botId, ids[0])).toEqual({ error: 'botflow.error.missing' });
    expect(await kinds()).toEqual(['bots.flow.created', 'bots.flow.saved', 'bots.flow.secret.saved', 'bots.flow.published', 'bots.flow.saved', 'bots.flow.restored', 'bots.flow.disabled', 'bots.flow.deleted']);
  });

  it('keeps keys encrypted and out of everything a page gets', async () => {
    const secret = 'super-secret-value-77';
    expect(await actions.saveFlowSecretAction(botId, '1token', secret)).toEqual({ error: 'botflow.error.secretName' });
    expect(await actions.saveFlowSecretAction(botId, 'token', ' ')).toEqual({ error: 'botflow.error.secretValue' });
    ok(await actions.saveFlowSecretAction(botId, 'token', secret));
    const { ids } = ok(await actions.createFlowsAction(botId, { source: 'blank', flows: [everyStep()] }));
    const row = await prisma.botFlowSecret.findFirstOrThrow({ where: { botId } });
    expect(row.value).not.toContain(secret);
    const { flowEditor, flowsDetail } = await import('@/services/bots/flow-views');
    const { botById } = await import('@/services/bots/repo');
    const bot = await botById(botId);
    if (!bot) throw new Error('no bot');
    expect(JSON.stringify([await flowsDetail(botId), await flowEditor(bot, ids[0])])).not.toContain(secret);
    expect(JSON.stringify(await prisma.auditEvent.findMany({ where: { userId: fake.user?.id } }))).not.toContain(secret);
    const tried = await actions.tryFlowRequestAction(botId, ids[0], { definition: { ...everyStep().definition, steps: everyStep().definition.steps.map((step) => (step.kind === 'request' ? { ...step, url: 'https://127.0.0.1/{{secret.token}}' } : step)) }, step: 'load', vars: { topic: 'list' } });
    expect(tried).toMatchObject({ ok: false, status: null });
    expect(JSON.stringify(tried)).not.toContain(secret);
    ok(await actions.deleteFlowSecretAction(botId, 'token'));
    expect(await actions.deleteFlowSecretAction(botId, 'token')).toEqual({ error: 'botflow.error.secretMissing' });
  });

  it('keeps what the bot does outside its flows', async () => {
    expect(await actions.saveFlowModeAction(botId, { outside: 'flows', flowIntro: 'Choose one:', timeZone: 'Mars/Base' })).toEqual({ error: 'botflow.error.timeZone' });
    ok(await actions.saveFlowModeAction(botId, { outside: 'flows', flowIntro: 'Choose one:', timeZone: 'Europe/Istanbul' }));
    const { botById } = await import('@/services/bots/repo');
    expect((await botById(botId))?.config).toMatchObject({ outside: 'flows', flowIntro: 'Choose one:', timeZone: 'Europe/Istanbul', persona: 'You help people.' });
  });

  it('has Claude design connected flows, then change only what was asked for', async () => {
    expect(await actions.designFlowsAction(botId, { prompt: '  ' })).toEqual({ error: 'botflow.claude.promptMissing' });
    expect(await actions.designFlowsAction(botId, { prompt: 'x', files: ['somebody-elses'] })).toMatchObject({ error: expect.stringMatching(/no longer there/) });
    expect(fake.asked).toHaveLength(0);

    fake.answer = {
      summary: ' Two flows. ',
      questions: ['Where does the video come from?', ' '],
      outside: 'claude',
      flows: [
        { ...blankPlan('#1'), name: 'Demo', words: ['DEMO'], start: 'hi', messages: [message('hi', 'Welcome!', 'go')], jumps: [{ id: 'go', name: 'Go', mark: '', flow: '#2', returns: false, next: '' }] },
        { ...blankPlan('#2'), name: 'Survey', words: ['SURVEY'], start: 'thanks', ends: [{ id: 'thanks', name: 'Thanks', mark: '', text: 'Thank you!' }] },
      ],
    };
    const pdf = await brief();
    const designed = ok(await actions.designFlowsAction(botId, { prompt: 'Build what the document describes', files: [pdf.id] }));
    if (!('flows' in designed)) throw new Error('deferred');
    expect(fake.asked[0].files).toBe(1);
    expect(fake.asked[0].context).toContain('Build what the document describes');
    expect(designed).toMatchObject({ summary: 'Two flows.', questions: ['Where does the video come from?'], outside: 'claude' });
    expect(designed.flows.map((flow) => [flow.id, flow.form.name, flow.returned])).toEqual([['#1', 'Demo', true], ['#2', 'Survey', true]]);
    expect(designed.flows.flatMap((flow) => flow.issues.filter((issue) => issue.level === 'error'))).toEqual([]);
    expect(await prisma.botFlow.count({ where: { botId } })).toBe(0);

    const { ids } = ok(await actions.createFlowsAction(botId, { source: 'claude', flows: designed.flows.map((flow) => flow.form) }));
    const demo = ok(await actions.currentFlowAction(botId, ids[0])).flow;
    const go = stepById(demo.definition, 'go');
    expect(go?.kind === 'flow' && go.flow).toBe(ids[1]);

    const form = { name: demo.name, description: demo.description, definition: demo.definition };
    fake.answer = { summary: 'Shorter welcome.', questions: [], outside: 'keep', flows: [{ ...planOf('something else', form), messages: [message('hi', 'Hi!', 'go')], jumps: [] }] };
    const revised = ok(await actions.designFlowsAction(botId, { prompt: 'Shorter, please', earlier: ['Build it'], current: [{ id: ids[0], form }], only: true }));
    if (!('flows' in revised)) throw new Error('deferred');
    expect(revised.flows).toHaveLength(1);
    expect(revised.flows[0].id).toBe(ids[0]);
    expect(stepById(revised.flows[0].form.definition, 'hi')).toMatchObject({ text: 'Hi!', next: 'go' });
    expect(stepById(revised.flows[0].form.definition, 'go')).toEqual(go);
    expect(fake.asked[1].context).toContain('<earlier_requests>');
    expect(fake.asked[1].context).toContain('<current_flows>');
    expect(fake.asked[1].instruction).toContain('Return exactly one flow with the same id.');
    expect(await kinds()).toEqual(['bots.flow.designed', 'bots.flow.created', 'bots.flow.created', 'bots.flow.designed']);
  });

  it('gives the files to Claude Code as well', async () => {
    fake.engine = 'claude-code';
    const pdf = await brief();
    fake.answer = { summary: 'One flow.', questions: [], outside: 'keep', flows: [{ ...blankPlan('#1'), name: 'Demo', words: ['DEMO'], start: 'thanks', ends: [{ id: 'thanks', name: 'Thanks', mark: '', text: 'Thank you!' }] }] };
    ok(await actions.designFlowsAction(botId, { prompt: '', files: [pdf.id] }));
    expect(fake.asked[0].files).toBe(1);
    expect(fake.asked[0].context).toContain('the attached files describe');
  });

  it('is only for people who may configure bots', async () => {
    const { ids } = ok(await actions.createFlowsAction(botId, { source: 'blank', flows: [everyStep()] }));
    await signIn('VIEWER');
    await expect(actions.createFlowsAction(botId, { source: 'blank', flows: [everyStep()] })).rejects.toThrow();
    await expect(actions.saveFlowAction(botId, ids[0], everyStep(), 1)).rejects.toThrow();
    await expect(actions.publishFlowAction(botId, ids[0], 1, true)).rejects.toThrow();
    await expect(actions.deleteFlowAction(botId, ids[0])).rejects.toThrow();
    await expect(actions.exportFlowsAction(botId, null)).rejects.toThrow();
    await expect(actions.saveFlowSecretAction(botId, 'token', 'value-1234')).rejects.toThrow();
    await expect(actions.designFlowsAction(botId, { prompt: 'x' })).rejects.toThrow();
    await expect(actions.tryFlowClaudeAction(botId, { use: 'write', instruction: '', question: '', options: [] })).rejects.toThrow();
    await expect(actions.tryFlowRequestAction(botId, ids[0], { definition: everyStep().definition, step: 'load', vars: {} })).rejects.toThrow();
  });
});
