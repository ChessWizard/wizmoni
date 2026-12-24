import { describe, expect, it } from 'vitest';
import { addStep, connect, copyStep, freeName, moveStep, openExit, patchStep } from '@/core/botflow/edit';
import { boxesOf } from '@/core/botflow/layout';
import type { FlowForm } from '@/core/botflow/model';
import { STEP_KINDS, emptyFlow, exitsOf, stepById } from '@/core/botflow/model';
import { parseDraft } from '@/features/bots/flows/draft';
import { fitsFlowFile, flowFile, readFlowFile } from '@/features/bots/flows/new-flow';
import type { History } from '@/features/bots/flows/state';
import { reduceHistory, sameForm } from '@/features/bots/flows/state';
import { everyStep } from './fixtures/bot-flow';

const start = (form: FlowForm): History => ({ past: [], now: form, future: [], tag: null, at: 0 });
const named = (form: FlowForm, name: string): FlowForm => ({ ...form, name });

describe('editing on the map', () => {
  it('puts a new step between two connected ones', () => {
    const { definition } = everyStep();
    const { definition: next, id } = addStep(definition, 'message', { from: 'hello', exit: 'next' });
    expect(stepById(next, 'hello')).toMatchObject({ next: id });
    expect(stepById(next, id)).toMatchObject({ kind: 'message', next: 'pick' });
    expect(next.steps).toHaveLength(definition.steps.length + 1);
  });

  it('adds every kind of step, with a free id and a free place', () => {
    let definition = emptyFlow();
    for (const kind of [...STEP_KINDS, ...STEP_KINDS]) definition = addStep(definition, kind, { language: 'en' }).definition;
    expect(new Set(definition.steps.map((step) => step.id)).size).toBe(STEP_KINDS.length * 2);
    expect(definition.start).toBe('message');
    const boxes = [...boxesOf(definition).values()];
    const overlapping = boxes.filter((a, index) => boxes.slice(index + 1).some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    expect(overlapping).toEqual([]);
    const names = definition.steps.flatMap((step) => (step.kind === 'ask' ? [step.saveAs] : step.kind === 'form' ? step.screens.flatMap((screen) => screen.fields.map((field) => field.id)) : []));
    expect(new Set(names).size).toBe(names.length);
  });

  it('finds the first exit that leads nowhere', () => {
    const { definition } = everyStep();
    expect(openExit(definition.steps[0])).toBeNull();
    const cut = connect(definition, 'pick', exitsOf(stepById(definition, 'pick')!)[1].key, '');
    expect(openExit(stepById(cut, 'pick')!)).toBe(exitsOf(stepById(definition, 'pick')!)[1].key);
  });

  it('leaves every step where it is when a connection changes on the map', () => {
    const { definition } = everyStep();
    const loose = { ...definition, steps: definition.steps.map((step) => ({ ...step, x: null, y: null })) };
    const before = [...boxesOf(loose).values()].map((box) => [box.id, box.x, box.y]);
    const cut = connect(loose, 'pick', exitsOf(stepById(loose, 'pick')!)[0].key, '');
    expect([...boxesOf(cut).values()].map((box) => [box.id, box.x, box.y])).toEqual(before);
  });

  it('copies, moves and changes one step without touching the others', () => {
    const { definition } = everyStep();
    const copied = copyStep(definition, 'pick');
    expect(copied && stepById(copied.definition, copied.id)).toMatchObject({ kind: 'message', name: 'Pick', text: 'What would you like to see?' });
    expect(copyStep(definition, 'nothing')).toBeNull();
    const moved = moveStep(definition, 'pick', 40, 80);
    expect(stepById(moved, 'pick')).toMatchObject({ x: 40, y: 80 });
    expect(stepById(moved, 'rows')).toEqual(stepById(definition, 'rows'));
    expect(stepById(patchStep(definition, 'end', { text: 'Bye' }), 'end')).toMatchObject({ text: 'Bye' });
    expect(freeName(['reply', 'reply_2'], 'reply')).toBe('reply_3');
  });
});

describe('undo and redo', () => {
  const form = everyStep();

  it('goes back and forth, and forgets the future after a new change', () => {
    let history = start(form);
    history = reduceHistory(history, { type: 'edit', form: named(form, 'A'), tag: null, at: 1 });
    history = reduceHistory(history, { type: 'edit', form: named(form, 'B'), tag: null, at: 2 });
    history = reduceHistory(history, { type: 'undo' });
    expect(history.now.name).toBe('A');
    history = reduceHistory(history, { type: 'redo' });
    expect(history.now.name).toBe('B');
    history = reduceHistory(history, { type: 'undo' });
    history = reduceHistory(history, { type: 'edit', form: named(form, 'C'), tag: null, at: 3 });
    expect(history.future).toEqual([]);
    expect(reduceHistory(history, { type: 'redo' })).toBe(history);
    history = reduceHistory(reduceHistory(history, { type: 'undo' }), { type: 'undo' });
    expect(history.now).toBe(form);
    expect(reduceHistory(history, { type: 'undo' })).toBe(history);
  });

  it('takes quick typing in one field as one change', () => {
    let history = start(form);
    for (const [index, name] of ['N', 'Ne', 'New'].entries()) history = reduceHistory(history, { type: 'edit', form: named(form, name), tag: 'flowName', at: 10_000 + index * 200 });
    expect(history.past).toHaveLength(1);
    history = reduceHistory(history, { type: 'edit', form: named(form, 'New name'), tag: 'flowName', at: 20_000 });
    expect(history.past).toHaveLength(2);
    history = reduceHistory(history, { type: 'edit', form: named(form, 'New name!'), tag: 'other', at: 20_100 });
    expect(history.past).toHaveLength(3);
    expect(reduceHistory(history, { type: 'edit', form: history.now, tag: null, at: 1 })).toBe(history);
    expect(reduceHistory(history, { type: 'reset', form })).toEqual(start(form));
  });

  it('compares flows by what they say', () => {
    expect(sameForm(form, everyStep())).toBe(true);
    expect(sameForm(form, named(form, 'Other'))).toBe(false);
  });
});

describe('flows outside the database', () => {
  const form = everyStep();

  it('writes a file another console can read, and refuses anything else', () => {
    expect(readFlowFile(flowFile([{ id: 'flow-1', ...form }]))).toEqual([form]);
    expect(readFlowFile(JSON.stringify(form))).toBeNull();
    expect(readFlowFile('{"kind":"something"}')).toBeNull();
    expect(readFlowFile('no json')).toBeNull();
    expect(readFlowFile(JSON.stringify({ kind: 'wizmoni-flow', version: 1, flows: [] }))).toBeNull();
    expect(readFlowFile(JSON.stringify({ kind: 'wizmoni-flow', version: 1, flows: [{ ...form, definition: { ...form.definition, steps: [{ id: 'x', kind: 'unknown' }] } }] }))).toBeNull();
  });

  it('gives choices that share an ID their own, so that a tap finds the right one', () => {
    const card = (id: string, to: string) => ({ id: 'card', title: id, options: [{ id: 'pick', label: 'Pick', to }] });
    const steps = [
      { id: 'cards', kind: 'message', text: 'x', action: { type: 'cards', cards: [card('one', 'a'), card('two', 'b')] } },
      { id: 'template', kind: 'template', template: 'x', buttons: [{ id: 'go', label: 'A', to: 'a' }, { id: 'go', label: 'B', to: 'b' }] },
      { id: 'branch', kind: 'branch', rules: [{ id: 'rule', to: 'a' }, { id: 'rule', to: 'b' }] },
    ];
    const [flow] = readFlowFile(JSON.stringify({ kind: 'wizmoni-flow', version: 1, flows: [{ name: 'Twice', definition: { start: 'cards', steps } }] })) ?? [];
    for (const step of flow.definition.steps) {
      const exits = exitsOf(step).filter((exit) => exit.role === 'option' || exit.role === 'rule');
      expect(new Set(exits.map((exit) => exit.key)).size).toBe(2);
      expect(exits.map((exit) => exit.to)).toEqual(['a', 'b']);
    }
  });

  it('keeps linked flows together in one file', () => {
    const survey = { id: 'flow-2', name: 'Survey', description: '', definition: { ...emptyFlow(), start: 'bye' } };
    const flows = readFlowFile(flowFile([{ id: 'flow-1', ...form }, survey]));
    expect(flows?.map((flow) => flow.name)).toEqual(['Every step', 'Survey']);
    const link = stepById(flows?.[0].definition ?? { steps: [] }, 'other');
    expect(link?.kind === 'flow' && link.flow).toBe('#2');
  });

  it('keeps the file of many flows small enough to be read again', () => {
    const size = (count: number) => {
      const file = flowFile(Array.from({ length: count }, (_, index) => ({ id: `flow-${index}`, name: `Flow ${index}`, description: '', definition: { ...emptyFlow(), start: 's0', steps: Array.from({ length: 200 }, (_, step) => ({ ...stepById(form.definition, 'end'), id: `s${step}`, text: 'ş'.repeat(140) })) as typeof form.definition.steps } })));
      return { file, spaced: file.includes('\n') };
    };
    expect(size(2)).toMatchObject({ spaced: true });
    const many = size(40);
    expect(many.spaced).toBe(false);
    expect(fitsFlowFile(many.file)).toBe(true);
    expect(readFlowFile(many.file)).toHaveLength(40);
    expect(fitsFlowFile('ş'.repeat(2_000_000))).toBe(false);
  });

  it('reads an unsaved draft of the browser only when it is whole', () => {
    expect(parseDraft(JSON.stringify({ revision: 3, at: 5, form }))).toEqual({ revision: 3, at: 5, form });
    expect(parseDraft(JSON.stringify({ revision: '3', at: 5, form }))).toBeNull();
    expect(parseDraft(JSON.stringify({ revision: 3, at: 5, form: { name: 'x' } }))).toBeNull();
    expect(parseDraft('{')).toBeNull();
    expect(parseDraft(null)).toBeNull();
  });
});
