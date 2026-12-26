import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { AdviceMode, AdviceStepView } from '@/core/bots/advice';
import type { FlowForm } from '@/core/botflow/model';
import { flowFormSchema } from '@/core/botflow/model';
import { blankPlan } from '@/core/botflow/plan';
import type * as ActionsModule from '@/features/bots/advisor-actions';
import type * as AdvisorModule from '@/services/bots/advisor';
import type * as StateModule from '@/services/bots/advisor-state';
import type { ChatChunk, ChatTools } from '@/services/claude/engines';
import type * as EnginesModule from '@/services/claude/engines';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';
import type * as LocaleModule from '@/services/panel/locale';
import type * as SettingsModule from '@/services/settings/settings';
import { createTranslator } from '@/shared/i18n/translate';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

interface Asked {
  engine: 'api' | 'cli';
  context: string;
  question: string;
  system: string;
  history: unknown;
  tools: string[];
  files: number;
}

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  engine: 'api' as 'api' | 'claude-code',
  key: 'sk-ant-test' as string | null,
  asked: [] as unknown[],
  calls: [] as { name: string; input: unknown }[],
  results: [] as { content: string; isError?: boolean }[],
  text: 'Done.',
  broken: false,
  plan: null as unknown,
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
      return { ...settings, chat: { ...settings.chat, engine: fake.engine }, analysis: { ...settings.analysis, engine: 'api' as const } };
    }),
    anthropicKey: vi.fn(async () => ({ key: fake.key, source: 'settings' as const })),
  };
});

vi.mock('@/services/claude/engines', async (importOriginal) => {
  const chat = (engine: 'api' | 'cli') =>
    async function* (input: { context: string; question: string; system?: string; history?: unknown; tools?: ChatTools; files?: readonly unknown[] }): AsyncGenerator<ChatChunk> {
      fake.asked.push({ engine, context: input.context, question: input.question, system: input.system ?? '', history: input.history, tools: input.tools?.definitions.map((tool) => tool.name) ?? [], files: input.files?.length ?? 0 });
      yield { kind: 'delta', text: fake.text.slice(0, 4) };
      for (const call of fake.calls) {
        yield { kind: 'status', status: input.tools?.status(call.name, call.input) ?? call.name };
        fake.results.push(await input.tools!.run(call.name, call.input));
      }
      yield { kind: 'delta', text: fake.text.slice(4) };
      if (fake.broken) yield { kind: 'error', message: 'overloaded' };
      else yield { kind: 'done', text: fake.text, meta: { engine, model: 'claude-test' } };
    };
  return {
    ...(await importOriginal<typeof EnginesModule>()),
    apiChat: vi.fn(chat('api')),
    cliChat: vi.fn(chat('cli')),
    structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
      fake.asked.push({ engine: 'api', context: input.context, question: input.instruction, system: '', history: null, tools: [], files: 0 });
      return { result: fake.plan, text: '', model: 'claude-test' };
    }),
  };
});

const message = (id: string, text: string, next = '') => ({ id, name: id, mark: '', media: 'none', title: '', mediaUrl: '', filename: '', text, footer: '', next });
const asked = (): Asked => fake.asked.at(-1) as Asked;

describe.skipIf(!url)('the advisor of the bots on PostgreSQL', () => {
  let prisma: typeof Client;
  let actions: typeof ActionsModule;
  let advisor: typeof AdvisorModule;
  let state: typeof StateModule;
  let botId = '';
  let flowId = '';
  const users: string[] = [];
  const bots: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const address = process.env.WIZMONI_URL;
  const plain = (text = 'Hello!') =>
    flowFormSchema.parse({
      name: 'Welcome',
      definition: { start: 'hello', settings: { words: ['hi'], offer: true, label: 'Welcome' }, steps: [{ id: 'hello', kind: 'message', name: 'Hello', x: 0, y: 0, text }] },
    });

  async function signIn(role: Role) {
    const user = await prisma.user.create({ data: { email: `advice-${role.toLowerCase()}-${suffix}-${users.length}@example.test`, name: `${role} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(user.id);
    fake.user = { id: user.id, email: user.email, name: user.name, role, locale: 'en' };
    return fake.user;
  }

  async function talk(id: string, question: string, options: { mode?: AdviceMode; open?: FlowForm | null; files?: string[] } = {}) {
    const chunks = [];
    for await (const chunk of advisor.adviceStream({ id, question, user: fake.user as never, files: options.files ?? [], mode: options.mode ?? 'act', open: options.open ?? null, locale: 'en' })) chunks.push(chunk);
    return chunks;
  }

  async function start(subject: { botId: string | null; flowId: string | null } = { botId, flowId: null }) {
    const made = await actions.startAdviceAction(subject);
    if ('error' in made) throw new Error(made.error);
    return made.id;
  }

  const steps = async (id: string): Promise<AdviceStepView[]> => (await advisor.adviceView(id, fake.user!.id))!.messages.flatMap((item) => item.steps);
  const propose = (...inputs: object[]) => (fake.calls = inputs.map((input) => ({ name: 'propose', input })));
  const apply = async (id: string) => {
    const result = await actions.applyAdviceStepAction(id);
    if ('error' in result) throw new Error(result.error);
    return result.step;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    ({ prisma } = await import('@/services/db/client'));
    actions = await import('@/features/bots/advisor-actions');
    advisor = await import('@/services/bots/advisor');
    state = await import('@/services/bots/advisor-state');
  });

  beforeEach(async () => {
    const user = await signIn('ADMIN');
    Object.assign(fake, { engine: 'api', key: 'sk-ant-test', asked: [], calls: [], results: [], text: 'Here is what I would do.', broken: false, plan: null });
    const { createBot } = await import('@/services/bots/repo');
    const { botFormSchema } = await import('@/core/bots/model');
    const { createFlowsAction } = await import('@/features/bots/flow-actions');
    const bot = await createBot(botFormSchema.parse({ name: `Advice ${suffix} ${bots.length}`, description: 'Helps', purpose: 'support', audience: 'external', enabled: true, config: { persona: 'You help people.' } }), [], user.id, [{ title: 'Delivery', content: 'Two days.' }]);
    botId = bot.id;
    bots.push(botId);
    const made = await createFlowsAction(botId, { source: 'blank', flows: [plain()] });
    if ('error' in made) throw new Error(made.error);
    [flowId] = made.ids;
  });

  afterAll(async () => {
    if (address === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = address;
    if (!prisma) return;
    await prisma.botAdvice.deleteMany({ where: { createdById: { in: users } } });
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    await prisma.bot.deleteMany({ where: { name: { startsWith: `Desk ${suffix}` } } });
    await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('collects the bot as it is, with the flow the way it is open in the editor', async () => {
    const sight = { access: true, channels: true, flows: true, knowledge: true, sources: true };
    const t = createTranslator('en');
    const [stored] = await state.adviceStates([botId], { sight, t });
    expect(stored.bot.knowledge?.map((entry) => entry.title)).toEqual(['Delivery']);
    expect(stored.bot.flows?.[0]).toMatchObject({ id: flowId, version: 0, unsaved: false });
    expect(stored.gaps.map((gap) => gap.key)).toEqual(expect.arrayContaining(['bots.gap.channels', 'bots.gap.flowDraft']));
    const [open] = await state.adviceStates([botId], { sight, t, open: { id: flowId, form: plain('Changed in the editor') } });
    expect(open.bot.flows?.[0].unsaved).toBe(true);
    expect(JSON.stringify(open.bot.flows?.[0].form)).toContain('Changed in the editor');
    const [blind] = await state.adviceStates([botId], { sight: { ...sight, flows: false, channels: false }, t });
    expect(blind.bot.flows).toBeNull();
    expect(blind.gaps.some((gap) => gap.place === 'flows' || gap.place === 'channels')).toBe(false);
  });

  it('answers with the state of the bot and turns the calls of Claude into cards', async () => {
    const id = await start();
    propose({ kind: 'bot.settings', reason: 'People like to be greeted.', settings: { greeting: 'Welcome!' } }, { kind: 'task', reason: '', title: 'Connect a number', text: 'Open the channels.', place: 'channels' });
    const chunks = await talk(id, 'What is missing?');
    expect(chunks.map((chunk) => chunk.kind)).toEqual(expect.arrayContaining(['step', 'done']));
    expect(chunks.filter((chunk) => chunk.kind === 'step')).toHaveLength(2);
    expect(asked().tools).toEqual(expect.arrayContaining(['read_flow', 'read_knowledge', 'propose', 'create_file']));
    expect(asked().tools).not.toContain('read_bot');
    expect(asked().context).toContain('Two days.');
    expect(asked().system).toContain('propose');
    const view = (await advisor.adviceView(id, fake.user!.id))!;
    expect(view.title).toBe('What is missing?');
    expect(view.messages.map((item) => item.role)).toEqual(['user', 'assistant']);
    expect(view.messages[1].steps.map((step) => step.payload.input.kind)).toEqual(['bot.settings', 'task']);
    expect(view.messages[1].steps[0].payload.changes).toEqual([{ field: 'greeting', from: '', to: 'Welcome!' }]);
    expect((await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).config).not.toMatchObject({ greeting: 'Welcome!' });

    fake.calls = [];
    await talk(id, 'And then?');
    expect(JSON.stringify(asked().history)).toContain('What is missing?');
    expect(asked().context).toContain('Connect a number');
  });

  it('refuses what does not fit and tells Claude why', async () => {
    const id = await start();
    propose(
      { kind: 'bot.settings', reason: 'x', settings: { persona: 'You help people.' } },
      { kind: 'bot.settings', reason: 'x', settings: { actions: 'apply' } },
      { kind: 'bot.settings', reason: 'x', settings: { timeZone: 'Mars/Base' } },
      { kind: 'bot.switch', reason: 'x', on: true },
      { kind: 'flow.publish', reason: 'x', flow: 'No such flow' },
      { kind: 'flow.switch', reason: 'x', flow: 'Welcome', on: true },
      { kind: 'knowledge.remove', reason: 'x', title: 'No such entry' },
      { kind: 'knowledge.save', reason: 'x', title: 'Delivery', content: 'Two days.' },
      { kind: 'dance', reason: 'x' },
    );
    await talk(id, 'Go');
    expect(fake.results.every((result) => result.isError)).toBe(true);
    expect(fake.results.map((result) => result.content).join('\n')).toMatch(/already have exactly these values[\s\S]*time zone[\s\S]*already on[\s\S]*Flows: Welcome[\s\S]*never published[\s\S]*no entry called[\s\S]*already says exactly this/);
    expect(await prisma.botAdviceStep.count({ where: { adviceId: id } })).toBe(0);
  });

  it('puts a newer proposal in the place of the one that waits, and shows none twice', async () => {
    const id = await start();
    const first = { kind: 'flow.change', reason: 'Shorter.', flow: 'Welcome', brief: 'Make the text shorter.' };
    propose(first);
    await talk(id, 'Shorter please');
    propose(first, { ...first, brief: 'Make the text shorter and add a picture.' });
    await talk(id, 'With a picture');
    expect(fake.results.slice(1).map((result) => Boolean(result.isError))).toEqual([true, false]);
    const found = await steps(id);
    expect(found.map((step) => [step.status, step.replaced])).toEqual([['dismissed', true], ['open', false]]);
  });

  it('applies settings, knowledge and switches, each once and only when nothing changed in between', async () => {
    const id = await start();
    propose(
      { kind: 'bot.settings', reason: 'x', settings: { greeting: 'Welcome!', tone: 'friendly' } },
      { kind: 'knowledge.save', reason: 'x', title: 'Returns', content: 'Within 14 days.' },
      { kind: 'knowledge.save', reason: 'x', title: 'Delivery', content: 'One day.' },
      { kind: 'bot.switch', reason: 'x', on: false },
      { kind: 'flow.publish', reason: 'x', flow: 'Welcome' },
    );
    await talk(id, 'Do it all');
    const [settings, added, rewritten, off, publish] = await steps(id);
    expect((await apply(settings.id)).status).toBe('done');
    expect((await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).config).toMatchObject({ greeting: 'Welcome!', persona: 'You help people.' });
    expect((await apply(added.id)).status).toBe('done');
    await apply(added.id);
    expect(await prisma.botKnowledge.count({ where: { botId, title: 'Returns' } })).toBe(1);
    await prisma.botKnowledge.updateMany({ where: { botId, title: 'Delivery' }, data: { content: 'Three days.' } });
    expect(await apply(rewritten.id)).toMatchObject({ status: 'failed', error: 'bots.advisor.error.stale' });
    expect((await prisma.botKnowledge.findFirstOrThrow({ where: { botId, title: 'Delivery' } })).content).toBe('Three days.');
    expect((await apply(off.id)).status).toBe('done');
    expect((await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).enabled).toBe(false);
    expect((await apply(publish.id)).status).toBe('done');
    expect(await prisma.botFlow.findUniqueOrThrow({ where: { id: flowId } })).toMatchObject({ enabled: true, version: 1 });
    expect(await prisma.auditEvent.count({ where: { userId: fake.user!.id, kind: 'bots.advice.applied' } })).toBe(4);
  });

  it('refuses settings somebody else has changed since', async () => {
    const id = await start();
    propose({ kind: 'bot.settings', reason: 'x', settings: { persona: 'You sell shoes.' } });
    await talk(id, 'Sell shoes');
    const [step] = await steps(id);
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    await prisma.bot.update({ where: { id: botId }, data: { config: { ...(bot.config as object), persona: 'You sell hats.' } } });
    expect(await apply(step.id)).toMatchObject({ status: 'failed', error: 'bots.advisor.error.stale' });
    expect((await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).config).toMatchObject({ persona: 'You sell hats.' });
  });

  it('only explains when asked to, whichever engine answers', async () => {
    const id = await start();
    await talk(id, 'Explain', { mode: 'explain' });
    expect(asked().tools).not.toContain('propose');
    fake.engine = 'claude-code';
    const cli = await start();
    fake.text = 'Turn it off.\n\n```wizmoni-action\n{"kind": "bot.switch", "reason": "Nobody writes.", "on": false}\n```';
    await talk(cli, 'Explain', { mode: 'explain' });
    expect(await steps(cli)).toEqual([]);
    await talk(cli, 'Now act');
    expect(asked()).toMatchObject({ engine: 'cli', tools: [] });
    expect(asked().context).toContain('complete definition');
    const [step] = await steps(cli);
    expect(step.payload.input).toMatchObject({ kind: 'bot.switch', on: false });
    const view = (await advisor.adviceView(cli, fake.user!.id))!;
    expect(view.messages.at(-1)?.content).toBe('Turn it off.');
  });

  it('keeps what was written when the answer breaks off, and says so without a key', async () => {
    const id = await start();
    fake.broken = true;
    propose({ kind: 'bot.switch', reason: 'x', on: false });
    const chunks = await talk(id, 'Try');
    expect(chunks.at(-1)).toMatchObject({ kind: 'error', message: 'overloaded' });
    const view = (await advisor.adviceView(id, fake.user!.id))!;
    expect(view.messages[1]).toMatchObject({ role: 'assistant', content: fake.text });
    expect(view.messages[1].steps).toHaveLength(1);
    fake.key = null;
    expect(await talk(id, 'Again')).toEqual([{ kind: 'error', message: 'bots.design.error.noKey' }]);
    expect((await advisor.adviceView(id, fake.user!.id))!.messages).toHaveLength(2);
  });

  it('lets nobody else read, continue, apply or delete a conversation', async () => {
    const id = await start();
    propose({ kind: 'bot.switch', reason: 'x', on: false });
    await talk(id, 'Mine');
    const [step] = await steps(id);
    const mine = fake.user;
    await signIn('ADMIN');
    expect(await actions.adviceAction(id)).toBeNull();
    expect((await actions.listAdviceAction({ botId, flowId: null }, null)).items).toEqual([]);
    expect(await talk(id, 'Theirs')).toEqual([{ kind: 'error', message: 'bots.advisor.error.missing' }]);
    expect(await actions.applyAdviceStepAction(step.id)).toEqual({ error: 'bots.advisor.error.missing' });
    expect(await actions.decideAdviceStepAction(step.id, 'dismissed')).toEqual({ error: 'bots.advisor.error.missing' });
    expect(await actions.deleteAdviceAction(id)).toEqual({ error: 'bots.advisor.error.missing' });
    await signIn('VIEWER');
    await expect(actions.startAdviceAction({ botId, flowId: null })).rejects.toThrow();
    fake.user = mine;
    expect((await actions.listAdviceAction({ botId, flowId: null }, null)).items).toMatchObject([{ id, title: 'Mine', messages: 2, waiting: 1 }]);
    expect(await actions.deleteAdviceAction(id)).toEqual({ ok: 'bots.advisor.deleted' });
    expect(await prisma.botAdviceStep.count({ where: { id: step.id } })).toBe(0);
  });

  it('talks about every bot at once and needs the name of the one it changes', async () => {
    const id = await start({ botId: null, flowId: null });
    const { name } = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    propose({ kind: 'bot.switch', reason: 'x', bot: 'Nobody', on: false }, { kind: 'bot.switch', reason: 'x', bot: name, on: false }, { kind: 'bot.create', reason: 'x', name: `Desk ${suffix}`, brief: 'A bot for the front desk that takes appointments.' });
    fake.calls.push({ name: 'read_bot', input: { bot: name } });
    await talk(id, 'Which bots do I have?');
    expect(asked().context).toContain(name);
    expect(fake.results.map((result) => Boolean(result.isError))).toEqual([true, false, false, false]);
    expect(fake.results.at(-1)?.content).toContain('Two days.');
    const [, create] = await steps(id);
    expect(create.payload).toMatchObject({ bot: null, input: { kind: 'bot.create' } });
    expect(await actions.decideAdviceStepAction(create.id, 'done', [{ id: 'new', name: 'Desk' }])).toMatchObject({ step: { status: 'done', made: [{ id: 'new', name: 'Desk' }] } });
  });

  it('designs a proposed change from the conversation and keeps the result until the flow changes', async () => {
    const id = await start({ botId, flowId });
    propose({ kind: 'flow.change', reason: 'x', flow: flowId, brief: 'Greet people by name.' });
    await talk(id, 'Our customers love their names', { open: plain('Hello from the editor') });
    expect(asked().context).toContain('Hello from the editor');
    const [step] = await steps(id);
    expect(step.prepared).toBe(false);
    const before = await actions.openAdviceFlowAction(step.id, null);
    if ('error' in before) throw new Error(before.error);
    expect(before).toMatchObject({ design: null, stale: false, brief: 'Greet people by name.', flow: { id: flowId } });

    fake.plan = { summary: 'Greets by name.', questions: [], outside: 'keep', remove: [], flows: [{ ...blankPlan(flowId), name: 'Welcome', start: 'hi', words: ['hi'], messages: [message('hi', 'Hello {{contact_name}}!')] }] };
    const designed = await actions.designAdviceFlowAction(step.id, { prompt: 'Greet people by name.', open: null });
    if (!('flows' in designed)) throw new Error(JSON.stringify(designed));
    expect(designed.flows[0].id).toBe(flowId);
    expect(asked().context).toContain('Greet people by name.');
    expect(asked().context).toContain('Our customers love their names');
    const ready = await actions.openAdviceFlowAction(step.id, null);
    expect(ready).toMatchObject({ stale: false, earlier: ['Greet people by name.'], design: { summary: 'Greets by name.' } });
    expect((await steps(id))[0].prepared).toBe(true);
    const { flowById, saveFlow } = await import('@/services/bots/flows');
    const record = (await flowById(botId, flowId))!;
    expect(JSON.stringify(record.definition)).toContain('Hello!');
    await saveFlow(botId, flowId, plain('Something else'), record.revision);
    expect(await actions.openAdviceFlowAction(step.id, null)).toMatchObject({ stale: true, design: null });
  });

  it('removes the conversations about a bot with the bot', async () => {
    const id = await start();
    await talk(id, 'Hello');
    await prisma.bot.delete({ where: { id: botId } });
    expect(await prisma.botAdvice.count({ where: { id } })).toBe(0);
  });
});
