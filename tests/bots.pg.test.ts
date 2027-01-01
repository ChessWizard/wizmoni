import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('bots on PostgreSQL', () => {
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
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  async function owner() {
    const existing = await prisma.user.findFirst({ where: { email: `bots-owner-${suffix}@example.test` } });
    if (existing) return existing;
    const created = await prisma.user.create({ data: { email: `bots-owner-${suffix}@example.test`, name: `Owner ${suffix}`, passwordHash: 'x', allProjects: true, role: 'OWNER' } });
    users.push(created.id);
    return created;
  }

  it('creates, copies and removes bots with their access, knowledge and channels', async () => {
    const { ROLE_SCOPES, botFormSchema, grantsSchema } = await import('@/core/bots/model');
    const { slackSecretSchema } = await import('@/core/slack/model');
    const repo = await import('@/services/bots/repo');
    const { channelSecret, channelTaken, saveChannel } = await import('@/services/bots/channels');
    const actor = await owner();
    const project = await prisma.project.create({ data: { slug: `bt-${suffix}`, name: `Bots ${suffix}` } });
    projects.push(project.id);

    const bot = await repo.createBot(botFormSchema.parse({ name: `Wizard ${suffix}`, purpose: 'team', config: { persona: 'Be brief.' } }), grantsSchema.parse([{ projectId: project.id, scopes: [...ROLE_SCOPES.engineer].reverse() }]), actor.id);
    bots.push(bot.id);
    expect(bot).toMatchObject({ name: `Wizard ${suffix}`, purpose: 'team', audience: 'internal', enabled: true, config: { persona: 'Be brief.', actions: 'none' } });
    expect(await repo.botNameTaken(`WIZARD ${suffix.toUpperCase()}`, null)).toBe(true);
    expect(await repo.botNameTaken(`Wizard ${suffix}`, bot.id)).toBe(false);
    const [grant] = await repo.botGrants(bot.id);
    expect(grant).toMatchObject({ projectId: project.id, slug: project.slug, name: project.name, role: 'engineer', scopes: [...ROLE_SCOPES.engineer], resources: [] });

    const hours = await repo.saveKnowledge(bot.id, null, { title: 'Hours', content: 'Weekdays 9 to 6.' });
    const refunds = await repo.saveKnowledge(bot.id, null, { title: 'Refunds', content: 'Within 14 days.', enabled: false });
    await repo.moveKnowledge(bot.id, refunds.id, -1);
    await repo.moveKnowledge(bot.id, refunds.id, -1);
    expect((await repo.botKnowledge(bot.id)).map((entry) => entry.title)).toEqual(['Refunds', 'Hours']);
    expect((await repo.botKnowledge(bot.id, true)).map((entry) => entry.id)).toEqual([hours.id]);
    await expect(repo.saveKnowledge(bot.id, 'missing', { title: 'x', content: 'y' })).rejects.toThrow('bots.error.knowledgeMissing');

    const copy = await repo.duplicateBot(bot.id, `Wizard copy ${suffix}`, actor.id);
    bots.push(copy.id);
    expect(copy).toMatchObject({ enabled: false, purpose: 'team', config: { persona: 'Be brief.' } });
    expect((await repo.botGrants(copy.id)).map((item) => item.role)).toEqual(['engineer']);
    expect((await repo.botKnowledge(copy.id)).map((entry) => [entry.title, entry.enabled])).toEqual([
      ['Refunds', false],
      ['Hours', true],
    ]);

    const secret = { botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef' };
    const channel = await saveChannel({ id: null, botId: bot.id, provider: 'slack', enabled: true, config: { teamId: 'T1' }, secret, externalId: `T-${suffix}:U1` });
    expect(channel.secret).not.toContain('xoxb');
    expect(channelSecret(channel, slackSecretSchema)).toEqual(secret);
    expect(await channelTaken('slack', `T-${suffix}:U1`, null)).toBe(bot.name);
    expect(await channelTaken('slack', `T-${suffix}:U1`, channel.id)).toBeNull();
    await expect(saveChannel({ id: channel.id, botId: copy.id, provider: 'slack', enabled: true, config: {}, secret, externalId: null })).rejects.toThrow('bots.error.channelMissing');

    const summary = (await repo.listBotSummaries()).find((item) => item.id === bot.id);
    expect(summary).toMatchObject({ projects: 1, knowledge: 2, conversations: { count: 0, about: false }, handoffs: { count: 0, about: false }, channels: [{ id: channel.id, provider: 'slack', enabled: true, status: 'idle' }] });

    await repo.deleteBot(bot.id);
    expect(await prisma.botChannel.count({ where: { botId: bot.id } })).toBe(0);
    expect(await prisma.botGrant.count({ where: { botId: bot.id } })).toBe(0);
    expect(await prisma.botKnowledge.count({ where: { botId: copy.id } })).toBe(2);
  });

  it('keeps a bot with a resource filter to the resources it may see', async () => {
    const { effectiveAccess } = await import('@/core/bots/model');
    const { botTools } = await import('@/services/bots/tools');
    const project = await prisma.project.create({ data: { slug: `btr-${suffix}`, name: `Filtered ${suffix}` } });
    projects.push(project.id);
    const orders = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', config: { url: 'https://orders.example.test' } } });
    const billing = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'billing-api', config: { url: 'https://billing.example.test' } } });
    const finding = (resourceId: string | null, key: string) => prisma.finding.create({ data: { projectId: project.id, resourceId, ruleKey: 'api.latency.high', fingerprint: key, subject: key, severity: 'WARN', params: {}, evidence: {} } });
    const [onOrders, onBilling] = [await finding(orders.id, 'orders'), await finding(billing.id, 'billing')];
    await finding(null, 'project');
    const first = await prisma.incident.create({ data: { projectId: project.id, number: 1, title: 'Orders slow', severity: 'WARN', resourceIds: [orders.id] } });
    const second = await prisma.incident.create({ data: { projectId: project.id, number: 2, title: 'Billing slow', severity: 'WARN', resourceIds: [billing.id] } });
    await prisma.finding.update({ where: { id: onOrders.id }, data: { incidentId: first.id } });
    await prisma.finding.update({ where: { id: onBilling.id }, data: { incidentId: second.id } });

    const access = effectiveAccess({ audience: 'internal', actions: 'none', grants: [{ projectId: project.id, slug: project.slug, name: project.name, scopes: ['resources', 'findings', 'incidents', 'logs'], resources: [orders.id] }], member: null, membersOnly: false });
    const uses: { tool: string; project: string | null; ok: boolean; denied?: boolean }[] = [];
    const tools = botTools({ audience: 'internal', access, userId: null, handoff: false, sessionFor: null, onHandOff: async () => undefined }, uses);
    if (!tools) throw new Error('no tools');
    expect(tools.definitions.map((tool) => tool.name)).not.toContain('hand_off');
    const run = (name: string, input: Record<string, unknown> = {}) => tools.run(name, { project: project.slug, ...input });

    expect(await run('get_resource', { resource: 'billing-api' })).toEqual({ isError: true, content: `No resource named "billing-api" is visible to you in ${project.name}.` });
    expect((await run('get_resource', { resource: 'ORDERS-API' })).isError).toBeFalsy();
    expect(await run('search_logs', { query: 'error' })).toEqual({ isError: true, content: 'Name one of the resources you can see.' });
    const findings = JSON.parse((await run('list_findings')).content).findings as { resource: string | null }[];
    expect(findings.map((item) => item.resource ?? '-').sort()).toEqual(['-', 'orders-api']);
    const incidents = JSON.parse((await run('list_incidents', { status: 'all' })).content).incidents as { number: number }[];
    expect(incidents.map((item) => item.number)).toEqual([1]);
    expect(await run('get_incident', { incident: 2 })).toEqual({ isError: true, content: 'There is no such incident among the resources you can see in this project.' });
    const detail = JSON.parse((await run('get_incident', { incident: 1 })).content) as { resources: { name: string }[]; findings: { resource: string }[] };
    expect(detail.resources.map((item) => item.name)).toEqual(['orders-api']);
    expect(detail.findings.map((item) => item.resource)).toEqual(['orders-api']);
    expect(await run('propose_change', { kind: 'rule.update' })).toEqual({ isError: true, content: 'The tool propose_change is not available to you.' });
    expect(uses.filter((use) => use.denied).map((use) => use.tool)).toEqual(['get_resource', 'search_logs', 'propose_change']);
  });

  it('keeps conversations searchable, writes each message once and counts daily use', async () => {
    const { botFormSchema } = await import('@/core/bots/model');
    const { createBot } = await import('@/services/bots/repo');
    const conversations = await import('@/services/bots/conversations');
    const reads = await import('@/services/bots/conversation-reads');
    const { deleteConversations } = await import('@/services/bots/storage');
    const actor = await owner();
    const bot = await createBot(botFormSchema.parse({ name: `Log ${suffix}`, config: {} }), [], actor.id);
    bots.push(bot.id);
    const open = (key: string, title: string, contactName = '') => conversations.openConversation({ botId: bot.id, channelId: null, provider: 'whatsapp', externalKey: key, title, contactName, contactKey: key, userId: null, projectId: null });
    const base = Date.now() - 60_000;
    const first = await open('905550000001', 'Where is my order?', 'Lin');
    expect(await conversations.appendMessage(first.id, { role: 'user', author: 'Lin', text: 'Where is my order?', externalId: 'wamid.1', at: new Date(base) })).not.toBeNull();
    expect(await conversations.appendMessage(first.id, { role: 'user', author: 'Lin', text: 'Where is my order?', externalId: 'wamid.1', at: new Date(base) })).toBeNull();
    await conversations.appendMessage(first.id, { role: 'bot', author: bot.name, text: 'It ships tomorrow.', at: new Date(base + 1_000) });
    const second = await open('905550000002', 'Refund please', 'Kai');
    await conversations.appendMessage(second.id, { role: 'user', author: 'Kai', text: 'I want a refund for order 42', at: new Date(base + 2_000) });
    const third = await open('905550000003', 'Hello', 'Mo');
    await conversations.appendMessage(third.id, { role: 'user', author: 'Mo', text: 'Hello', at: new Date(base + 3_000) });
    await conversations.setConversationStatus(second.id, 'handoff');
    expect((await open('905550000001', 'changed title', '')).title).toBe('Where is my order?');

    expect(await reads.recentTurns(first)).toEqual([
      { role: 'user', content: 'Lin: Where is my order?' },
      { role: 'assistant', content: 'It ships tomorrow.' },
    ]);
    const page = await reads.listConversations(bot.id, { take: 2 });
    expect(page.items.map((item) => item.id)).toEqual([third.id, second.id]);
    const rest = await reads.listConversations(bot.id, { take: 2, cursor: page.next });
    expect(rest).toMatchObject({ items: [{ id: first.id, contactName: 'Lin', title: 'Where is my order?', status: 'open' }], next: null });
    expect(rest.items).toHaveLength(1);
    expect(rest.items[0].messageCount).toBe(await prisma.botMessage.count({ where: { conversationId: first.id } }));
    expect((await reads.listConversations(bot.id, { query: 'ORDER 42' })).items.map((item) => item.id)).toEqual([second.id]);
    expect((await reads.listConversations(bot.id, { query: 'ships' })).items.map((item) => item.id)).toEqual([first.id]);
    expect((await reads.listConversations(bot.id, { status: 'handoff' })).items.map((item) => item.id)).toEqual([second.id]);
    expect((await reads.listConversations(bot.id, { provider: 'slack' })).items).toEqual([]);
    const detail = await reads.conversationDetail(bot.id, first.id);
    expect(detail?.messages.map((item) => [item.role, item.text])).toEqual([
      ['user', 'Where is my order?'],
      ['bot', 'It ships tomorrow.'],
    ]);
    expect(await reads.conversationDetail('other-bot', first.id)).toBeNull();
    expect(await deleteConversations('other-bot', [third.id])).toBe(0);
    expect(await deleteConversations(bot.id, [third.id])).toBe(1);

    const now = Date.UTC(2026, 11, 19, 12);
    expect(await conversations.countUsage(bot.id, 'whatsapp:1', now)).toEqual({ bot: 1, contact: 1 });
    expect(await conversations.countUsage(bot.id, 'whatsapp:2', now)).toEqual({ bot: 2, contact: 1 });
    expect(await conversations.countUsage(bot.id, 'whatsapp:1', now)).toEqual({ bot: 3, contact: 2 });
    expect((await conversations.usedToday([bot.id], now)).get(bot.id)).toBe(3);
    await conversations.countUsage(bot.id, 'whatsapp:1', now - 40 * 86_400_000);
    await conversations.pruneBotUsage(35, now);
    expect(await prisma.botUsage.count({ where: { botId: bot.id } })).toBe(3);
  });
});
