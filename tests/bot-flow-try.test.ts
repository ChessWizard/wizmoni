import { describe, expect, it } from 'vitest';
import { FLOW_WORDS } from '@/core/botflow/engine';
import type { FlowWords } from '@/core/botflow/engine';
import { liveTestSchema, maskedPhone, phoneProblem, readNumbers, targetOver } from '@/core/botflow/live';
import type { FlowStep, FlowView } from '@/core/botflow/model';
import { flowDefinitionSchema, newStep } from '@/core/botflow/model';
import { opensWith, partOf, wholeFlow } from '@/core/botflow/part';
import type { SimSetup } from '@/core/botflow/sim';
import { simBegin, simReceive, simValues } from '@/core/botflow/sim';
import { SEND_HINTS, sendHint } from '@/core/whatsapp/hints';
import { WhatsAppError } from '@/services/whatsapp/api';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

function flow(id: string, steps: FlowStep[]): FlowView {
  return { id, name: id, definition: flowDefinitionSchema.parse({ start: steps[0]?.id ?? '', steps, settings: {} }) };
}

const visit = flow('visit', [newStep('ask', 'day', { type: 'text', text: 'Which day?', saveAs: 'day', next: 'done' }), newStep('message', 'done', { text: 'See you on {{day}}.' })]);
const after = flow('after', [newStep('message', 'remind', { text: 'Your visit is on {{day}}.', next: 'rate' }), newStep('ask', 'rate', { type: 'text', text: 'How was it?', saveAs: 'rating', next: '' })]);

function setup(): SimSetup {
  let clock = 1_000;
  return {
    flows: new Map([visit, after].map((item) => [item.id, item])),
    contact: { name: 'Deniz Kaya', phone: '+905550000000' },
    bot: 'Bot',
    words: Object.fromEntries(FLOW_WORDS.map((word) => [word, word])) as FlowWords,
    format: { locale: 'en-GB', timeZone: 'UTC' },
    now: () => (clock += 10),
    random: () => 0.5,
  };
}

describe('a preview of several flows', () => {
  it('starts the next flow in the same chat and carries the values', async () => {
    const using = setup();
    const first = await simBegin(using, null, { flow: 'visit', said: 'hi', part: '1/2: visit' });
    expect(first.entries.map((entry) => entry.kind)).toEqual(['note', 'in', 'out']);
    const { sim: answered } = await simReceive(using, first, { type: 'text', text: 'Monday' }, 'Monday');
    expect(answered.run.status).toBe('done');
    const second = await simBegin(using, answered, { flow: 'after', part: '2/2: after', vars: answered.run.state.vars });
    expect(second.entries.length).toBeGreaterThan(answered.entries.length);
    expect(new Set(second.entries.map((entry) => entry.id)).size).toBe(second.entries.length);
    expect(second.entries.filter((entry) => entry.kind === 'note' && entry.note === 'part').map((entry) => (entry.kind === 'note' ? entry.text : ''))).toEqual(['1/2: visit', '2/2: after']);
    expect(second.entries.flatMap((entry) => (entry.kind === 'out' && 'text' in entry.out ? [entry.out.text] : []))).toEqual(['Which day?', 'See you on Monday.', 'Your visit is on Monday.', 'How was it?']);
    expect(simValues(using, second)).toContainEqual({ name: 'day', value: 'Monday' });
    expect(answered.entries.length).toBeLessThan(second.entries.length);
  });

  it('starts empty when nothing is carried', async () => {
    const using = setup();
    const only = await simBegin(using, null, { flow: 'after' });
    expect(only.entries.flatMap((entry) => (entry.kind === 'out' && 'text' in entry.out ? [entry.out.text] : []))[0]).not.toContain('Monday');
  });
});

describe('what a test sends first', () => {
  const template = newStep('template', 'offer', { next: 'more' });
  const message = newStep('message', 'more', { text: 'More' });

  it('knows that only a template reaches a person who has not written', () => {
    expect(opensWith(flow('a', [template, message]).definition, wholeFlow('a'))).toBe('template');
    expect(opensWith(flow('a', [message, template]).definition, wholeFlow('a'))).toBe('free');
  });

  it('looks behind steps that send nothing', () => {
    const set = newStep('set', 'note', { next: 'offer' });
    expect(opensWith(flow('a', [set, template, message]).definition, wholeFlow('a'))).toBe('template');
  });

  it('says when it depends on a branch', () => {
    const branch = newStep('branch', 'which', { rules: [{ id: 'vip', label: '', all: true, when: [{ name: 'tier', op: 'is', value: 'gold' }], to: 'offer' }], next: 'more' });
    expect(opensWith(flow('a', [branch, template, message]).definition, wholeFlow('a'))).toBe('mixed');
  });

  it('starts at the chosen step', () => {
    const definition = flow('a', [message, template]).definition;
    expect(opensWith(definition, { from: 'offer', to: '' })).toBe('template');
    expect(partOf(definition, { from: 'offer', to: '' }).start).toBe('offer');
  });
});

describe('numbers of a test', () => {
  it('reads names, separators and country codes', () => {
    expect(readNumbers('Deniz +90 555 000 00 01\n+44 7700 900123 Alex; 0049 1512 3456789')).toEqual({
      numbers: [
        { name: 'Deniz', phone: '905550000001' },
        { name: 'Alex', phone: '447700900123' },
        { name: '', phone: '4915123456789' },
      ],
      wrong: [],
    });
  });

  it('keeps what it could not read', () => {
    const read = readNumbers('Ali +90 555 000 00 99, 0555 1');
    expect(read.numbers).toEqual([{ name: 'Ali', phone: '905550000099' }]);
    expect(read.wrong).toEqual(['0555 1']);
  });

  it('counts a number once', () => {
    expect(readNumbers('+90 555 000 00 01\nDeniz 905550000001').numbers).toHaveLength(1);
  });

  it('hides the middle of a number', () => {
    expect(maskedPhone('905550000001')).not.toContain('5550000');
    expect(phoneProblem('905550000001')).toBeNull();
    expect(phoneProblem('12')).not.toBeNull();
  });

  it('refuses a test without a number or a flow', () => {
    const input = { channelId: 'c', start: 'now', parts: [wholeFlow('visit')], draft: null, numbers: [{ name: '', phone: '905550000001' }], values: {}, keep: false };
    expect(liveTestSchema.safeParse(input).success).toBe(true);
    expect(liveTestSchema.safeParse({ ...input, numbers: [] }).success).toBe(false);
    expect(liveTestSchema.safeParse({ ...input, parts: [] }).success).toBe(false);
  });

  it('knows which states are over', () => {
    expect(['waiting', 'sending', 'running'].map((state) => targetOver(state as 'running'))).toEqual([false, false, false]);
    expect(['done', 'stopped', 'expired', 'failed'].map((state) => targetOver(state as 'done'))).toEqual([true, true, true, true]);
  });
});

describe('what to do about a refused message', () => {
  it('finds the hint in the error text', () => {
    expect(sendHint('#131047 Re-engagement message')).toBe('window');
    expect(sendHint('#131030 Recipient phone number not in allowed list')).toBe('allowed');
    expect(sendHint('graph.facebook.com is unreachable')).toBeNull();
    expect(sendHint('#999999 Something new')).toBeNull();
    expect(sendHint(null)).toBeNull();
  });

  it('has a sentence for every hint', () => {
    for (const hint of SEND_HINTS) {
      expect((en as Record<string, string>)[`botflow.live.hint.${hint}`]).toBeTruthy();
      expect((tr as Record<string, string>)[`botflow.live.hint.${hint}`]).toBeTruthy();
    }
  });

  it('writes the code of Meta once', () => {
    expect(new WhatsAppError('131030', 400, '(#131030) Recipient phone number not in allowed list').detail).toBe('#131030 Recipient phone number not in allowed list');
    expect(new WhatsAppError('131047', 400, 'Re-engagement message').detail).toBe('#131047 Re-engagement message');
    expect(new WhatsAppError('timeout', 0, 'graph.facebook.com did not answer in time').detail).toBe('graph.facebook.com did not answer in time');
  });
});
