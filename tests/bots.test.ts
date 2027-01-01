import { describe, expect, it } from 'vitest';
import type { Access } from '@/core/auth/claims';
import { claimsOf } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import type { GrantInput } from '@/core/bots/model';
import { ACCESS_SCOPES, BOT_PERSONA_MAX, BOT_PURPOSES, PURPOSE_SHAPES, ROLE_SCOPES, botConfigSchema, botFormSchema, effectiveAccess, finalReply, grantProblem, grantsSchema, knowledgeSize, primaryOf, roleOfScopes, scopesOfRole } from '@/core/bots/model';
import { accessLines, authoredTurn, botSystemPrompt, botTurnContext, languageText } from '@/core/bots/prompt';
import { HAND_OFF_DEFINITION, PROPOSE_TOOL, PUBLIC_STATUS_TOOL, SCOPE_TOOLS, keepFindings, keepIncident, namedResource, scopeOfTool, toolNames, withProject } from '@/core/bots/tools';

const member = (entries: [string, Role][]): Map<string, Access> => new Map(entries.map(([id, role]) => [id, { role, claims: claimsOf(role, {}, null) }]));

const grants: GrantInput[] = [
  { projectId: 'p1', slug: 'shop', name: 'Shop', scopes: ['status', 'incidents', 'logs', 'costs'], resources: [] },
  { projectId: 'p2', slug: 'pay', name: 'Payments', scopes: ['findings', 'metrics'], resources: ['r1'] },
];

describe('bot settings', () => {
  it('fills safe defaults and refuses customer bots that change things or hand off silently', () => {
    expect(botConfigSchema.parse({})).toMatchObject({ persona: '', language: 'auto', tone: 'friendly', answerLength: 'medium', unknownPolicy: 'say', actions: 'none', model: null, effort: null, dailyMessages: 500, contactDailyMessages: 60 });
    const form = (over: Record<string, unknown>, config: Record<string, unknown> = {}) => botFormSchema.safeParse({ name: 'Wizard', ...over, config });
    expect(form({}).success).toBe(true);
    expect(form({ name: ' ' }).error?.issues[0]?.message).toBe('bots.error.name');
    expect(form({ audience: 'external' }, { actions: 'propose' }).error?.issues[0]?.message).toBe('bots.error.externalActions');
    expect(form({}, { unknownPolicy: 'handoff' }).error?.issues[0]?.message).toBe('bots.error.handoffMessage');
    expect(form({}, { unknownPolicy: 'handoff', handoffMessage: 'A colleague will answer.' }).success).toBe(true);
    expect(form({}, { model: 'not a model' }).error?.issues[0]?.message).toBe('bots.error.model');
    expect(form({}, { persona: 'x'.repeat(BOT_PERSONA_MAX + 1) }).error?.issues[0]?.message).toBe('bots.error.persona');
  });

  it('turns roles into scopes and recognises a preset from its scopes', () => {
    expect(scopesOfRole('observer', [])).toEqual([...ROLE_SCOPES.observer]);
    expect(scopesOfRole('custom', ['logs'])).toEqual(['logs']);
    expect(roleOfScopes([...ROLE_SCOPES.engineer].reverse())).toBe('engineer');
    expect(roleOfScopes([...ACCESS_SCOPES])).toBe('full');
    expect(roleOfScopes(['status', 'logs'])).toBe('custom');
    expect(ROLE_SCOPES.engineer).not.toContain('costs');
    for (const purpose of BOT_PURPOSES) {
      const shape = PURPOSE_SHAPES[purpose];
      if (shape.audience === 'external') expect([shape.role, shape.actions]).toEqual(['public', 'none']);
    }
  });

  it('refuses a project twice, empty scopes and internal information for customer bots', () => {
    expect(grantsSchema.safeParse([{ projectId: 'p1', scopes: ['status'] }, { projectId: 'p1', scopes: ['logs'] }]).error?.issues[0]?.message).toBe('bots.error.duplicateProject');
    expect(grantsSchema.safeParse([{ projectId: 'p1', scopes: [] }]).error?.issues[0]?.message).toBe('bots.error.scopes');
    expect(grantProblem('external', [{ scopes: ['status'] }])).toBeNull();
    expect(grantProblem('external', [{ scopes: ['status', 'incidents'] }])).toBe('bots.error.externalScopes');
    expect(grantProblem('internal', [{ scopes: ['logs'] }])).toBeNull();
    expect(knowledgeSize([{ title: 'ab', content: 'cde', enabled: true }, { title: 'x', content: 'yyyy', enabled: false }])).toBe(5);
  });
});

describe('effective access', () => {
  it('keeps members to the projects their role shows, without logs or proposals for viewers', () => {
    const viewer = effectiveAccess({ audience: 'internal', actions: 'propose', grants, member: member([['p1', 'VIEWER']]), membersOnly: true });
    expect(viewer.map((item) => item.slug)).toEqual(['shop']);
    expect([...viewer[0].scopes]).toEqual(['status', 'incidents', 'costs']);
    expect(viewer[0].propose).toBe(false);
    const operator = effectiveAccess({ audience: 'internal', actions: 'propose', grants, member: member([['p1', 'DEVELOPER'], ['p2', 'DEVELOPER']]), membersOnly: true });
    expect(operator.map((item) => [item.slug, [...item.scopes], item.propose])).toEqual([
      ['shop', ['status', 'incidents', 'logs', 'costs'], true],
      ['pay', ['findings', 'metrics'], true],
    ]);
    expect([...(operator[1].resources ?? [])]).toEqual(['r1']);
    expect(operator[0].resources).toBeNull();
    expect(effectiveAccess({ audience: 'internal', actions: 'none', grants, member: member([['p1', 'OWNER']]), membersOnly: true })[0].propose).toBe(false);
  });

  it('gives anyone the grants as set, never proposals', () => {
    const anyone = effectiveAccess({ audience: 'internal', actions: 'apply', grants, member: null, membersOnly: false });
    expect(anyone.map((item) => [item.slug, [...item.scopes].length, item.propose])).toEqual([
      ['shop', 4, false],
      ['pay', 2, false],
    ]);
  });

  it('keeps customer bots to the public status page whatever the grants say', () => {
    const external = effectiveAccess({ audience: 'external', actions: 'apply', grants, member: member([['p1', 'OWNER']]), membersOnly: false });
    expect(external.map((item) => [item.slug, [...item.scopes], item.propose])).toEqual([['shop', ['status'], false]]);
  });
});

describe('bot persona', () => {
  const config = botConfigSchema.parse({ persona: 'Focus on the payment services.', unknownPolicy: 'handoff', handoffMessage: 'A colleague will reply here soon.' });

  it('introduces the bot by its own name and never as the model or the product behind it', () => {
    const prompt = botSystemPrompt({ name: ' Wizard ', description: 'answers payment questions', audience: 'internal', config: botConfigSchema.parse({}), knowledge: [] });
    expect(prompt.startsWith('You are Wizard: answers payment questions.')).toBe(true);
    expect(prompt).toContain('introduce yourself as Wizard');
    expect(prompt).toContain('Never call yourself Claude');
    expect(prompt).toContain('never name Anthropic, wizmoni or any other product');
    expect(prompt).toContain('say that you are an AI assistant. Never claim to be human.');
    expect(prompt).toContain('<when_unsure>');
    expect(prompt).not.toContain('<persona>');
    expect(prompt).not.toContain('<knowledge>');
  });

  it('adds the hand-off rule, the role text and the knowledge when they are set', () => {
    const prompt = botSystemPrompt({ name: 'Wizard', description: '', audience: 'external', config, knowledge: [{ title: 'Support "hours"', content: 'Weekdays 9 to 6.' }] });
    expect(prompt).toContain('You talk with customers and other people outside the team.');
    expect(prompt).toContain('call the hand_off tool');
    expect(prompt).toContain('A colleague will reply here soon.');
    expect(prompt).toContain('Focus on the payment services.');
    expect(prompt).toContain(`<entry title="Support 'hours'">\nWeekdays 9 to 6.\n</entry>`);
    expect(prompt.indexOf('<safety>')).toBeGreaterThan(prompt.indexOf('<knowledge>'));
  });

  it('tells the bot its channel, who asks and only the access it has', () => {
    const access = effectiveAccess({ audience: 'internal', actions: 'none', grants, member: null, membersOnly: false });
    const context = botTurnContext({ now: '2026-12-19T10:00:00.000Z', provider: 'meet', mode: 'voice', audience: 'internal', asker: { name: 'Lin', known: true }, access, focus: 'shop', live: null, meeting: { title: 'Weekly', transcript: 'Lin: status?' } });
    expect(context).toContain('spoken aloud');
    expect(context).toContain('Do not include links to internal pages');
    expect(context).toContain('Asked by: Lin (a signed-in member of the team)');
    expect(context).toContain('- Shop (slug: shop): the public status page');
    expect(context).toContain('- Payments (slug: pay): the findings raised by the monitoring rules, and the rules; stored metrics and their history. Only some of its resources are visible to you');
    expect(context).toContain('<meeting>');
    expect(context).not.toContain('read aloud by');
    const spoken = botTurnContext({ now: 'x', provider: 'meet', mode: 'voice', audience: 'internal', asker: null, access: [], focus: null, live: null, meeting: { title: 'Weekly', transcript: '', language: 'de' } });
    expect(spoken).toContain('Your answer is read aloud by a German voice, so answer in German this time');
    expect(botTurnContext({ now: 'x', provider: 'meet', mode: 'chat', audience: 'internal', asker: null, access: [], focus: null, live: null, meeting: { title: 'Weekly', transcript: '', language: 'de' } })).not.toContain('read aloud by');
    expect(botTurnContext({ now: 'x', provider: 'slack', mode: 'chat', audience: 'internal', asker: null, access: [], focus: null, live: null, meeting: null })).not.toContain('Do not include links');
    expect(accessLines([], 'external')[0]).toContain('You cannot read any project');
    const named = accessLines(access, 'internal', new Map([['p2', ['orders-api (api)']], ['p1', []]]));
    expect(named[0]).toContain('You cannot see any of its resources.');
    expect(named[1]).toContain('others do not exist for you. Resources you can see: orders-api (api).');
    expect(accessLines(access, 'internal')[1]).not.toContain('Resources you can see');
    expect(authoredTurn(' Lin ', 'hello')).toBe('Lin: hello');
    expect(authoredTurn('', 'hello')).toBe('hello');
  });
});

describe('bot tools', () => {
  const access = effectiveAccess({ audience: 'internal', actions: 'propose', grants, member: member([['p1', 'DEVELOPER'], ['p2', 'VIEWER']]), membersOnly: true });

  it('offers each project only the tools of its information, and customers only the public status', () => {
    const shop = toolNames(access[0], 'internal');
    expect(shop.has(PUBLIC_STATUS_TOOL)).toBe(true);
    expect(shop.has('get_status_page')).toBe(true);
    expect(shop.has('search_logs')).toBe(true);
    expect(shop.has('get_costs')).toBe(true);
    expect(shop.has(PROPOSE_TOOL)).toBe(true);
    expect(shop.has('list_findings')).toBe(false);
    const pay = toolNames(access[1], 'internal');
    expect([...pay].sort()).toEqual(['list_findings', 'list_metrics', 'list_rules', 'metric_history']);
    expect([...toolNames(access[0], 'external')]).toEqual([PUBLIC_STATUS_TOOL]);
    const external = effectiveAccess({ audience: 'external', actions: 'apply', grants, member: member([['p1', 'OWNER']]), membersOnly: false });
    expect([...toolNames(external[0], 'external')]).toEqual([PUBLIC_STATUS_TOOL]);
    expect(scopeOfTool('search_logs')).toBe('logs');
    expect(scopeOfTool(PUBLIC_STATUS_TOOL)).toBe('status');
    expect(scopeOfTool('nope')).toBeNull();
    expect(Object.values(SCOPE_TOOLS).flat()).not.toContain(PROPOSE_TOOL);
  });

  it('makes every tool name one of the readable projects', () => {
    const tool = withProject({ name: 'get_resource', description: 'Read a resource.', input_schema: { type: 'object' as const, properties: { resource: { type: 'string' } }, required: ['resource'] } }, ['shop', 'pay']);
    expect(tool.input_schema.required).toEqual(['project', 'resource']);
    expect((tool.input_schema.properties as Record<string, { enum?: string[] }>).project.enum).toEqual(['shop', 'pay']);
    expect(tool.description).toContain('`project`');
    expect(HAND_OFF_DEFINITION.input_schema.required).toEqual(['reason']);
    expect(namedResource({ resource: '  orders-api ' })).toBe('orders-api');
    expect(namedResource({ resource: 3 })).toBeNull();
  });

  it('drops findings and incidents of resources the bot cannot see', () => {
    const visible = (name: string | null) => name === null || name === 'orders-api';
    expect(keepFindings({ findings: [{ resource: 'orders-api' }, { resource: 'billing-db' }, { rule: 'x' }] }, visible).findings).toEqual([{ resource: 'orders-api' }, { rule: 'x' }]);
    expect(keepIncident({ resources: [{ name: 'billing-db' }] }, visible)).toBeNull();
    expect(keepIncident({ resources: [{ name: 'orders-api' }, { name: 'billing-db' }], findings: [{ resource: 'billing-db' }] }, visible)).toEqual({ resources: [{ name: 'orders-api' }], findings: [] });
    expect(keepIncident({ title: 'no resources', findings: null }, visible)).toEqual({ title: 'no resources', findings: null, resources: [] });
  });
});

describe('bot languages and style', () => {
  const persona = (config: object) => botSystemPrompt({ name: 'Wizard', description: '', audience: 'external', config: botConfigSchema.parse(config), knowledge: [] });

  it('keeps the languages in a fixed order without repeats and refuses unknown ones', () => {
    const config = botConfigSchema.parse({ languages: ['de', 'tr', 'de', 'ar'], primaryLanguage: 'ar' });
    expect(config.languages).toEqual(['tr', 'de', 'ar']);
    expect(primaryOf(config)).toBe('ar');
    expect(primaryOf(botConfigSchema.parse({ languages: ['en', 'de'], primaryLanguage: 'tr' }))).toBe('en');
    expect(primaryOf(botConfigSchema.parse({}))).toBeNull();
    expect(botConfigSchema.safeParse({ languages: ['xx'] }).success).toBe(false);
    expect(botConfigSchema.safeParse({ language: 'de' }).success).toBe(true);
  });

  it('tells the model how to pick the answer language', () => {
    expect(languageText(botConfigSchema.parse({}))).toContain('whatever language it is');
    expect(languageText(botConfigSchema.parse({ primaryLanguage: 'tr' }))).toContain('When you cannot tell their language, answer in Turkish.');
    const listed = languageText(botConfigSchema.parse({ languages: ['tr', 'en', 'de'], primaryLanguage: 'en' }));
    expect(listed).toContain('one of these: Turkish, English, German');
    expect(listed).toContain('answer in English and say once');
    expect(languageText(botConfigSchema.parse({ language: 'de' }))).toContain('Always answer in German');
  });

  it('adds the form of address, emoji use and the topics to avoid', () => {
    const text = persona({ addressForm: 'informal', emoji: 'never', avoid: 'Fiyat pazarlığı', tone: 'empathetic' });
    expect(text).toContain("'sen' in Turkish");
    expect(text).toContain('Never use emoji.');
    expect(text).toContain('<boundaries>');
    expect(text).toContain('Fiyat pazarlığı');
    expect(text).toContain('Acknowledge the person');
    expect(persona({})).not.toContain('<boundaries>');
    expect(persona({})).not.toContain('emoji');
  });

  it('asks for a translated greeting on the first message', () => {
    const context = botTurnContext({ now: '2026-12-20T10:00:00Z', provider: 'whatsapp', mode: 'chat', audience: 'external', asker: null, access: [], focus: null, live: null, meeting: null, openWith: 'Merhaba, ben Wizard!' });
    expect(context).toContain("This is the person's first message. Open your reply with this greeting");
    expect(context).toContain('Merhaba, ben Wizard!');
  });

  it('sends the model hand-off text when it answers in the person language', () => {
    const auto = botConfigSchema.parse({ handoffMessage: 'Sizi ekibe aktarıyorum.' });
    expect(finalReply(auto, { text: 'I am passing you to the team.', handedOff: 'asked for a person' })).toBe('I am passing you to the team.');
    expect(finalReply(auto, { text: '', handedOff: 'asked for a person' })).toBe('Sizi ekibe aktarıyorum.');
    expect(finalReply(botConfigSchema.parse({ language: 'tr', handoffMessage: 'Sizi ekibe aktarıyorum.' }), { text: 'Passing you on.', handedOff: 'x' })).toBe('Sizi ekibe aktarıyorum.');
    expect(finalReply(auto, { text: 'Normal cevap', handedOff: null })).toBe('Normal cevap');
  });
});
