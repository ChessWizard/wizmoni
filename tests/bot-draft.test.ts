import { describe, expect, it } from 'vitest';
import type { BotDraft, DraftSubject } from '@/core/bots/draft';
import { BOT_DRAFT_JSON_SHAPE, MAX_DRAFT_QUESTIONS, botDraftSchema, cleanDraft, draftChanges, draftContext, draftInstruction, formOfDraft, freeName } from '@/core/bots/draft';
import { BOT_NAME_MAX, botFormSchema } from '@/core/bots/model';

const SUBJECT: DraftSubject = {
  projects: [
    { slug: 'shop', name: 'Shop', statusPage: true, helpCenter: true },
    { slug: 'billing', name: 'Billing', statusPage: false, helpCenter: false },
  ],
  names: ['Store Helper'],
};

const DRAFT: BotDraft = {
  name: ' Store helper ',
  purpose: 'support',
  audience: 'external',
  actions: 'propose',
  projects: [
    { slug: 'SHOP', access: 'full' },
    { slug: 'shop', access: 'observer' },
    { slug: 'made-up', access: 'engineer' },
  ],
  channels: ['meet', 'whatsapp', 'whatsapp'],
  questions: ['When is the team there?', '  ', 'When is the team there?', 'a', 'b', 'c', 'd'],
  summary: 'A support bot.',
  description: 'Answers customers',
  persona: 'You answer customers.',
  tone: 'friendly',
  answerLength: 'short',
  addressForm: 'formal',
  emoji: 'never',
  language: 'auto',
  languages: ['de', 'en', 'de'],
  primaryLanguage: 'tr',
  greeting: 'Hello!',
  unknownPolicy: 'handoff',
  handoffMessage: '',
  avoid: '',
  knowledge: [
    { title: 'Delivery', content: 'Two working days.' },
    { title: 'delivery ', content: 'A copy.' },
  ],
};

describe('a bot draft from a description', () => {
  it('gives a customer bot public access only, whatever Claude returned', () => {
    const clean = cleanDraft(DRAFT, SUBJECT, 'Bot');
    expect(clean.projects).toEqual([{ slug: 'shop', access: 'public' }]);
    expect(clean.actions).toBe('none');
    expect(clean.unknownPolicy).toBe('say');
    expect(clean.languages).toEqual(['en', 'de']);
    expect(clean.primaryLanguage).toBe('en');
    expect(clean.channels).toEqual(['whatsapp', 'meet']);
    expect(clean.questions).toHaveLength(MAX_DRAFT_QUESTIONS);
    expect(new Set(clean.questions).size).toBe(clean.questions.length);
    expect(clean.knowledge).toEqual([{ title: 'Delivery', content: 'Two working days.' }]);
    expect(clean.name).toBe('Store helper 2');
  });

  it('keeps the asked access for a team bot and offers no projects when none may be granted', () => {
    const team: BotDraft = { ...DRAFT, name: '', audience: 'internal', projects: [{ slug: 'billing', access: 'engineer' }] };
    expect(cleanDraft(team, SUBJECT, 'Bot')).toMatchObject({ name: 'Bot', actions: 'propose', projects: [{ slug: 'billing', access: 'engineer' }] });
    expect(cleanDraft(team, { ...SUBJECT, projects: [] }, 'Bot').projects).toEqual([]);
  });

  it('finds a free name that still fits', () => {
    const long = 'x'.repeat(BOT_NAME_MAX);
    expect(freeName('Store', ['store', 'Store 2'])).toBe('Store 3');
    expect(freeName(long, [long])).toHaveLength(BOT_NAME_MAX);
    expect(freeName(long, [long]).endsWith(' 2')).toBe(true);
  });

  it('turns into a form the bot editor accepts', () => {
    const form = formOfDraft(cleanDraft(DRAFT, SUBJECT, 'Bot'));
    const parsed = botFormSchema.safeParse(form);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.config).toMatchObject({ actions: 'none', languages: ['en', 'de'], model: null, dailyMessages: 500 });
    const internal = { ...cleanDraft({ ...DRAFT, audience: 'internal' }, SUBJECT, 'Bot'), audience: 'external' as const };
    expect(formOfDraft(internal).config).toMatchObject({ actions: 'none' });
  });

  it('shows Claude the projects, the names in use and the draft with the person\'s edits', () => {
    const current = { ...cleanDraft(DRAFT, SUBJECT, 'Bot'), persona: 'Edited by hand.' };
    const context = draftContext(SUBJECT, { prompt: 'Make it friendlier', reference: '', earlier: ['A support bot'], current });
    expect(context).toContain('- shop: Shop (public status page, published help center)');
    expect(context).toContain('- billing: Billing (nothing public)');
    expect(context).toContain('- Store Helper');
    expect(context).toContain('Edited by hand.');
    expect(context).toContain('<earlier_requests>\n1. A support bot');
    expect(context).not.toContain('<reference_material>');
    expect(draftContext(SUBJECT, { prompt: 'x', reference: 'FAQ', earlier: [], current: null })).toContain('<reference_material>\nFAQ');
    expect(draftInstruction(true)).toContain('word for word');
    expect(draftInstruction(false)).not.toContain('<current_draft>');
    for (const field of Object.keys(botDraftSchema.shape)) expect(BOT_DRAFT_JSON_SHAPE).toContain(`"${field}":`);
  });

  it('names what an update changed', () => {
    const before = cleanDraft(DRAFT, SUBJECT, 'Bot');
    expect(draftChanges(before, { ...before, summary: 'Other words', questions: [] })).toEqual([]);
    expect(draftChanges(before, { ...before, tone: 'formal', knowledge: [] })).toEqual(['tone', 'knowledge']);
  });
});
