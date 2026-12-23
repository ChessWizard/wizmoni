import { describe, expect, it } from 'vitest';
import { blocking, checkFlow } from '@/core/botflow/check';
import { flowFormSchema, stepById } from '@/core/botflow/model';
import { FLOW_DESIGN_JSON_SCHEMA, FLOW_DESIGN_JSON_SHAPE, MAX_DESIGN_FLOWS, PLAN_GROUPS, applyPlan, blankPlan, designContext, designInstruction, flowChanges, flowDesignSchema, planJson, planOf, planSchema, relink } from '@/core/botflow/plan';
import { everyStep } from './fixtures/bot-flow';

const plan = (extra: object) => planSchema.parse({ ...blankPlan(), ...extra });

describe('the plan Claude writes', () => {
  it('holds every kind of step and gives the same flow back', () => {
    const form = everyStep();
    const made = planOf('flow-1', form);
    for (const group of PLAN_GROUPS) expect([group, made[group].length > 0]).toEqual([group, true]);
    expect(applyPlan(made, form, 'New flow')).toEqual(form);
    expect(flowChanges(form, applyPlan(made, form, 'New flow'))).toEqual({ added: [], changed: [], removed: [], settings: false });
  });

  it('builds the same flow from nothing, apart from ids that only the editor sees and the places on the map', () => {
    const form = everyStep();
    const fresh = applyPlan(planOf('', form), null, 'New flow');
    expect(fresh.definition.steps.map((step) => step.id).sort()).toEqual(form.definition.steps.map((step) => step.id).sort());
    expect(flowFormSchema.safeParse(fresh).success).toBe(true);
    expect(fresh.definition.settings).toEqual(form.definition.settings);
    expect(fresh.definition.start).toBe('hello');
    expect(planOf('', fresh)).toEqual({ ...planOf('', form), ...Object.fromEntries(PLAN_GROUPS.map((group) => [group, expect.any(Array)])) });
    for (const step of form.definition.steps) {
      const again = stepById(fresh.definition, step.id);
      expect(again?.kind).toBe(step.kind);
      expect(again?.name).toBe(step.name);
    }
  });

  it('changes only what the answer names and keeps the ids, the places and what the plan cannot say', () => {
    const form = everyStep();
    const answer = plan({
      ...planOf('flow-1', form),
      ...Object.fromEntries(PLAN_GROUPS.map((group) => [group, []])),
      remove: ['goods'],
      messages: [{ id: 'hello', name: 'Hello', mark: 'Welcome', media: 'none', title: '', mediaUrl: '', filename: '', text: 'Good day {{first_name}}', footer: '', next: 'intro' }, { id: 'intro', name: 'Intro', mark: '', media: 'none', title: '', mediaUrl: '', filename: '', text: 'We begin.', footer: '', next: 'pick' }],
    });
    const next = applyPlan(answer, form, 'New flow');
    expect(flowChanges(form, next)).toEqual({ added: ['intro'], changed: ['hello'], removed: ['goods'], settings: false });
    const hello = stepById(next.definition, 'hello');
    expect(hello).toMatchObject({ x: 0, y: 0, text: 'Good day {{first_name}}', next: 'intro', onFail: 'end' });
    const intro = stepById(next.definition, 'intro');
    expect(intro?.x).not.toBeNull();
    expect(intro?.y).not.toBeNull();
    const pick = stepById(next.definition, 'pick');
    expect(pick).toEqual(stepById(form.definition, 'pick'));
  });

  it('keeps the id of an option while its text or its place changes', () => {
    const form = everyStep();
    const now = planOf('flow-1', form);
    const buttons = now.buttons.map((step) => ({ ...step, options: [{ label: 'Cards', value: '', to: 'cards' }, { label: 'See the list', value: 'list', to: 'rows' }, { label: 'Stop', value: '', to: '@stop' }] }));
    const next = applyPlan({ ...now, buttons }, form, 'New flow');
    const pick = stepById(next.definition, 'pick');
    const options = pick?.kind === 'message' && pick.action.type === 'buttons' ? pick.action.options : [];
    expect(options.find((option) => option.label === 'Cards')?.id).toBe('b');
    expect(options.find((option) => option.label === 'Stop')?.id).toBe('c');
    expect(new Set(options.map((option) => option.id)).size).toBe(3);
  });

  it('repairs what a model gets wrong: names, targets, numbers and double ids', () => {
    const form = applyPlan(
      plan({
        name: '  Sample  ',
        words: ['DEMO', 'demo', '  demo ', 'Go  now'],
        start: 'nowhere',
        idleMinutes: 1,
        questions: [
          { id: 'Ask Name', name: 'Name', mark: '', text: 'Your name?', type: 'text', saveAs: 'Full Name', min: '', max: 'many', retry: '', tries: 0, next: 'bye', onFail: '@End', lateMinutes: 0, lateTo: '' },
          { id: 'Ask Name', name: 'Mail', mark: '', text: 'Hi {{Full Name}}, your e-mail? {{ first_name | there }}', type: 'email', saveAs: 'e-mail', min: '', max: '', retry: '', tries: 99, next: '@MENU', onFail: '', lateMinutes: 0.4, lateTo: '' },
        ],
        ends: [{ id: 'bye', name: 'Bye', mark: '', text: 'Bye {{Full Name|friend}}' }],
      }),
      null,
      'New flow',
    );
    const { steps, settings, start } = form.definition;
    expect(form.name).toBe('Sample');
    expect(settings.words).toEqual(['DEMO', 'Go now']);
    expect(settings.idleMinutes).toBe(5);
    expect(new Set(steps.map((step) => step.id)).size).toBe(3);
    expect(start).toBe(steps[0].id);
    const [first, second, bye] = steps;
    expect(first).toMatchObject({ kind: 'ask', saveAs: 'full_name', next: bye.id, onFail: '', tries: 3, max: null });
    expect(second).toMatchObject({ kind: 'ask', saveAs: 'e_mail', next: '@menu', tries: 10, timeout: { minutes: 1, to: '' } });
    expect(second.kind === 'ask' && second.text).toBe('Hi {{full_name}}, your e-mail? {{ first_name | there }}');
    expect(bye.kind === 'end' && bye.text).toBe('Bye {{full_name|friend}}');
    expect(blocking(checkFlow(form.definition))).toEqual([]);
  });

  it('links flows that were made together', () => {
    const form = everyStep();
    const linked = relink(form.definition, new Map([['flow-2', 'real-id']]));
    const step = stepById(linked, 'other');
    expect(step?.kind === 'flow' && step.flow).toBe('real-id');
    expect(relink(form.definition, new Map())).toEqual(form.definition);
  });

  it('describes its own shape for an engine without schemas', () => {
    const schema = JSON.parse(FLOW_DESIGN_JSON_SCHEMA) as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties)).toEqual(['summary', 'questions', 'outside', 'flows']);
    for (const group of PLAN_GROUPS) expect(FLOW_DESIGN_JSON_SHAPE).toContain(`"${group}"`);
    expect(flowDesignSchema.safeParse({ summary: '', questions: [], outside: 'keep', flows: [blankPlan()] }).success).toBe(true);
  });

  it('shows Claude the current flow without the empty fields, and never more than it may return', () => {
    const form = everyStep();
    const json = planJson('flow-1', form);
    expect(json).not.toContain('"footer":""');
    expect(json).toContain('"id":"flow-1"');
    expect(json).not.toContain('"x":');
    const instruction = designInstruction({ current: [], only: false });
    expect(instruction).toContain(String(MAX_DESIGN_FLOWS));
    expect(designInstruction({ current: [{ id: 'flow-1', form }], only: true })).not.toBe(instruction);
    expect(designContext).toBeTypeOf('function');
  });
});
