import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SettingsModule from '@/services/settings/settings';
import type { ChatChunk, ChatTools, HistoryTurn } from '@/services/claude/engines';
import type { SlackClient } from '@/services/slack/api';
import type { SlackBotContext } from '@/features/bots/slack/handle';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

interface Call {
  system: string;
  context: string;
  question: string;
  history: HistoryTurn[];
  tools: string[];
  results: { name: string; content: string; isError?: boolean }[];
}

const fake = vi.hoisted(() => ({ calls: [] as Call[], plan: [] as { name: string; input: Record<string, unknown> }[], reply: 'Orders look **fine**.' }));

vi.mock('@/services/settings/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsModule>()),
  anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })),
}));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (input: { system?: string; context: string; question: string; history: HistoryTurn[]; tools?: ChatTools }): AsyncGenerator<ChatChunk> {
    const call: Call = { system: input.system ?? '', context: input.context, question: input.question, history: input.history, tools: (input.tools?.definitions ?? []).map((tool) => tool.name), results: [] };
    fake.calls.push(call);
    for (const step of fake.plan) {
      const result = input.tools ? await input.tools.run(step.name, step.input) : { content: 'no tools', isError: true };
      call.results.push({ name: step.name, content: result.content, isError: result.isError });
      if (result.action) yield { kind: 'action', action: result.action };
    }
    yield { kind: 'delta', text: fake.reply };
    yield { kind: 'done', text: fake.reply, meta: { model: 'claude-test', inputTokens: 10, outputTokens: 5 } };
  },
}));

type Post = { kind: 'post' | 'update' | 'ephemeral'; channel: string; ts?: string; threadTs?: string | null; text: string; blocks?: object[]; user?: string };

function fakeClient(emails: Record<string, string | null>) {
  const posts: Post[] = [];
  let counter = 0;
  const client: SlackClient = {
    postMessage: async (input) => {
      counter += 1;
      const ts = `100.${counter}`;
      posts.push({ kind: 'post', ...input, ts });
      return { ts };
    },
    updateMessage: async (input) => {
      posts.push({ kind: 'update', ...input });
    },
    postEphemeral: async (input) => {
      posts.push({ kind: 'ephemeral', ...input });
    },
    userEmail: async (user) => ({ email: emails[user] ?? null, deleted: false, bot: false }),
    file: async () => Buffer.alloc(0),
  };
  return { client, posts };
}

describe.skipIf(!url)('slack bots on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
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
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  async function makeBot(input: { name: string; audience: 'internal' | 'external'; config: Record<string, unknown>; grants: { projectId: string; scopes: string[]; resources?: string[] }[]; settings: Record<string, unknown>; actorId: string }) {
    const { botFormSchema, grantsSchema } = await import('@/core/bots/model');
    const { slackStoredSchema } = await import('@/core/slack/model');
    const { createBot } = await import('@/services/bots/repo');
    const { saveChannel } = await import('@/services/bots/channels');
    const bot = await createBot(botFormSchema.parse({ name: input.name, audience: input.audience, config: input.config }), grantsSchema.parse(input.grants), input.actorId);
    bots.push(bot.id);
    const settings = slackStoredSchema.parse({ ...input.settings, teamId: `T-${suffix}`, teamName: 'Team', botUserId: 'UBOT' });
    const channel = await saveChannel({ id: null, botId: bot.id, provider: 'slack', enabled: true, config: settings, secret: { botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef' }, externalId: `T-${suffix}:${bot.id}` });
    return { bot, channel, settings };
  }

  it('answers linked people by its own name, logs the thread and lets operators decide its proposals', async () => {
    const { handleSlackAction, handleSlackMessage, forgetSlackIdentities } = await import('@/features/bots/slack/handle');
    const { APPLY_ACTION, REJECT_ACTION } = await import('@/core/slack/events');
    forgetSlackIdentities();
    fake.calls.length = 0;

    const project = await prisma.project.create({ data: { slug: `sb-${suffix}`, name: `Shop ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `sbo-${suffix}`, name: `Other ${suffix}` } });
    projects.push(project.id, other.id);
    const make = async (name: string, role: 'DEVELOPER' | 'VIEWER') => {
      const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
      users.push(created.id);
      return created;
    };
    const operator = await make('sb-op', 'DEVELOPER');
    const viewer = await make('sb-viewer', 'VIEWER');
    await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', config: { url: 'https://orders.example.test' } } });

    const { bot, channel, settings } = await makeBot({
      name: `Wizard ${suffix}`,
      audience: 'internal',
      config: { actions: 'apply', contactDailyMessages: 4 },
      grants: [
        { projectId: project.id, scopes: ['findings', 'incidents', 'logs'] },
        { projectId: other.id, scopes: ['status'] },
      ],
      settings: { channelProjects: { C0SHOP: project.id } },
      actorId: operator.id,
    });
    const { client, posts } = fakeClient({ UOP: operator.email.toUpperCase(), UVIEW: viewer.email, UNONE: 'nobody@example.test' });
    const ctx: SlackBotContext = { channelId: channel.id, botId: bot.id, settings, client };
    const message = (over: Record<string, unknown>) => ({ kind: 'message' as const, eventId: `e-${Math.random()}`, channel: 'C0SHOP', channelType: 'channel' as const, user: 'UOP', text: 'why is it slow?', ts: '1.0', threadTs: null, mention: true, ...over });

    await handleSlackMessage(ctx, message({ user: 'UNONE' }));
    expect(posts.at(-1)).toMatchObject({ kind: 'post', threadTs: '1.0', text: expect.stringContaining('could not match') });
    expect(fake.calls).toHaveLength(0);

    await handleSlackMessage(ctx, message({ channel: 'C0ELSE', ts: '2.0', text: 'anything broken?' }));
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].context).not.toContain('This conversation is about');
    expect(fake.calls[0].context).not.toContain('<project_snapshot>');

    fake.plan = [{ name: 'propose_change', input: { project: project.slug, kind: 'rule.update', reason: 'quiet nights', rule: 'api.latency.high', params: { minRequests: 300 } } }];
    await handleSlackMessage(ctx, message({}));
    fake.plan = [];
    const asked = fake.calls[1];
    expect(asked.system.startsWith(`You are Wizard ${suffix}.`)).toBe(true);
    expect(asked.system).toContain('Never call yourself Claude');
    expect(asked.question).toBe('why is it slow?');
    expect(asked.context).toContain(`This conversation is about the project with the slug ${project.slug}`);
    expect(asked.context).toContain('<project_snapshot>');
    expect(asked.context).toContain(`Asked by: ${operator.name} (a signed-in member of the team)`);
    expect(asked.context).toContain('Resources you can see: orders-api (api).');
    expect(asked.tools.sort()).toEqual(['get_incident', 'get_public_status', 'get_status_page', 'list_findings', 'list_incidents', 'list_rules', 'propose_change', 'search_logs']);
    expect(asked.results[0].isError).toBeFalsy();

    const conversation = await prisma.botConversation.findFirstOrThrow({ where: { botId: bot.id, externalKey: 'C0SHOP:1.0' }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    expect(conversation).toMatchObject({ provider: 'slack', projectId: project.id, contactName: operator.name, userId: operator.id, status: 'open', messageCount: 2 });
    expect(conversation.messages.map((item) => [item.role, item.author])).toEqual([
      ['user', operator.name],
      ['bot', bot.name],
    ]);
    expect(conversation.messages[1].meta).toMatchObject({ model: 'claude-test', inputTokens: 10, tools: [{ tool: 'propose_change', project: project.slug, ok: true }] });
    const answer = posts.find((post) => post.kind === 'update' && JSON.stringify(post.blocks).includes(project.name));
    expect(answer?.text).toContain('Orders look *fine*');
    expect(JSON.stringify(answer?.blocks)).toContain(`${bot.name} · ${project.name}`);
    const card = posts.filter((post) => post.kind === 'post').at(-1);
    expect(JSON.stringify(card?.blocks)).toContain(APPLY_ACTION);
    const link = await prisma.botSession.findFirstOrThrow({ where: { conversationId: conversation.id, projectId: project.id } });
    const pending = await prisma.assistantAction.findFirstOrThrow({ where: { sessionId: link.sessionId } });
    expect(pending.status).toBe('PENDING');

    await handleSlackMessage(ctx, message({ ts: '1.5', threadTs: '1.0', mention: false, text: 'and now?' }));
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[2].history.map((turn) => turn.role)).toEqual(['user', 'assistant']);
    expect(fake.calls[2].history[0].content).toBe(`${operator.name}: why is it slow?`);

    fake.plan = [
      { name: 'search_logs', input: { project: project.slug, resource: 'orders-api', query: 'error' } },
      { name: 'get_public_status', input: { project: 'not-mine' } },
    ];
    await handleSlackMessage(ctx, message({ channel: 'D-VIEW', channelType: 'im', user: 'UVIEW', ts: '5.0', mention: false, text: 'show api errors' }));
    fake.plan = [];
    const viewed = fake.calls[3];
    expect(viewed.tools).not.toContain('search_logs');
    expect(viewed.tools).not.toContain('propose_change');
    expect(viewed.results.map((result) => [result.isError, result.content])).toEqual([
      [true, 'The tool search_logs is not available to you.'],
      [true, `You cannot read a project called "not-mine". Projects you can read: ${other.slug}, ${project.slug}.`],
    ]);

    const press = (user: string, actionId: typeof APPLY_ACTION | typeof REJECT_ACTION) => handleSlackAction(ctx, { kind: 'action', actionId, value: pending.id, user, channel: 'C0SHOP', messageTs: card?.ts ?? '' });
    await press('UVIEW', APPLY_ACTION);
    expect(posts.at(-1)).toMatchObject({ kind: 'ephemeral', user: 'UVIEW', text: expect.stringContaining('operate role') });
    expect((await prisma.assistantAction.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PENDING');

    await press('UOP', REJECT_ACTION);
    expect(await prisma.assistantAction.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: 'REJECTED', decidedById: operator.id });
    const updated = posts.at(-1);
    expect(updated).toMatchObject({ kind: 'update', ts: card?.ts });
    expect(JSON.stringify(updated?.blocks)).not.toContain(APPLY_ACTION);
    expect(JSON.stringify(updated?.blocks)).toContain(`Decided by ${operator.name} in Slack`);
    expect(await prisma.auditEvent.count({ where: { kind: 'bots.action.decided', userId: operator.id } })).toBe(1);
    const note = await prisma.botMessage.findFirstOrThrow({ where: { conversationId: conversation.id, role: 'note' } });
    expect(note.meta).toMatchObject({ event: 'action', decision: 'reject' });

    await handleSlackMessage(ctx, message({ ts: '3.0', text: 'third' }));
    expect(fake.calls).toHaveLength(5);
    await handleSlackMessage(ctx, message({ ts: '4.0', text: 'fourth' }));
    expect(fake.calls).toHaveLength(5);
    expect(posts.at(-1)?.text).toContain('daily message limit');
  });

  it('hands a customer to the team, logs what they write meanwhile and answers again once handed back', async () => {
    const { handleSlackMessage, forgetSlackIdentities } = await import('@/features/bots/slack/handle');
    const { setConversationStatus } = await import('@/services/bots/conversations');
    forgetSlackIdentities();
    fake.calls.length = 0;
    const project = await prisma.project.findUniqueOrThrow({ where: { slug: `sb-${suffix}` } });
    const operator = await prisma.user.findFirstOrThrow({ where: { email: `sb-op-${suffix}@example.test` } });
    const { bot, channel, settings } = await makeBot({
      name: `Help ${suffix}`,
      audience: 'external',
      config: { language: 'en', unknownPolicy: 'handoff', handoffMessage: 'A colleague will reply here soon.' },
      grants: [{ projectId: project.id, scopes: ['status'] }],
      settings: { askers: 'anyone', allowDms: true },
      actorId: operator.id,
    });
    const { client, posts } = fakeClient({});
    const ctx: SlackBotContext = { channelId: channel.id, botId: bot.id, settings, client };
    const dm = (over: Record<string, unknown>) => ({ kind: 'message' as const, eventId: `g-${Math.random()}`, channel: 'D-GUEST', channelType: 'im' as const, user: 'UGUEST', text: 'is the shop down?', ts: '9.0', threadTs: null, mention: false, ...over });

    fake.plan = [
      { name: 'get_public_status', input: { project: project.slug } },
      { name: 'list_incidents', input: { project: project.slug } },
    ];
    await handleSlackMessage(ctx, dm({}));
    fake.plan = [];
    const first = fake.calls[0];
    expect(first.system).toContain('You talk with customers and other people outside the team.');
    expect(first.system).toContain('A colleague will reply here soon.');
    expect(first.tools.sort()).toEqual(['get_public_status', 'hand_off']);
    expect(first.context).toContain('Do not include links to internal pages');
    expect(first.context).toContain('Asked by: @UGUEST');
    expect(first.context).not.toContain('signed-in member');
    expect(first.context).not.toContain('<project_snapshot>');
    expect(first.context).not.toContain('orders-api');
    expect(first.results[0].isError).toBeFalsy();
    expect(JSON.parse(first.results[0].content)).toMatchObject({ exists: false });
    expect(first.results[1]).toMatchObject({ isError: true, content: 'The tool list_incidents is not available to you.' });
    const reply = posts.find((post) => post.kind === 'update');
    expect(JSON.stringify(reply?.blocks)).not.toContain('http');

    fake.plan = [{ name: 'hand_off', input: { reason: 'wants a refund' } }];
    fake.reply = 'Let me get someone.';
    await handleSlackMessage(ctx, dm({ ts: '9.1', threadTs: '9.0', text: 'I want my money back' }));
    fake.plan = [];
    fake.reply = 'Orders look **fine**.';
    expect(posts.at(-1)).toMatchObject({ kind: 'update', text: expect.stringContaining('A colleague will reply here soon.') });
    const conversation = await prisma.botConversation.findFirstOrThrow({ where: { botId: bot.id } });
    expect(conversation.status).toBe('handoff');
    expect(await prisma.botMessage.findFirst({ where: { conversationId: conversation.id, role: 'note' } })).toMatchObject({ text: 'wants a refund', meta: { event: 'handoff' } });

    const before = posts.length;
    await handleSlackMessage(ctx, dm({ ts: '9.2', threadTs: '9.0', text: 'hello?' }));
    await handleSlackMessage(ctx, dm({ ts: '9.2', threadTs: '9.0', text: 'hello?' }));
    expect(fake.calls).toHaveLength(2);
    expect(posts).toHaveLength(before);
    const waiting = await prisma.botConversation.findUniqueOrThrow({ where: { id: conversation.id }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    expect(waiting.messages.filter((item) => item.role === 'user').map((item) => item.text)).toEqual(['is the shop down?', 'I want my money back', 'hello?']);

    await setConversationStatus(conversation.id, 'closed');
    await handleSlackMessage(ctx, dm({ ts: '9.3', threadTs: '9.0', text: 'thanks, all good now' }));
    expect(fake.calls).toHaveLength(3);
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: conversation.id } })).status).toBe('open');
  });

  it('keeps members to what their role shows and sees role changes at once', async () => {
    const { handleSlackMessage, forgetSlackIdentities } = await import('@/features/bots/slack/handle');
    forgetSlackIdentities();
    fake.calls.length = 0;
    const project = await prisma.project.findUniqueOrThrow({ where: { slug: `sb-${suffix}` } });
    const operator = await prisma.user.findFirstOrThrow({ where: { email: `sb-op-${suffix}@example.test` } });
    const viewer = await prisma.user.findFirstOrThrow({ where: { email: `sb-viewer-${suffix}@example.test` } });
    const { bot, channel, settings } = await makeBot({
      name: `Logs ${suffix}`,
      audience: 'internal',
      config: { actions: 'propose' },
      grants: [{ projectId: project.id, scopes: ['logs'] }],
      settings: { userIds: [operator.id, viewer.id] },
      actorId: operator.id,
    });
    const { client, posts } = fakeClient({ UOP: operator.email, UVIEW: viewer.email });
    const ctx: SlackBotContext = { channelId: channel.id, botId: bot.id, settings, client };
    const dm = (user: string, ts: string) => ({ kind: 'message' as const, eventId: `l-${ts}`, channel: `D-${user}`, channelType: 'im' as const, user, text: 'show api errors', ts, threadTs: null, mention: false });

    await handleSlackMessage(ctx, dm('UOP', '8.0'));
    expect(fake.calls[0].tools.sort()).toEqual(['propose_change', 'search_logs']);

    await handleSlackMessage(ctx, dm('UVIEW', '8.1'));
    expect(fake.calls).toHaveLength(1);
    expect(posts.at(-1)?.text).toBe(`Your role does not include any project ${bot.name} can read.`);

    await prisma.user.update({ where: { id: viewer.id }, data: { role: 'DEVELOPER' } });
    await handleSlackMessage(ctx, dm('UVIEW', '8.2'));
    expect(fake.calls[1].tools.sort()).toEqual(['propose_change', 'search_logs']);

    await prisma.user.update({ where: { id: viewer.id }, data: { role: 'VIEWER', disabled: true } });
    forgetSlackIdentities();
    await handleSlackMessage(ctx, dm('UVIEW', '8.3'));
    expect(fake.calls).toHaveLength(2);
    expect(posts.at(-1)?.text).toContain('could not match');
    await prisma.user.update({ where: { id: viewer.id }, data: { disabled: false } });

    await prisma.bot.update({ where: { id: bot.id }, data: { enabled: false } });
    const quiet = posts.length;
    await handleSlackMessage(ctx, dm('UOP', '8.4'));
    expect(posts).toHaveLength(quiet);
  });

  it('leaves out of the live context what the bot may not read', async () => {
    const { buildContext } = await import('@/services/claude/context');
    const project = await prisma.project.findUniqueOrThrow({ where: { slug: `sb-${suffix}` } });
    const full = JSON.parse(await buildContext({ projectId: project.id }));
    const scoped = JSON.parse(await buildContext({ projectId: project.id, scopes: new Set(['incidents']) }));
    expect(full).toHaveProperty('openFindings');
    expect(scoped).not.toHaveProperty('openFindings');
    expect(scoped).not.toHaveProperty('relations');
    expect(scoped).not.toHaveProperty('recentFlowRuns');
    expect(scoped).not.toHaveProperty('recentBackups');
    expect(scoped.resources).toEqual([{ name: 'orders-api', kind: 'api', status: full.resources[0].status }]);
    expect(Object.keys(full.resources[0]).length).toBeGreaterThan(3);
    expect(scoped.wizmoni).not.toHaveProperty('statusPage');
    expect(scoped.wizmoni).toHaveProperty('openIncidents');
  });
});
