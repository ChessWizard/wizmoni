import { z } from 'zod';
import { BOT_TEXT_MAX } from '../bots/limits';
import type { FlowClosed } from './schedule';

export const STEP_KINDS = ['message', 'ask', 'form', 'template', 'branch', 'set', 'request', 'claude', 'wait', 'verify', 'notify', 'handoff', 'flow', 'end'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export const HEADER_KINDS = ['none', 'text', 'image', 'video', 'document', 'audio'] as const;
export type HeaderKind = (typeof HEADER_KINDS)[number];

export const ACTION_TYPES = ['none', 'buttons', 'list', 'link', 'cards', 'products'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const ASK_TYPES = ['text', 'number', 'email', 'phone', 'date', 'link', 'photo', 'location', 'contact'] as const;
export type AskType = (typeof ASK_TYPES)[number];

export const FIELD_TYPES = ['choice', 'choices', 'text', 'paragraph', 'number', 'email', 'phone', 'date', 'consent'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const TEMPLATE_CATEGORIES = ['utility', 'marketing', 'authentication'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export const TEMPLATE_BUTTONS = ['reply', 'link', 'copy', 'phone', 'form', 'contact', 'call', 'catalog', 'products', 'other'] as const;
export type TemplateButtonType = (typeof TEMPLATE_BUTTONS)[number];

export const TEMPLATE_HEADERS = ['none', 'text', 'image', 'video', 'document', 'location', 'product'] as const;
export type TemplateHeaderKind = (typeof TEMPLATE_HEADERS)[number];

export const RULE_OPS = ['is', 'isnt', 'contains', 'oneof', 'gt', 'lt', 'filled', 'empty'] as const;
export type RuleOp = (typeof RULE_OPS)[number];

export const VALUE_TYPES = ['text', 'code', 'add', 'time', 'clear'] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export const REQUEST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type RequestMethod = (typeof REQUEST_METHODS)[number];

export const CLAUDE_USES = ['answer', 'write', 'pick'] as const;
export type ClaudeUse = (typeof CLAUDE_USES)[number];

export const WAIT_FOR = ['time', 'open', 'delivered', 'read', 'event'] as const;
export type WaitFor = (typeof WAIT_FOR)[number];

export const WAIT_UNITS = ['seconds', 'minutes', 'hours'] as const;
export type WaitUnit = (typeof WAIT_UNITS)[number];

export const OFF_POLICIES = ['answer', 'repeat', 'leave'] as const;
export type OffPolicy = (typeof OFF_POLICIES)[number];

export const MATCH_MODES = ['exact', 'contains'] as const;
export type MatchMode = (typeof MATCH_MODES)[number];

export const JUMPS = ['@menu', '@start', '@back', '@stop', '@end'] as const;
export type Jump = (typeof JUMPS)[number];

export const WA = {
  text: 4096,
  body: 1024,
  caption: 1024,
  header: 60,
  footer: 60,
  button: 20,
  buttons: 3,
  rowTitle: 24,
  rowText: 72,
  sectionTitle: 24,
  rows: 10,
  cardsMin: 2,
  cardsMax: 10,
  cardText: 160,
  cardButtons: 2,
  cardButton: 25,
  formButton: 30,
  formTrigger: 25,
  formOption: 30,
  templateButton: 40,
  templateButtons: 10,
  copyCode: 20,
  offerText: 16,
  offerBody: 600,
  offerCode: 15,
  loginCode: 15,
  products: 30,
} as const;

export const MAX_FLOWS = 40;
export const MAX_STEPS = 200;
export const FLOW_NAME_MAX = 80;
export const FLOW_DESCRIPTION_MAX = 300;
export const FLOW_WHEN_MAX = 400;
export const MAX_WORDS = 20;
export const WORD_MAX = 60;
export const STEP_NAME_MAX = 80;
export const MARK_MAX = 60;
export const MAX_FLOW_BYTES = 600_000;
export const IDLE_DEFAULT_MINUTES = 1440;
export const TIMEOUT_MAX_MINUTES = 43_200;

export const STEP_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const VAR_NAME = /^[a-z][a-z0-9_]{0,39}$/;
export const SECRET_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export const SYSTEM_VARS = ['first_name', 'name', 'phone', 'bot', 'ref', 'date', 'time', 'hour', 'weekday', 'answer', 'last_status', 'last_status_time', 'last_sent_time', 'completed', 'completed_count', 'event_link'] as const;
export type SystemVar = (typeof SYSTEM_VARS)[number];

const id = z.string().trim().regex(STEP_ID, 'botflow.error.id');
const target = z.string().trim().max(64).default('');
const text = (max: number) => z.string().max(max, 'botflow.error.long').default('');
const variable = z
  .string()
  .trim()
  .max(40)
  .refine((value) => value === '' || VAR_NAME.test(value), 'botflow.error.variable')
  .default('');

export const optionSchema = z.object({ id, label: text(200), text: text(400), value: text(300), to: target });
export type FlowOption = z.infer<typeof optionSchema>;

export const headerSchema = z.object({ kind: z.enum(HEADER_KINDS).default('none'), text: text(300), url: text(2000), filename: text(240) });
export type FlowHeader = z.infer<typeof headerSchema>;

export const templateHeaderSchema = headerSchema.extend({
  kind: z.enum(TEMPLATE_HEADERS).catch('none').default('none'),
  lat: text(200),
  lng: text(200),
  place: text(300),
  address: text(400),
  catalog: text(64),
  product: text(200),
});
export type TemplateHeader = z.infer<typeof templateHeaderSchema>;

export const cardSchema = z.object({
  id,
  title: text(120),
  video: z.boolean().default(false),
  url: text(2000),
  text: text(600),
  options: z.array(optionSchema).max(4).default([]),
  linkLabel: text(100),
  linkUrl: text(2000),
});
export type FlowCard = z.infer<typeof cardSchema>;

export const sectionSchema = z.object({ title: text(120), options: z.array(optionSchema).max(30).default([]) });
export type FlowSection = z.infer<typeof sectionSchema>;

export const productSchema = z.object({ section: text(120), id: text(120), name: text(200) });
export type FlowProduct = z.infer<typeof productSchema>;

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('buttons'), options: z.array(optionSchema).max(10).default([]) }),
  z.object({ type: z.literal('list'), button: text(100), sections: z.array(sectionSchema).max(10).default([]) }),
  z.object({ type: z.literal('link'), label: text(100), url: text(2000), track: z.boolean().default(false) }),
  z.object({ type: z.literal('cards'), links: z.boolean().default(false), cards: z.array(cardSchema).max(12).default([]) }),
  z.object({ type: z.literal('products'), view: z.enum(['one', 'list', 'catalog']).default('list'), catalog: text(64), items: z.array(productSchema).max(40).default([]) }),
]);
export type FlowAction = z.infer<typeof actionSchema>;

export const timeoutSchema = z.object({ minutes: z.number().int().min(1).max(TIMEOUT_MAX_MINUTES), to: target });
export type FlowTimeout = z.infer<typeof timeoutSchema>;

const base = {
  id,
  name: text(STEP_NAME_MAX),
  mark: text(MARK_MAX),
  x: z.number().min(-20_000).max(20_000).nullable().default(null),
  y: z.number().min(-20_000).max(20_000).nullable().default(null),
};
const noHeader = { kind: 'none' as const, text: '', url: '', filename: '' };

export const messageStepSchema = z.object({
  ...base,
  kind: z.literal('message'),
  header: headerSchema.default(noHeader),
  text: text(8000),
  footer: text(300),
  action: actionSchema.default({ type: 'none' }),
  saveAs: variable,
  next: target,
  onFail: target,
  timeout: timeoutSchema.nullable().default(null),
});

export const askStepSchema = z.object({
  ...base,
  kind: z.literal('ask'),
  text: text(8000),
  type: z.enum(ASK_TYPES).default('text'),
  saveAs: variable,
  min: z.number().nullable().default(null),
  max: z.number().nullable().default(null),
  retry: text(1000),
  tries: z.number().int().min(1).max(10).default(3),
  next: target,
  onFail: target,
  timeout: timeoutSchema.nullable().default(null),
});

export const fieldSchema = z.object({
  id: z.string().trim().regex(VAR_NAME, 'botflow.error.variable'),
  label: text(200),
  type: z.enum(FIELD_TYPES).default('choice'),
  required: z.boolean().default(true),
  options: z.array(z.object({ id, label: text(200) })).max(20).default([]),
});
export type FormField = z.infer<typeof fieldSchema>;

export const screenSchema = z.object({ title: text(120), text: text(1000), button: text(100), fields: z.array(fieldSchema).max(12).default([]) });
export type FormScreen = z.infer<typeof screenSchema>;

export const formStepSchema = z.object({
  ...base,
  kind: z.literal('form'),
  mode: z.enum(['chat', 'native']).default('chat'),
  header: headerSchema.default(noHeader),
  text: text(4000),
  footer: text(300),
  button: text(100),
  formId: text(64),
  draft: z.boolean().default(false),
  screens: z.array(screenSchema).max(8).default([]),
  next: target,
  onFail: target,
  timeout: timeoutSchema.nullable().default(null),
});

export const templateButtonSchema = z.object({
  id,
  type: z.enum(TEMPLATE_BUTTONS).default('reply'),
  label: text(100),
  value: text(300),
  to: target,
  url: text(2000),
  track: z.boolean().default(false),
  phone: text(40),
  formId: text(64),
  screen: text(120),
});
export type TemplateButton = z.infer<typeof templateButtonSchema>;

export const templateStepSchema = z.object({
  ...base,
  kind: z.literal('template'),
  template: text(512),
  language: z.string().trim().max(10).default('tr'),
  category: z.enum(TEMPLATE_CATEGORIES).default('utility'),
  named: z.boolean().default(false),
  header: templateHeaderSchema.default(() => templateHeaderSchema.parse({})),
  text: text(4000),
  values: z.record(z.string().max(120), z.string().max(1024, 'botflow.error.long')).default({}),
  footer: text(300),
  buttons: z.array(templateButtonSchema).max(12).default([]),
  products: z.array(productSchema).max(40).default([]),
  cards: z.array(cardSchema).max(12).default([]),
  offer: text(100),
  offerMinutes: z.number().int().min(0).max(TIMEOUT_MAX_MINUTES).default(0),
  code: text(200),
  saveAs: variable,
  next: target,
  onFail: target,
  timeout: timeoutSchema.nullable().default(null),
});

export const conditionSchema = z.object({ name: z.string().trim().max(40).default(''), op: z.enum(RULE_OPS).default('is'), value: text(500) });
export type FlowCondition = z.infer<typeof conditionSchema>;

export const ruleSchema = z.object({ id, label: text(120), all: z.boolean().default(true), when: z.array(conditionSchema).max(10).default([]), to: target });
export type FlowRule = z.infer<typeof ruleSchema>;

export const branchStepSchema = z.object({ ...base, kind: z.literal('branch'), rules: z.array(ruleSchema).max(20).default([]), next: target });

export const assignSchema = z.object({ name: variable, type: z.enum(VALUE_TYPES).default('text'), value: text(2000), secret: z.boolean().default(false) });
export type FlowAssign = z.infer<typeof assignSchema>;

export const setStepSchema = z.object({ ...base, kind: z.literal('set'), values: z.array(assignSchema).max(20).default([]), next: target });

export const requestStepSchema = z.object({
  ...base,
  kind: z.literal('request'),
  method: z.enum(REQUEST_METHODS).default('GET'),
  url: text(2000),
  headers: z.array(z.object({ name: text(120), value: text(2000) })).max(20).default([]),
  body: text(20_000),
  save: z.array(z.object({ path: text(200), name: variable })).max(40).default([]),
  sample: text(20_000),
  next: target,
  onFail: target,
});

export const claudeStepSchema = z.object({
  ...base,
  kind: z.literal('claude'),
  use: z.enum(CLAUDE_USES).default('answer'),
  instruction: text(BOT_TEXT_MAX),
  saveAs: variable,
  options: z.array(optionSchema).max(20).default([]),
  sample: text(2000),
  next: target,
  onFail: target,
});

export const waitStepSchema = z.object({
  ...base,
  kind: z.literal('wait'),
  until: z.enum(WAIT_FOR).default('time'),
  amount: z.number().int().min(1).max(100_000).default(2),
  unit: z.enum(WAIT_UNITS).default('seconds'),
  next: target,
  late: target,
});

export const verifyStepSchema = z.object({
  ...base,
  kind: z.literal('verify'),
  template: text(512),
  language: z.string().trim().max(10).default('tr'),
  text: text(2000),
  button: text(100),
  length: z.number().int().min(4).max(8).default(6),
  minutes: z.number().int().min(1).max(60).default(5),
  tries: z.number().int().min(1).max(10).default(5),
  pageTitle: text(120),
  pageText: text(600),
  next: target,
  onFail: target,
});

export const notifyStepSchema = z.object({ ...base, kind: z.literal('notify'), text: text(1000), next: target });

export const handoffStepSchema = z.object({ ...base, kind: z.literal('handoff'), text: text(2000), reason: text(1000) });

export const flowStepSchema = z.object({ ...base, kind: z.literal('flow'), flow: z.string().trim().max(64).default(''), returns: z.boolean().default(false), next: target });

export const endStepSchema = z.object({ ...base, kind: z.literal('end'), text: text(4000) });

export const stepSchema = z.discriminatedUnion('kind', [
  messageStepSchema,
  askStepSchema,
  formStepSchema,
  templateStepSchema,
  branchStepSchema,
  setStepSchema,
  requestStepSchema,
  claudeStepSchema,
  waitStepSchema,
  verifyStepSchema,
  notifyStepSchema,
  handoffStepSchema,
  flowStepSchema,
  endStepSchema,
]);
export type FlowStep = z.infer<typeof stepSchema>;
export type StepOf<K extends StepKind> = Extract<FlowStep, { kind: K }>;

const words = z
  .array(z.string().trim().max(WORD_MAX))
  .max(MAX_WORDS)
  .default([])
  .transform((list) => [...new Set(list.filter(Boolean))]);

export const flowSettingsSchema = z.object({
  words,
  match: z.enum(MATCH_MODES).default('exact'),
  when: text(FLOW_WHEN_MAX),
  offer: z.boolean().default(true),
  label: text(60),
  hint: text(200),
  menuWords: words,
  menuTo: target,
  backWords: words,
  stopWords: words,
  stopText: text(1000),
  off: z.enum(OFF_POLICIES).default('answer'),
  offText: text(1000),
  idleMinutes: z.number().int().min(5).max(TIMEOUT_MAX_MINUTES).default(IDLE_DEFAULT_MINUTES),
});
export type FlowSettings = z.infer<typeof flowSettingsSchema>;

export const flowDefinitionSchema = z.object({
  settings: flowSettingsSchema.default(() => flowSettingsSchema.parse({})),
  start: target,
  steps: z.array(stepSchema).max(MAX_STEPS, 'botflow.error.steps').default([]),
});
export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;

export const flowFormSchema = z.object({
  name: z.string().trim().min(1, 'botflow.error.name').max(FLOW_NAME_MAX, 'botflow.error.name'),
  description: z.string().trim().max(FLOW_DESCRIPTION_MAX, 'botflow.error.description').default(''),
  definition: flowDefinitionSchema,
});
export type FlowForm = z.infer<typeof flowFormSchema>;

export interface FlowView {
  id: string;
  name: string;
  description?: string;
  definition: FlowDefinition;
  closed?: FlowClosed | null;
}

export function shapeOf(definition: FlowDefinition): string {
  return JSON.stringify({ ...definition, steps: definition.steps.map((step) => ({ ...step, x: null, y: null })) });
}

export function isJump(value: string): value is Jump {
  return (JUMPS as readonly string[]).includes(value);
}

export function stepById(definition: Pick<FlowDefinition, 'steps'>, stepId: string): FlowStep | null {
  return definition.steps.find((step) => step.id === stepId) ?? null;
}

export function newStep<K extends StepKind>(kind: K, stepId: string, extra: Partial<StepOf<K>> = {}): StepOf<K> {
  return stepSchema.parse({ ...extra, kind, id: stepId }) as StepOf<K>;
}

export function emptyFlow(): FlowDefinition {
  return flowDefinitionSchema.parse({});
}

export interface Exit {
  key: string;
  role: 'option' | 'next' | 'fail' | 'late' | 'rule' | 'else';
  label: string;
  to: string;
}

export function formOf(definition: Pick<FlowDefinition, 'steps'>, step: FlowStep): StepOf<'form'> | null {
  if (step.kind === 'form') return step;
  if (step.kind !== 'template') return null;
  const ids = step.buttons.filter((button) => button.type === 'form' && button.formId.trim()).map((button) => button.formId.trim());
  return definition.steps.find((item): item is StepOf<'form'> => item.kind === 'form' && ids.includes(item.formId.trim())) ?? null;
}

export function optionsOf(step: FlowStep): FlowOption[] {
  if (step.kind === 'message') {
    if (step.action.type === 'buttons') return step.action.options;
    if (step.action.type === 'list') return step.action.sections.flatMap((section) => section.options);
    if (step.action.type === 'cards' && !step.action.links) return step.action.cards.flatMap((card) => card.options.map((option) => ({ ...option, value: option.value || card.title })));
    return [];
  }
  if (step.kind === 'template') {
    const replies = step.buttons.filter((button) => button.type === 'reply').map((button) => ({ id: button.id, label: button.label, text: '', value: button.value, to: button.to }));
    return [...replies, ...step.cards.flatMap((card) => card.options.map((option) => ({ ...option, value: option.value || card.title })))];
  }
  if (step.kind === 'claude' && step.use === 'pick') return step.options;
  return [];
}

export function waitsForChoice(step: FlowStep): boolean {
  return (step.kind === 'message' || step.kind === 'template') && optionsOf(step).length > 0;
}

export function takesOrders(step: FlowStep): boolean {
  if (step.kind === 'message') return step.action.type === 'products';
  return step.kind === 'template' && step.category !== 'authentication' && (step.header.kind === 'product' || step.buttons.some((button) => button.type === 'catalog' || button.type === 'products'));
}

export function waitsForAnswer(step: FlowStep): boolean {
  return step.kind === 'template' && (takesOrders(step) || step.buttons.some((button) => button.type === 'form' || button.type === 'contact'));
}

function hasNext(step: FlowStep): boolean {
  if (step.kind === 'handoff' || step.kind === 'end' || step.kind === 'branch') return false;
  if (step.kind === 'flow') return step.returns;
  if (step.kind === 'claude') return step.use !== 'pick';
  if (step.kind === 'message') return !waitsForChoice(step);
  if (step.kind === 'template') return !waitsForChoice(step) || waitsForAnswer(step);
  return true;
}

export function exitsOf(step: FlowStep): Exit[] {
  const out: Exit[] = [];
  const cards = step.kind === 'message' && step.action.type === 'cards' && !step.action.links ? step.action.cards : step.kind === 'template' ? step.cards : [];
  const titled = new Map(cards.flatMap((card) => card.options.map((option) => [option.id, card.title] as const)));
  for (const option of optionsOf(step)) out.push({ key: `option:${option.id}`, role: 'option', label: titled.get(option.id) || option.label, to: option.to });
  if (step.kind === 'branch') {
    for (const rule of step.rules) out.push({ key: `rule:${rule.id}`, role: 'rule', label: rule.label, to: rule.to });
    out.push({ key: 'next', role: 'else', label: '', to: step.next });
  } else if (hasNext(step) && 'next' in step) out.push({ key: 'next', role: 'next', label: '', to: step.next });
  if ('onFail' in step && step.onFail) out.push({ key: 'fail', role: 'fail', label: '', to: step.onFail });
  if ('timeout' in step && step.timeout) out.push({ key: 'late', role: 'late', label: '', to: step.timeout.to });
  if (step.kind === 'wait' && step.until !== 'time') out.push({ key: 'late', role: 'late', label: '', to: step.late });
  return out;
}

export function retarget(step: FlowStep, change: (to: string) => string): FlowStep {
  const option = <T extends { to: string }>(item: T): T => ({ ...item, to: change(item.to) });
  const card = (item: FlowCard): FlowCard => ({ ...item, options: item.options.map(option) });
  const out = { ...step } as FlowStep & { next?: string; onFail?: string; late?: string; timeout?: FlowTimeout | null };
  if ('next' in out && typeof out.next === 'string') out.next = change(out.next);
  if ('onFail' in out && typeof out.onFail === 'string') out.onFail = change(out.onFail);
  if ('late' in out && typeof out.late === 'string') out.late = change(out.late);
  if ('timeout' in out && out.timeout) out.timeout = { ...out.timeout, to: change(out.timeout.to) };
  if (out.kind === 'message') {
    if (out.action.type === 'buttons') out.action = { ...out.action, options: out.action.options.map(option) };
    else if (out.action.type === 'list') out.action = { ...out.action, sections: out.action.sections.map((section) => ({ ...section, options: section.options.map(option) })) };
    else if (out.action.type === 'cards') out.action = { ...out.action, cards: out.action.cards.map(card) };
  } else if (out.kind === 'template') {
    out.buttons = out.buttons.map(option);
    out.cards = out.cards.map(card);
  } else if (out.kind === 'branch') out.rules = out.rules.map(option);
  else if (out.kind === 'claude') out.options = out.options.map(option);
  return out;
}

export function setExit(step: FlowStep, key: string, to: string): FlowStep {
  const [role, rest = ''] = key.split(/:(.*)/s);
  const option = <T extends { id: string; to: string }>(item: T): T => (item.id === rest ? { ...item, to } : item);
  const card = (item: FlowCard): FlowCard => ({ ...item, options: item.options.map(option) });
  if (role === 'next' && 'next' in step) return { ...step, next: to };
  if (role === 'fail' && 'onFail' in step) return { ...step, onFail: to };
  if (role === 'late') {
    if (step.kind === 'wait') return { ...step, late: to };
    if ('timeout' in step && step.timeout) return { ...step, timeout: { ...step.timeout, to } };
    return step;
  }
  if (role === 'rule' && step.kind === 'branch') return { ...step, rules: step.rules.map(option) };
  if (role !== 'option') return step;
  if (step.kind === 'message') {
    if (step.action.type === 'buttons') return { ...step, action: { ...step.action, options: step.action.options.map(option) } };
    if (step.action.type === 'list') return { ...step, action: { ...step.action, sections: step.action.sections.map((section) => ({ ...section, options: section.options.map(option) })) } };
    if (step.action.type === 'cards') return { ...step, action: { ...step.action, cards: step.action.cards.map(card) } };
    return step;
  }
  if (step.kind === 'template') return { ...step, buttons: step.buttons.map(option), cards: step.cards.map(card) };
  if (step.kind === 'claude') return { ...step, options: step.options.map(option) };
  return step;
}

export function renameStep(definition: FlowDefinition, from: string, to: string): FlowDefinition {
  const swap = (value: string) => (value === from ? to : value);
  return {
    ...definition,
    start: swap(definition.start),
    settings: { ...definition.settings, menuTo: swap(definition.settings.menuTo) },
    steps: definition.steps.map((step) => retarget(step.id === from ? { ...step, id: to } : step, swap)),
  };
}

export function removeStep(definition: FlowDefinition, stepId: string): FlowDefinition {
  const gone = stepById(definition, stepId);
  const after = gone && 'next' in gone && gone.next !== stepId ? gone.next : '';
  const swap = (value: string) => (value === stepId ? after : value);
  return {
    ...definition,
    start: definition.start === stepId ? after || definition.steps.find((step) => step.id !== stepId)?.id || '' : definition.start,
    settings: { ...definition.settings, menuTo: definition.settings.menuTo === stepId ? '' : definition.settings.menuTo },
    steps: definition.steps.filter((step) => step.id !== stepId).map((step) => retarget(step, swap)),
  };
}

export function freeId(taken: Iterable<string>, base: string): string {
  const used = new Set(taken);
  const root = base.replace(/-?\d+$/, '').slice(0, 34) || 'step';
  if (!used.has(root) && STEP_ID.test(root)) return root;
  for (let index = 2; ; index += 1) {
    const candidate = `${root}-${index}`;
    if (!used.has(candidate)) return candidate;
  }
}

export function idFrom(label: string, fallback: string): string {
  const value = label
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/, '');
  return STEP_ID.test(value) ? value : fallback;
}

export function varFrom(label: string, fallback: string): string {
  const value = idFrom(label, fallback).replace(/-/g, '_').replace(/^[^a-z]+/, '');
  return VAR_NAME.test(value) ? value : fallback;
}

export function reachable(definition: FlowDefinition): Set<string> {
  const seen = new Set<string>();
  const queue = [definition.start, definition.settings.menuTo].filter(Boolean);
  while (queue.length) {
    const next = queue.pop() as string;
    if (seen.has(next)) continue;
    const step = stepById(definition, next);
    if (!step) continue;
    seen.add(next);
    for (const exit of exitsOf(step)) if (exit.to && !isJump(exit.to)) queue.push(exit.to);
  }
  return seen;
}

export function linkedFlows(definition: FlowDefinition): string[] {
  return [...new Set(definition.steps.flatMap((step) => (step.kind === 'flow' && step.flow ? [step.flow] : [])))];
}

export function sendsTemplates(definition: Pick<FlowDefinition, 'steps'>): boolean {
  return definition.steps.some((step) => (step.kind === 'template' || step.kind === 'verify') && step.template.trim() !== '');
}

export function savedVariables(definition: FlowDefinition): string[] {
  const out = new Set<string>();
  for (const step of definition.steps) {
    if ('saveAs' in step && step.saveAs) out.add(step.saveAs);
    if (step.kind === 'ask' && step.saveAs) {
      if (step.type === 'location') for (const part of ['lat', 'lng', 'address']) out.add(`${step.saveAs}_${part}`);
      if (step.type === 'contact') out.add(`${step.saveAs}_name`);
    }
    if (step.kind === 'set') for (const value of step.values) if (value.name && value.type !== 'clear') out.add(value.name);
    if (step.kind === 'form') for (const screen of step.screens) for (const field of screen.fields) out.add(field.id);
    if (step.kind === 'request') for (const item of step.save) if (item.name) out.add(item.name);
    if (step.kind === 'template' && step.offerMinutes) out.add('offer_until');
    if (step.kind === 'template' && step.buttons.some((button) => button.type === 'contact')) {
      out.add('contact_name');
      out.add('contact_phone');
    }
    if (takesOrders(step)) {
      out.add('order_items');
      out.add('order_total');
      out.add('order_note');
    }
  }
  return [...out].sort();
}

export function secretVariables(definition: FlowDefinition): Set<string> {
  return new Set(definition.steps.flatMap((step) => (step.kind === 'set' ? step.values.filter((value) => value.secret && value.name).map((value) => value.name) : [])));
}
