import { describe, expect, it } from 'vitest';
import type { FlowEffect, FlowEnv, FlowRun } from '@/core/botflow/engine';
import { FLOW_WORDS, begin, newRun, receive, startedBy } from '@/core/botflow/engine';
import type { FlowWords } from '@/core/botflow/engine';
import type { FlowDefinition, FlowStep, FlowView } from '@/core/botflow/model';
import { flowDefinitionSchema, newStep } from '@/core/botflow/model';
import { isWhole, partInputs, partOf, partProblem, partSteps, wholeFlow } from '@/core/botflow/part';
import type { FlowClosed } from '@/core/botflow/schedule';

function flow(id: string, steps: FlowStep[], settings: object = {}): FlowView {
  return { id, name: id, definition: flowDefinitionSchema.parse({ start: steps[0]?.id ?? '', steps, settings }) };
}

const booking = flow('booking', [
  newStep('ask', 'name', { text: 'What is your name?', saveAs: 'full_name', next: 'offer' }),
  newStep('message', 'offer', {
    text: 'Hello {{full_name}}, pick a day for {{service}}.',
    action: {
      type: 'buttons',
      options: [
        { id: 'mon', label: 'Monday', text: '', value: '', to: 'confirm' },
        { id: 'tue', label: 'Tuesday', text: '', value: '', to: 'confirm' },
      ],
    },
  }),
  newStep('branch', 'confirm', { rules: [{ id: 'vip', label: '', all: true, when: [{ name: 'tier', op: 'is', value: 'gold' }], to: 'thanks' }], next: 'thanks' }),
  newStep('message', 'thanks', { text: 'See you, {{full_name}}!', next: '' }),
  newStep('message', 'lost', { text: 'Nobody gets here {{lost}}.' }),
]);

function play(flows: FlowView[], id: string, vars: Record<string, string> = {}) {
  const words = Object.fromEntries(FLOW_WORDS.map((word) => [word, word])) as FlowWords;
  const run: FlowRun = newRun('run', id, { now: () => 1_000, random: () => 0.5 }, vars);
  const env: FlowEnv = {
    flows: new Map(flows.map((item) => [item.id, item])),
    contact: { name: 'Deniz Kaya', phone: '+905550000000' },
    bot: 'Bot',
    words,
    format: { locale: 'en-GB', timeZone: 'UTC' },
    now: () => 1_000,
    random: () => 0.5,
    link: () => 'https://example.com',
    delivery: () => ({ state: null, at: null }),
  };
  const said: string[] = [];
  const drain = (turn: Generator<FlowEffect, unknown, { ok: true; id: string }>) => {
    let step = turn.next();
    while (!step.done) {
      if (step.value.type === 'send' && 'text' in step.value.out) said.push(step.value.out.text);
      step = turn.next({ ok: true, id: 'm' });
    }
  };
  drain(begin(run, '', env) as never);
  return { run, said, tap: (option: string) => drain(receive(run, { type: 'choice', id: option, label: '' }, env) as never) };
}

describe('part of a flow', () => {
  it('keeps the whole flow when no part is named', () => {
    expect(partOf(booking.definition, wholeFlow('booking'))).toBe(booking.definition);
    expect(isWhole(wholeFlow('booking'))).toBe(true);
    expect([...partSteps(booking.definition, { from: '', to: '' })].sort()).toEqual(['confirm', 'name', 'offer', 'thanks']);
  });

  it('starts at one step and stops after another', () => {
    const part = { ...booking, definition: partOf(booking.definition, { from: 'offer', to: 'offer' }) };
    const { run, said, tap } = play([part], 'booking', { full_name: 'Deniz', service: 'a visit' });
    expect(said).toEqual(['Hello Deniz, pick a day for a visit.']);
    expect(run.status).toBe('active');
    tap('wz:booking:offer:mon');
    expect(run.status).toBe('done');
    expect(said).toHaveLength(1);
    expect(booking.definition.steps[1]).toMatchObject({ action: { options: [{ to: 'confirm' }, { to: 'confirm' }] } });
  });

  it('names what is wrong with a part', () => {
    const { definition } = booking;
    expect(partProblem(definition, { from: '', to: '' })).toBeNull();
    expect(partProblem(definition, { from: 'offer', to: 'thanks' })).toBeNull();
    expect(partProblem(definition, { from: 'gone', to: '' })).toBe('from');
    expect(partProblem(definition, { from: '', to: 'gone' })).toBe('to');
    expect(partProblem(definition, { from: 'thanks', to: 'offer' })).toBe('apart');
    expect(partProblem(flowDefinitionSchema.parse({}), { from: '', to: '' })).toBe('empty');
  });

  it('lists the values a part needs from outside', () => {
    const flows = new Map([[booking.id, booking]]);
    expect(partInputs(flows, [{ flow: 'booking', from: '', to: '' }]).map((item) => item.name)).toEqual(['service', 'tier']);
    expect(partInputs(flows, [{ flow: 'booking', from: 'offer', to: '' }]).map((item) => item.name)).toEqual(['full_name', 'service', 'tier']);
    const survey = flow('survey', [newStep('message', 'ask', { text: 'How was it, {{full_name}}? {{score}}' })]);
    const both = partInputs(new Map([...flows, [survey.id, survey]]), [wholeFlow('booking'), wholeFlow('survey')]);
    expect(both.map((item) => item.name)).toEqual(['service', 'tier', 'score']);
    expect(both.at(-1)).toEqual({ name: 'score', sample: '[score]' });
  });
});

describe('flows that are closed for now', () => {
  const closed: FlowClosed = { state: 'resting', opens: null, text: 'Back tomorrow, {{first_name}}.', zone: '', stop: false };

  it('prefers an open flow over a closed one with the same word', () => {
    const early = { ...flow('early', [], { words: ['sale'] }), closed: { ...closed, state: 'ended' as const } };
    const late = flow('late', [], { words: ['sale'] });
    expect(startedBy('Sale', [early, late])?.id).toBe('late');
    expect(startedBy('Sale', [early])?.id).toBe('early');
  });

  it('says so instead of handing over, and goes on when it should come back', () => {
    const target: FlowView = { ...flow('target', [newStep('message', 'hi', { text: 'Hi' })]), closed };
    const back: FlowDefinition = flow('home', [newStep('flow', 'go', { flow: 'target', returns: true, next: 'after' }), newStep('message', 'after', { text: 'Anything else?' })]).definition;
    const stay = play([{ id: 'home', name: 'home', definition: back }, target], 'home');
    expect(stay.said).toEqual(['Back tomorrow, Deniz.', 'Anything else?']);
    expect(stay.run.status).toBe('done');
    const gone = play([flow('home', [newStep('flow', 'go', { flow: 'target', returns: false })]), { ...target, closed: { ...closed, text: '' } }], 'home');
    expect(gone.said).toEqual([]);
    expect(gone.run.status).toBe('done');
  });
});
