import { NODE_W, ROW_GAP, nearSpot, nodeHeight, pinned } from './layout';
import type { FlowDefinition, FlowStep, StepKind, StepOf } from './model';
import { exitsOf, freeId, newStep, savedVariables, setExit, stepById } from './model';

export interface AddAt {
  from?: string | null;
  exit?: string | null;
  spot?: { x: number; y: number } | null;
  language?: string;
}

export function freeName(taken: readonly string[], base: string): string {
  if (!taken.includes(base)) return base;
  for (let index = 2; ; index += 1) if (!taken.includes(`${base}_${index}`)) return `${base}_${index}`;
}

export function openExit(step: FlowStep): string | null {
  return exitsOf(step).find((exit) => !exit.to && (exit.role === 'option' || exit.role === 'rule' || exit.role === 'next' || exit.role === 'else'))?.key ?? null;
}

function blankOf(kind: StepKind, definition: FlowDefinition, language: string): Partial<StepOf<StepKind>> {
  const names = savedVariables(definition);
  switch (kind) {
    case 'ask':
      return { saveAs: freeName(names, 'reply') };
    case 'form':
      return { screens: [{ title: '', text: '', button: '', fields: [{ id: freeName(names, 'field'), label: '', type: 'text', required: true, options: [] }] }] };
    case 'template':
    case 'verify':
      return { language };
    case 'branch':
      return { rules: [{ id: 'rule', label: '', all: true, when: [{ name: '', op: 'is', value: '' }], to: '' }] };
    case 'set':
      return { values: [{ name: '', type: 'text', value: '', secret: false }] };
    default:
      return {};
  }
}

export function addStep(definition: FlowDefinition, kind: StepKind, at: AddAt = {}): { definition: FlowDefinition; id: string } {
  const base = pinned(definition);
  const id = freeId(
    base.steps.map((step) => step.id),
    kind,
  );
  const from = at.from ? stepById(base, at.from) : null;
  const before = from && at.exit ? (exitsOf(from).find((exit) => exit.key === at.exit)?.to ?? '') : '';
  const spot = at.spot ?? nearSpot(base, from?.id ?? null);
  const made = newStep(kind, id, { ...blankOf(kind, base, at.language || 'tr'), x: spot.x, y: spot.y } as never) as FlowStep;
  const linked = before && exitsOf(made).some((exit) => exit.key === 'next') ? setExit(made, 'next', before) : made;
  return { id, definition: { ...base, start: base.start || id, steps: [...base.steps.map((step) => (from && at.exit && step.id === from.id ? setExit(step, at.exit, id) : step)), linked] } };
}

export function copyStep(definition: FlowDefinition, stepId: string): { definition: FlowDefinition; id: string } | null {
  const base = pinned(definition);
  const source = stepById(base, stepId);
  if (!source) return null;
  const id = freeId(
    base.steps.map((step) => step.id),
    source.id,
  );
  const copy = { ...structuredClone(source), id, x: (source.x ?? 0) + NODE_W / 8, y: (source.y ?? 0) + nodeHeight(source) + ROW_GAP };
  return { id, definition: { ...base, steps: [...base.steps, copy] } };
}

export function connect(definition: FlowDefinition, stepId: string, exit: string, to: string): FlowDefinition {
  const base = pinned(definition);
  return { ...base, steps: base.steps.map((step) => (step.id === stepId ? setExit(step, exit, to) : step)) };
}

function distinct<T extends { id: string }>(list: readonly T[], taken: Set<string>): T[] {
  return list.map((item) => {
    const id = taken.has(item.id) ? freeId(taken, item.id) : item.id;
    taken.add(id);
    return id === item.id ? item : { ...item, id };
  });
}

function keptValues(step: StepOf<'template'>, buttons: readonly { id: string }[], cards: readonly { id: string }[]): Record<string, string> {
  const values = { ...step.values };
  const copy = (part: string, before: string, after: string) => {
    if (before === after) return;
    for (const [key, value] of Object.entries(step.values)) if (key === `${part}.${before}` || key.startsWith(`${part}.${before}.`)) values[`${part}.${after}${key.slice(part.length + 1 + before.length)}`] = value;
  };
  buttons.forEach((button, index) => copy('button', step.buttons[index].id, button.id));
  cards.forEach((card, index) => copy('card', step.cards[index].id, card.id));
  return values;
}

export function distinctOptions(step: FlowStep): FlowStep {
  const taken = new Set<string>();
  if (step.kind === 'message') {
    const { action } = step;
    if (action.type === 'buttons') return { ...step, action: { ...action, options: distinct(action.options, taken) } };
    if (action.type === 'list') return { ...step, action: { ...action, sections: action.sections.map((section) => ({ ...section, options: distinct(section.options, taken) })) } };
    if (action.type === 'cards') return { ...step, action: { ...action, cards: distinct(action.cards, new Set()).map((card) => ({ ...card, options: distinct(card.options, taken) })) } };
    return step;
  }
  if (step.kind === 'template') {
    const buttons = distinct(step.buttons, taken);
    const cards = distinct(step.cards, new Set());
    return { ...step, buttons, cards: cards.map((card) => ({ ...card, options: distinct(card.options, taken) })), values: keptValues(step, buttons, cards) };
  }
  if (step.kind === 'branch') return { ...step, rules: distinct(step.rules, taken) };
  if (step.kind === 'claude') return { ...step, options: distinct(step.options, taken) };
  return step;
}

export function moveStep(definition: FlowDefinition, stepId: string, x: number, y: number): FlowDefinition {
  const base = pinned(definition);
  return { ...base, steps: base.steps.map((step) => (step.id === stepId ? { ...step, x, y } : step)) };
}

export function patchStep(definition: FlowDefinition, stepId: string, patch: Partial<FlowStep>): FlowDefinition {
  return { ...definition, steps: definition.steps.map((step) => (step.id === stepId ? ({ ...step, ...patch } as FlowStep) : step)) };
}
