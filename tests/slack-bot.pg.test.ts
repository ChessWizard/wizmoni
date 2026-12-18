import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as ChatModule from '@/services/claude/chat';
import type { AssistantScope } from '@/core/slack/model';
import type { ChatChunk } from '@/services/claude/engines';
import type { SlackClient } from '@/services/slack/api';
import type { BotContext } from '@/features/slack/handle';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const chat = vi.hoisted(() => ({ calls: [] as { sessionId: string; question: string; userId: string; scope: AssistantScope | undefined }[], propose: true }));

vi.mock('@/services/claude/chat', async (importOriginal) => {
  const original = await importOriginal<typeof ChatModule>();
  return {
    ...original,
    replyStream: async function* (sessionId: string, question: string, userId: string, options: { scope?: AssistantScope } = {}): AsyncGenerator<ChatChunk> {
      chat.calls.push({ sessionId, question, userId, scope: options.scope });
      const { prisma } = await import('@/services/db/client');
      const { consoleTools } = await import('@/services/claude/console-tools');
      const session = await prisma.chatSession.findUniqueOrThrow({ where: { id: sessionId }, include: { project: true } });
      yield { kind: 'delta', text: '## Orders\nLatency is **high**, see [incident](/p/x/incidents/1).' };
      if (chat.propose) {
        const result = await consoleTools(session.project, sessionId, userId).run('propose_change', { kind: 'rule.update', reason: 'quiet nights', rule: 'api.latency.high', params: { minRequests: 300 } });
        if (result.action) yield { kind: 'action', action: result.action };
      }
      yield { kind: 'done', text: '## Orders\nLatency is **high**, see [incident](/p/x/incidents/1).', meta: {} };
    },
  };
});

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
  };
  return { client, posts };
}

describe.skipIf(!url)('slack bot answers on PostgreSQL', () => {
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
    if (bots.length) await prisma.slackBot.deleteMany({ where: { id: { in: bots } } });
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  it('answers linked people in threads, keeps the conversation, and applies proposals with the presser’s own rights', async () => {
    const { handleAction, handleMessage, forgetSlackIdentities } = await import('@/features/slack/handle');
    const { saveBot } = await import('@/services/slack/bots');
    const { slackConfigSchema } = await import('@/core/slack/model');
    const { APPLY_ACTION, REJECT_ACTION } = await import('@/core/slack/events');
    forgetSlackIdentities();

    const project = await prisma.project.create({ data: { slug: `sb-${suffix}`, name: `Shop ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `sbo-${suffix}`, name: `Other ${suffix}` } });
    projects.push(project.id, other.id);
    const make = async (name: string, role: 'OPERATOR' | 'VIEWER') => {
      const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', role } });
      users.push(created.id);
      return created;
    };
    const operator = await make('sb-op', 'OPERATOR');
    const viewer = await make('sb-viewer', 'VIEWER');
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', config: { url: 'https://orders.example.test' } } });
    expect(api.id).toBeTruthy();

    const config = slackConfigSchema.parse({ projectIds: [project.id, other.id], channelProjects: { C0SHOP: project.id }, access: 'apply', scopes: ['findings', 'incidents'], userDailyMessages: 3 });
    const saved = await saveBot({ id: null, name: `ops-${suffix}`, enabled: true, config, botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef', identity: { teamId: 'T1', teamName: 'Team', botUserId: 'UBOT' }, actorId: operator.id });
    bots.push(saved.id);
    const { client, posts } = fakeClient({ UOP: operator.email.toUpperCase(), UVIEW: viewer.email, UNONE: 'nobody@example.test' });
    const bot: BotContext = { id: saved.id, name: saved.name, config, botUserId: 'UBOT', client };
    const message = (over: Record<string, unknown>) => ({ kind: 'message' as const, eventId: `e-${Math.random()}`, channel: 'C0SHOP', channelType: 'channel' as const, user: 'UOP', text: 'why is it slow?', ts: '1.0', threadTs: null, mention: true, ...over });

    await handleMessage(bot, message({ user: 'UNONE' }));
    expect(posts.at(-1)).toMatchObject({ kind: 'post', threadTs: '1.0', text: expect.stringContaining('could not match') });

    await handleMessage(bot, message({ channel: 'C0ELSE', ts: '2.0' }));
    expect(posts.at(-1)?.text).toContain('Which project?');
    expect(chat.calls).toHaveLength(0);

    await handleMessage(bot, message({}));
    expect(chat.calls).toHaveLength(1);
    expect(chat.calls[0]).toMatchObject({ question: 'why is it slow?', userId: operator.id });
    expect([...(chat.calls[0].scope?.scopes ?? [])]).toEqual(['findings', 'incidents']);
    expect(chat.calls[0].scope?.propose).toBe(true);
    const thread = await prisma.slackThread.findFirstOrThrow({ where: { botId: saved.id, channelId: 'C0SHOP', threadTs: '1.0' } });
    expect(thread.projectId).toBe(project.id);
    const answer = posts.find((post) => post.kind === 'update');
    expect(JSON.stringify(answer?.blocks)).toContain('*Orders*');
    expect(answer?.text).toContain('Latency is *high*');
    const card = posts.filter((post) => post.kind === 'post').at(-1);
    expect(JSON.stringify(card?.blocks)).toContain(APPLY_ACTION);
    const pending = await prisma.assistantAction.findFirstOrThrow({ where: { sessionId: thread.sessionId } });
    expect(pending.status).toBe('PENDING');

    await handleMessage(bot, message({ ts: '1.5', threadTs: '1.0', mention: false, text: 'and now?' }));
    expect(chat.calls).toHaveLength(2);
    expect(chat.calls[1].sessionId).toBe(thread.sessionId);

    await handleMessage(bot, message({ ts: '1.6', threadTs: '1.0', mention: false, text: 'nobody mentioned me' , channel: 'C0OTHER' }));
    expect(chat.calls).toHaveLength(2);

    const press = (user: string, actionId: typeof APPLY_ACTION | typeof REJECT_ACTION) => handleAction(bot, { kind: 'action', actionId, value: pending.id, user, channel: 'C0SHOP', messageTs: card?.ts ?? '' });
    await press('UVIEW', APPLY_ACTION);
    expect(posts.at(-1)).toMatchObject({ kind: 'ephemeral', user: 'UVIEW', text: expect.stringContaining('operate role') });
    expect((await prisma.assistantAction.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PENDING');

    await press('UOP', REJECT_ACTION);
    const decided = await prisma.assistantAction.findUniqueOrThrow({ where: { id: pending.id } });
    expect(decided).toMatchObject({ status: 'REJECTED', decidedById: operator.id });
    const updated = posts.at(-1);
    expect(updated).toMatchObject({ kind: 'update', ts: card?.ts });
    expect(JSON.stringify(updated?.blocks)).not.toContain(APPLY_ACTION);
    expect(JSON.stringify(updated?.blocks)).toContain(`Decided by ${operator.name} in Slack`);
    expect(await prisma.auditEvent.count({ where: { kind: 'slack.action.decided', userId: operator.id } })).toBe(1);

    await handleMessage(bot, message({ ts: '3.0', text: 'third' }));
    expect(chat.calls).toHaveLength(3);
    await handleMessage(bot, message({ ts: '4.0', text: 'fourth' }));
    expect(chat.calls).toHaveLength(3);
    expect(posts.at(-1)?.text).toContain('daily message limit');
  });

  it('keeps a read-only bot from proposing and moves a thread to another project on request', async () => {
    const { handleMessage, forgetSlackIdentities } = await import('@/features/slack/handle');
    const { botUsingApp, saveBot } = await import('@/services/slack/bots');
    const { slackConfigSchema } = await import('@/core/slack/model');
    forgetSlackIdentities();
    chat.calls.length = 0;
    chat.propose = false;
    const [project, other] = await Promise.all([prisma.project.findUniqueOrThrow({ where: { slug: `sb-${suffix}` } }), prisma.project.findUniqueOrThrow({ where: { slug: `sbo-${suffix}` } })]);
    const operator = await prisma.user.findFirstOrThrow({ where: { email: `sb-op-${suffix}@example.test` } });
    const config = slackConfigSchema.parse({ projectIds: [project.id, other.id], defaultProjectId: project.id, access: 'read', allowDms: true });
    const saved = await saveBot({ id: null, name: `ro-${suffix}`, enabled: true, config, botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef', identity: null, actorId: operator.id });
    bots.push(saved.id);
    const releaseBot = await saveBot({ id: null, name: `release-${suffix}`, enabled: true, config: { ...config, purpose: 'Release bot' }, botToken: 'xoxb-2222222222-abcdef', appToken: 'xapp-1-A222-333-abcdef', identity: { teamId: `T-${suffix}`, teamName: 'Team', botUserId: `UREL-${suffix}` }, actorId: operator.id });
    bots.push(releaseBot.id);
    expect(releaseBot.config.purpose).toBe('Release bot');
    expect(await botUsingApp({ teamId: `T-${suffix}`, botUserId: `UREL-${suffix}` }, null)).toBe(`release-${suffix}`);
    expect(await botUsingApp({ teamId: `T-${suffix}`, botUserId: `UREL-${suffix}` }, releaseBot.id)).toBeNull();
    expect(await botUsingApp({ teamId: `T-${suffix}`, botUserId: 'UOTHER' }, null)).toBeNull();
    const { client, posts } = fakeClient({ UOP: operator.email });
    const bot: BotContext = { id: saved.id, name: saved.name, config, botUserId: 'UBOT', client };
    const dm = (over: Record<string, unknown>) => ({ kind: 'message' as const, eventId: 'x', channel: 'D1', channelType: 'im' as const, user: 'UOP', text: 'hello', ts: '7.0', threadTs: null, mention: false, ...over });

    await handleMessage(bot, dm({}));
    expect(chat.calls[0].scope?.propose).toBe(false);
    expect(posts.filter((post) => post.kind === 'post')).toHaveLength(1);
    const thread = await prisma.slackThread.findFirstOrThrow({ where: { botId: saved.id } });
    expect(thread.projectId).toBe(project.id);

    await handleMessage(bot, dm({ ts: '7.1', threadTs: '7.0', text: `project sbo-${suffix}` }));
    expect(posts.at(-1)?.text).toBe(`This thread now talks about ${other.name}.`);
    expect((await prisma.slackThread.findUniqueOrThrow({ where: { id: thread.id } })).projectId).toBe(other.id);

    await handleMessage(bot, dm({ ts: '7.2', threadTs: '7.0', text: 'project nope what?' }));
    expect(posts.at(-1)?.text).toContain('I do not know the project nope');

    await handleMessage(bot, dm({ ts: '7.3', threadTs: '7.0', text: 'and here?' }));
    expect(chat.calls).toHaveLength(2);
    expect(chat.calls[1].sessionId).not.toBe(thread.sessionId);
  });

  it('gives log search only to askers who can operate, and sees role changes at once', async () => {
    const { handleMessage, forgetSlackIdentities } = await import('@/features/slack/handle');
    const { saveBot } = await import('@/services/slack/bots');
    const { slackConfigSchema } = await import('@/core/slack/model');
    forgetSlackIdentities();
    chat.calls.length = 0;
    const project = await prisma.project.findUniqueOrThrow({ where: { slug: `sb-${suffix}` } });
    const operator = await prisma.user.findFirstOrThrow({ where: { email: `sb-op-${suffix}@example.test` } });
    const viewer = await prisma.user.findFirstOrThrow({ where: { email: `sb-viewer-${suffix}@example.test` } });
    const config = slackConfigSchema.parse({ projectIds: [project.id], defaultProjectId: project.id, access: 'propose', scopes: ['logs', 'incidents'], allowDms: true });
    const saved = await saveBot({ id: null, name: `logs-${suffix}`, enabled: true, config, botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef', identity: null, actorId: operator.id });
    bots.push(saved.id);
    const { client } = fakeClient({ UOP: operator.email, UVIEW: viewer.email });
    const bot: BotContext = { id: saved.id, name: saved.name, config, botUserId: 'UBOT', client };
    const dm = (user: string, ts: string) => ({ kind: 'message' as const, eventId: `l-${ts}`, channel: `D-${user}`, channelType: 'im' as const, user, text: 'show api errors', ts, threadTs: null, mention: false });

    await handleMessage(bot, dm('UOP', '8.0'));
    expect([...(chat.calls[0].scope?.scopes ?? [])].sort()).toEqual(['incidents', 'logs']);
    expect(chat.calls[0].scope?.propose).toBe(true);

    await handleMessage(bot, dm('UVIEW', '8.1'));
    expect([...(chat.calls[1].scope?.scopes ?? [])]).toEqual(['incidents']);
    expect(chat.calls[1].scope?.propose).toBe(false);

    await prisma.user.update({ where: { id: viewer.id }, data: { role: 'OPERATOR' } });
    await handleMessage(bot, dm('UVIEW', '8.2'));
    expect([...(chat.calls[2].scope?.scopes ?? [])].sort()).toEqual(['incidents', 'logs']);

    await prisma.user.update({ where: { id: viewer.id }, data: { role: 'VIEWER', disabled: true } });
    await handleMessage(bot, dm('UVIEW', '8.3'));
    expect(chat.calls).toHaveLength(3);
    await prisma.user.update({ where: { id: viewer.id }, data: { disabled: false } });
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
