import { describe, expect, it } from 'vitest';
import { flowDigest, flowHead, stepGist } from '@/core/botflow/digest';
import type { AdviceBot, AdviceFlow, AdvicePayload } from '@/core/bots/advice';
import { ADVICE_FIELDS, ADVICE_KINDS, ADVICE_PLACES, ADVISOR_SYSTEM, adviceContext, adviceInputSchema, adviceIssues, adviceTargetName, adviceTitle, botText, packed, sameTarget, settingChanges, withSettings } from '@/core/bots/advice';
import { botGaps } from '@/core/bots/gaps';
import { botConfigSchema } from '@/core/bots/model';
import { placeHref } from '@/features/bots/links';
import { ADVICE_FIELD_KEY, settingText } from '@/shared/i18n/bot-texts';
import type { MessageKey } from '@/shared/i18n/translate';
import { createTranslator, hasKey } from '@/shared/i18n/translate';
import { isPanelPath, isProjectPath } from '@/shared/lib/paths';
import { everyStep } from './fixtures/bot-flow';

const t = createTranslator('en');

function flow(change: Partial<AdviceFlow> = {}): AdviceFlow {
  const form = change.form ?? everyStep();
  return { id: 'flow1', name: form.name, enabled: true, version: 2, changed: false, phase: 'live', when: '', form, problems: [], errors: 0, numbers: null, reach: {}, unsaved: false, ...change };
}

function bot(change: Partial<AdviceBot> = {}): AdviceBot {
  return {
    id: 'bot1',
    name: 'Shop helper',
    description: 'Answers customers',
    purpose: 'support',
    audience: 'external',
    enabled: true,
    config: botConfigSchema.parse({ persona: 'You help customers of the shop.', greeting: 'Hello!' }),
    channels: [{ provider: 'whatsapp', label: 'WhatsApp +90 555 000 00 00', enabled: true, status: 'connected', error: null, via: 'meta', audience: 'directly with Meta; answers anyone who writes' }],
    grants: [],
    knowledge: [{ id: 'k1', title: 'Delivery', content: 'Orders arrive in two days.', enabled: true }],
    sources: [],
    flows: [flow()],
    secrets: ['shop_key'],
    usage: { today: 3, conversations7d: 4, messages7d: 11, waiting: 0, meetings: 0 },
    environment: { claude: true, jobs: true, publicUrl: true },
    gaps: [],
    ...change,
  };
}

const keys = (state: AdviceBot) => botGaps(state).map((gap) => gap.key.replace('bots.gap.', ''));

describe('what a bot still lacks', () => {
  it('finds nothing to say about a bot that is set up', () => {
    expect(keys(bot())).toEqual([]);
  });

  it('puts what stops the bot first', () => {
    const state = bot({ enabled: false, channels: [], config: botConfigSchema.parse({ persona: '' }), knowledge: [], flows: [flow({ version: 0, enabled: false, changed: true })], environment: { claude: false, jobs: true, publicUrl: true } });
    const found = botGaps(state);
    expect(found.map((gap) => gap.level)).toEqual([...found.map((gap) => gap.level)].sort((a, b) => ['crit', 'warn', 'info'].indexOf(a) - ['crit', 'warn', 'info'].indexOf(b)));
    expect(keys(state)).toEqual(expect.arrayContaining(['channels', 'key', 'off', 'persona', 'flowDraft', 'knowledge']));
  });

  it('tells a flow that must be fixed from one that only waits to be published', () => {
    expect(keys(bot({ flows: [flow({ errors: 2 })] }))).toEqual(['flowErrors']);
    expect(keys(bot({ flows: [flow({ changed: true })] }))).toEqual(['flowChanged']);
    expect(keys(bot({ flows: [flow({ enabled: false })] }))).toEqual(['flowOff']);
    expect(keys(bot({ flows: [flow({ phase: 'ended' })] }))).toEqual(['flowEnded']);
    expect(keys(bot({ flows: [flow({ phase: 'paused' })] }))).toEqual(['flowPaused']);
    expect(keys(bot({ flows: [flow({ phase: 'resting' })] }))).toEqual([]);
    expect(keys(bot({ flows: [flow({ numbers: { started: 9, finished: 4, active: 0, failed: 5 } })] }))).toEqual(['flowFailed']);
  });

  it('says nothing about parts the person may not see', () => {
    expect(keys(bot({ channels: null, knowledge: null, flows: null, grants: null, sources: null }))).toEqual([]);
  });

  it('has a text in both languages for every gap, setting and place', () => {
    const everything = [
      bot({ channels: [], knowledge: [], flows: [] , config: botConfigSchema.parse({ persona: '' }), enabled: false, environment: { claude: false, jobs: false, publicUrl: false } }),
      bot({ channels: [{ ...bot().channels![0], enabled: false }] }),
      bot({ channels: [{ ...bot().channels![0], status: 'error' }], environment: { claude: true, jobs: true, publicUrl: false }, config: botConfigSchema.parse({ persona: 'x', greeting: '', dailyMessages: 4 }), usage: { ...bot().usage, waiting: 2 }, sources: [{ name: 'Docs', kind: 'web', enabled: true, status: 'failed', error: 'x' }], flows: [flow({ errors: 1 }), flow({ version: 0 }), flow({ changed: true, enabled: false }), flow({ numbers: { started: 1, finished: 0, active: 0, failed: 1 } })] }),
      bot({ audience: 'internal', flows: [] }),
      bot({ config: botConfigSchema.parse({ persona: 'x', outside: 'flows' }), flows: [flow({ enabled: false })] }),
    ].flatMap(botGaps);
    expect(new Set(everything.map((gap) => gap.key)).size).toBeGreaterThanOrEqual(17);
    for (const gap of everything) {
      expect(hasKey(gap.key), gap.key).toBe(true);
      for (const locale of ['en', 'tr'] as const) expect(createTranslator(locale)(gap.key as MessageKey, gap.params)).not.toMatch(/[{}]/);
    }
    for (const field of ADVICE_FIELDS) expect(hasKey(ADVICE_FIELD_KEY[field])).toBe(true);
    for (const place of ADVICE_PLACES) expect(placeHref(place, 'bot1') === null).toBe(place === 'outside');
  });
});

describe('describing a flow to Claude', () => {
  it('has one line for every kind of step', () => {
    const form = everyStep();
    for (const step of form.definition.steps) expect(stepGist(step)).toMatch(/\S/);
    const text = flowDigest('flow1', form, { state: 'a draft', problems: ['worth a look: x'], numbers: { started: 8, finished: 2, active: 1, failed: 0 }, reach: { [form.definition.steps[0].id]: 8 } });
    for (const step of form.definition.steps) expect(text).toContain(step.id);
    expect(text).toContain('started 8, finished 2');
    expect(text.length).toBeGreaterThan(flowHead('flow1', form, { state: 'a draft', problems: [], numbers: null, reach: {} }).length);
  });
});

describe('the context of the advisor', () => {
  it('gives every item a line before any item gets its details', () => {
    const items = [
      { levels: ['a', 'a'.repeat(50), 'a'.repeat(500)] },
      { levels: ['b', 'b'.repeat(50), 'b'.repeat(500)] },
    ];
    expect(packed(items, 10).texts).toEqual(['a', 'b']);
    expect(packed(items, 110).texts.map((text) => text.length)).toEqual([50, 50]);
    expect(packed(items, 560).texts.map((text) => text.length)).toEqual([500, 50]);
    expect(packed(items, 2000).full).toEqual([true, true]);
  });

  it('stays within its budget and says which parts are shortened', () => {
    const long = 'word '.repeat(4000);
    const state = bot({ knowledge: Array.from({ length: 12 }, (_, index) => ({ id: `k${index}`, title: `Entry ${index}`, content: long, enabled: true })) });
    const small = botText(state, { complete: false, budget: 30_000 });
    expect(small.length).toBeLessThan(45_000);
    for (let index = 0; index < 12; index += 1) expect(small).toContain(`Entry ${index}`);
    expect(botText(state, { complete: true, budget: 400_000 })).toContain('complete definition');
  });

  it('names what the person may not see instead of claiming it is empty', () => {
    const text = botText(bot({ channels: null, flows: null }), { complete: false, budget: 20_000 });
    expect(text).toContain('may not see this part');
  });

  it('carries the labels, the mode and the proposals of before', () => {
    const base = { labels: { 'tab.flows': 'Akışlar' }, bots: [bot()], bot: bot(), focus: 'flow1', now: '2026-12-25T10:00:00.000Z', complete: false, budget: 40_000 } as const;
    const act = adviceContext({ ...base, scope: 'flow', mode: 'act', notes: [{ kind: 'flow.publish', status: 'dismissed', target: 'Order' }] });
    expect(act).toContain('Akışlar');
    expect(act).toContain('Order');
    expect(act).toContain('Shop helper');
    const explain = adviceContext({ ...base, scope: 'flow', mode: 'explain', notes: [] });
    expect(explain).not.toEqual(act);
    expect(ADVISOR_SYSTEM).toContain('propose');
  });
});

describe('proposals', () => {
  it('reads every kind and explains what is wrong with a broken one', () => {
    const samples: Record<(typeof ADVICE_KINDS)[number], object> = {
      'bot.settings': { settings: { tone: 'friendly' } },
      'bot.switch': { on: true },
      'bot.create': { name: 'Desk', brief: 'A bot for the front desk that takes appointments.' },
      'knowledge.save': { title: 'Returns', content: 'Within 14 days.' },
      'knowledge.remove': { title: 'Returns' },
      'flow.create': { name: 'Booking', brief: 'Asks for a day and an hour, then confirms it.' },
      'flow.change': { flow: 'Booking', brief: 'Ask for the name first.' },
      'flow.publish': { flow: 'Booking' },
      'flow.switch': { flow: 'Booking', on: false },
      task: { title: 'Connect a number', place: 'channels' },
    };
    for (const kind of ADVICE_KINDS) expect(adviceInputSchema.safeParse({ kind, reason: 'It helps.', ...samples[kind] }).success, kind).toBe(true);
    const broken = adviceInputSchema.safeParse({ kind: 'bot.settings', reason: 'x', settings: { tone: 'shouting' } });
    expect(broken.success).toBe(false);
    if (!broken.success) expect(adviceIssues(broken.error)).toContain('settings.tone');
  });

  it('lists only the settings that really change', () => {
    const state = bot();
    const wanted = { name: 'Shop helper', greeting: 'Welcome!', emoji: state.config.emoji, languages: ['tr' as const] };
    const changes = settingChanges(state, wanted);
    expect(changes.map((change) => change.field)).toEqual(['greeting', 'languages']);
    const next = withSettings({ name: state.name, description: state.description, config: state.config }, wanted);
    expect(next.config.greeting).toBe('Welcome!');
    expect(next.config.persona).toBe(state.config.persona);
    expect(settingChanges({ ...state, config: next.config }, wanted)).toEqual([]);
  });

  it('writes the values the way the settings page does', () => {
    expect(settingText('tone', 'friendly', t)).toBe(t('bots.tone.friendly'));
    expect(settingText('outside', 'flows', t)).toBe(t('botflow.mode.flows'));
    expect(settingText('languages', [], t)).toBe(t('bots.design.anyLanguage'));
    expect(settingText('languages', ['tr', 'en'], t)).toContain(t('language.tr'));
    expect(settingText('timeZone', '', t)).toBe(t('botflow.mode.timeZoneAuto'));
    expect(settingText('dailyMessages', 40, t)).toBe('40');
  });

  it('knows when a newer proposal is about the same thing', () => {
    const payload = (change: Partial<AdvicePayload>): AdvicePayload => ({ input: { kind: 'flow.change', reason: 'x', flow: 'Booking', brief: 'Shorter texts.' }, bot: { id: 'b1', name: 'Desk' }, flow: { id: 'f1', name: 'Booking' }, entry: null, changes: [], ...change });
    expect(sameTarget(payload({}), payload({ input: { kind: 'flow.change', reason: 'y', flow: 'Booking', brief: 'Ask the name first.' } }))).toBe(true);
    expect(sameTarget(payload({}), payload({ flow: { id: 'f2', name: 'Other' } }))).toBe(false);
    expect(sameTarget(payload({}), payload({ bot: { id: 'b2', name: 'Two' } }))).toBe(false);
    const entry = (title: string) => payload({ input: { kind: 'knowledge.save', reason: 'x', title, content: 'y' }, flow: null });
    expect(sameTarget(entry('Returns'), entry('Delivery'))).toBe(false);
    expect(adviceTargetName(entry('Returns'))).toBe('Returns');
  });

  it('names a conversation after its first message', () => {
    expect(adviceTitle('  Make it\n shorter  ', [])).toBe('Make it shorter');
    expect(adviceTitle('', ['brief.pdf', 'menu.png'])).toBe('brief.pdf, menu.png');
  });
});

describe('links in the answers of the advisor', () => {
  it('leads to pages of the bots section and nowhere else', () => {
    for (const path of ['/bots', '/bots/new', '/bots/cmx1?tab=channels', '/bots/cmx1/flows/cmx2']) expect(isPanelPath(path), path).toBe(true);
    for (const path of ['/bots/../api', '//evil.example/bots', '/bots/x"y', '/settings', 'https://evil.example/bots']) expect(isPanelPath(path), path).toBe(false);
    expect(isProjectPath('/bots/cmx1')).toBe(false);
  });
});
