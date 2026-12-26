import type { DeliveryState } from '../whatsapp/events';
import type { OutCard, OutHeader, OutMessage, OutOption, OutTemplateButton } from './message';
import { simplerOf } from './message';
import type { FlowAction, FlowCard, FlowCondition, FlowDefinition, FlowHeader, FlowOption, FlowStep, FlowView, FormField, RequestMethod, StepOf } from './model';
import { WA, formOf, optionsOf, secretVariables, stepById, waitsForChoice } from './model';
import { closedSaying } from './schedule';
import type { Lookup, TextFormat } from './text';
import { clip, codeFrom, fill, foldText, hasWord, isWord, numbered, plainValue, readPath, wordKey } from './text';

export const RUN_STATUSES = ['active', 'done', 'stopped', 'expired', 'handoff', 'failed', 'replaced'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const WAITING_FOR = ['choice', 'answer', 'field', 'form', 'order', 'time', 'open', 'delivered', 'read', 'event', 'verify'] as const;
export type WaitingFor = (typeof WAITING_FOR)[number];

export const FLOW_WORDS = [
  'pending',
  'sent',
  'delivered',
  'read',
  'failed',
  'choose',
  'skip',
  'skipHint',
  'accept',
  'decline',
  'several',
  'pick',
  'resume',
  'stopped',
  'verifyText',
  'verifyButton',
  'codeText',
  'retryText',
  'retryNumber',
  'retryEmail',
  'retryPhone',
  'retryDate',
  'retryLink',
  'retryPhoto',
  'retryLocation',
  'retryContact',
] as const;
export type FlowWord = (typeof FLOW_WORDS)[number];
export type FlowWords = Record<FlowWord, string>;

export interface CodeCheck {
  step: string;
  code: string;
  until: number;
  left: number;
}

export interface FlowState {
  flow: string;
  step: string;
  waiting: { for: WaitingFor; until: number | null } | null;
  vars: Record<string, string>;
  marks: string[];
  seen: Record<string, number>;
  trail: { flow: string; step: string }[];
  stack: { flow: string; to: string }[];
  ref: string;
  answer: string;
  tries: number;
  field: number;
  chat: boolean;
  check: CodeCheck | null;
  taps: { id: string; at: number }[];
  sent: { id: string; flow: string; step: string; at: number; plain?: boolean } | null;
  fails: number;
  tracked: string;
  opened: string[];
  inAt: number;
  startedAt: number;
}

export interface FlowRun {
  id: string;
  status: RunStatus;
  error: string | null;
  state: FlowState;
}

export type LinkKind = 'open' | 'verify' | 'event';

export interface FlowEnv {
  flows: ReadonlyMap<string, FlowView>;
  contact: { name: string; phone: string };
  bot: string;
  words: FlowWords;
  format: TextFormat;
  now(): number;
  random(): number;
  link(kind: LinkKind, step: string, part?: string): string;
  delivery(): { state: DeliveryState | null; at: number | null };
}

export interface FlowRequest {
  method: RequestMethod;
  url: string;
  headers: { name: string; value: string }[];
  body: string;
}

export type FlowEffect =
  | { type: 'send'; step: string; out: OutMessage; hide?: string[] }
  | { type: 'request'; step: string; request: FlowRequest; sample: string }
  | { type: 'claude'; step: string; use: 'answer' | 'write' | 'pick'; instruction: string; question: string; options: { id: string; label: string; text: string }[]; sample: string }
  | { type: 'sleep'; step: string; ms: number }
  | { type: 'notify'; step: string; text: string }
  | { type: 'handoff'; step: string; reason: string };

export type EffectResult = { ok: true; id?: string; plain?: boolean; text?: string; data?: unknown } | { ok: false; error: string };

export type FlowInput =
  | { type: 'text'; text: string }
  | { type: 'choice'; id: string; label: string; at?: number }
  | { type: 'form'; token: string; values: Record<string, unknown>; at?: number }
  | { type: 'location'; lat: number; lng: number; address: string }
  | { type: 'contact'; name: string; phone: string }
  | { type: 'order'; items: string; total: string }
  | { type: 'media'; media: string; id: string; caption: string }
  | { type: 'open'; step: string }
  | { type: 'event'; data: unknown }
  | { type: 'verify'; code: string }
  | { type: 'status' }
  | { type: 'failed'; error: string }
  | { type: 'time' };

export type Outcome = 'handled' | 'ignored' | 'unknown' | 'left' | 'verified' | 'wrong' | 'locked' | 'late';

export type Play<T = void> = Generator<FlowEffect, T, EffectResult>;

export const MAX_HOPS = 60;
export const INLINE_WAIT_MS = 20_000;
export const REPEAT_TAP_MS = 2_000;
export const MAX_FAILS = 3;
export const START_KEY = '@start';
export const OFFER_VAR = 'offer_until';
export const TRACK_VAR = 'link';
const MAX_TRAIL = 60;
const MAX_TAPS = 40;
const VALUE_MAX = 4000;

const UNIT_MS = { seconds: 1000, minutes: 60_000, hours: 3_600_000 } as const;
const RANK: Record<DeliveryState, number> = { sent: 1, delivered: 2, read: 3, failed: 0 };

export function optionKey(flow: string, step: string, option: string): string {
  return `wz:${flow}:${step}:${option}`;
}

export function readKey(value: string): { flow: string; step: string; option: string } | null {
  const match = /^wz:([^:]+):([^:]+):(.+)$/.exec(value);
  return match ? { flow: match[1], step: match[2], option: match[3] } : null;
}

export function newRun(id: string, flow: string, env: Pick<FlowEnv, 'now' | 'random'>, vars: Record<string, string> = {}): FlowRun {
  const at = env.now();
  return {
    id,
    status: 'active',
    error: null,
    state: {
      flow,
      step: '',
      waiting: null,
      vars: { ...vars },
      marks: [],
      seen: {},
      trail: [],
      stack: [],
      ref: codeFrom('??##??', env.random),
      answer: '',
      tries: 0,
      field: 0,
      chat: false,
      check: null,
      taps: [],
      sent: null,
      fails: 0,
      tracked: '',
      opened: [],
      inAt: at,
      startedAt: at,
    },
  };
}

function localParts(at: number, format: TextFormat): { hour: string; weekday: string } {
  const read = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(at));
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = read(format.timeZone);
  } catch {
    parts = read('UTC');
  }
  const day = parts.find((part) => part.type === 'weekday')?.value ?? 'Mon';
  return { hour: String(Number(parts.find((part) => part.type === 'hour')?.value ?? '0')), weekday: String(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(day) + 1) };
}

export function lookupOf(run: FlowRun, env: FlowEnv): Lookup {
  const { state } = run;
  return (name) => {
    if (Object.hasOwn(state.vars, name)) return state.vars[name];
    switch (name) {
      case 'name':
        return env.contact.name;
      case 'first_name':
        return env.contact.name.trim().split(/\s+/)[0] ?? '';
      case 'phone':
        return env.contact.phone;
      case 'bot':
        return env.bot;
      case 'ref':
        return state.ref;
      case 'date':
      case 'time':
        return fill(`{{at|${name}}}`, () => String(env.now()), env.format);
      case 'hour':
      case 'weekday':
        return localParts(env.now(), env.format)[name];
      case 'answer':
        return state.answer;
      case 'last_status':
        return env.words[env.delivery().state ?? 'pending'];
      case 'last_status_time': {
        const { at } = env.delivery();
        return at ? String(at) : '';
      }
      case 'last_sent_time':
        return state.sent ? String(state.sent.at) : '';
      case 'completed':
        return state.marks.join(', ');
      case 'completed_count':
        return String(state.marks.length);
      case 'event_link':
        return env.link('event', state.step);
      default:
        return undefined;
    }
  };
}

function say(text: string, run: FlowRun, env: FlowEnv): string {
  return fill(text, lookupOf(run, env), env.format).trim();
}

function outHeader(header: FlowHeader, run: FlowRun, env: FlowEnv): OutHeader | null {
  if (header.kind === 'none' || header.kind === 'audio') return null;
  if (header.kind === 'text') {
    const text = say(header.text, run, env);
    return text ? { kind: 'text', text, url: '', filename: '' } : null;
  }
  const url = fillUrl(header.url, run, env);
  return url ? { kind: header.kind, text: '', url, filename: say(header.filename, run, env) } : null;
}

function fillUrl(url: string, run: FlowRun, env: FlowEnv): string {
  return fill(url.trim(), lookupOf(run, env), env.format, encodeURIComponent);
}

function outOptions(flow: string, step: string, options: readonly FlowOption[], run: FlowRun, env: FlowEnv): OutOption[] {
  return options.map((option) => ({ id: optionKey(flow, step, option.id), label: say(option.label, run, env) || option.id }));
}

function outCards(step: { id: string }, cards: readonly FlowCard[], links: boolean, flow: string, run: FlowRun, env: FlowEnv): OutCard[] {
  return cards.map((card) => {
    const slots = numbered(card.text).slots;
    const linked = numbered(card.linkUrl.trim()).slots;
    return {
      title: say(card.title, run, env),
      video: card.video,
      url: fillUrl(card.url, run, env),
      text: say(card.text, run, env),
      values: slots.map((slot) => say(slot.raw, run, env)),
      options: links ? [] : outOptions(flow, step.id, card.options, run, env),
      link: card.linkUrl.trim() ? { label: say(card.linkLabel, run, env), url: fillUrl(card.linkUrl, run, env), value: linked.length ? say(linked[0].raw, run, env) : null } : null,
    };
  });
}

function mediaOut(header: FlowHeader, text: string, run: FlowRun, env: FlowEnv): OutMessage | null {
  if (header.kind === 'none' || header.kind === 'text') return null;
  const url = fillUrl(header.url, run, env);
  return url ? { type: 'media', media: header.kind, url, text, filename: say(header.filename, run, env) } : null;
}

function hasChoices(action: FlowAction): boolean {
  if (action.type === 'buttons') return action.options.length > 0;
  if (action.type === 'list') return action.sections.some((section) => section.options.length > 0);
  return action.type !== 'cards' || action.cards.length > 0;
}

export function composeMessage(step: StepOf<'message'>, flow: FlowView, run: FlowRun, env: FlowEnv, prompt: string | null = null): OutMessage[] {
  const text = prompt ?? say(step.text, run, env);
  const footer = prompt === null ? say(step.footer, run, env) : '';
  const header = prompt === null ? step.header : { kind: 'none' as const, text: '', url: '', filename: '' };
  const action = hasChoices(step.action) ? step.action : { type: 'none' as const };
  if (action.type === 'none') {
    const titled = header.kind === 'text' && header.text.trim() ? `*${say(header.text, run, env)}*\n\n` : '';
    const closing = footer ? `\n\n_${footer}_` : '';
    const body = `${titled}${text}${closing}`.trim();
    const captioned = header.kind !== 'audio' && body.length <= WA.caption;
    const media = mediaOut(header, captioned ? body : '', run, env);
    if (!media) return body ? [{ type: 'text', text: body }] : [];
    return captioned || !body ? [media] : [media, { type: 'text', text: body }];
  }
  const inline = action.type === 'buttons' || action.type === 'link';
  const lead = inline && header.kind !== 'audio' ? null : mediaOut(header, '', run, env);
  const before: OutMessage[] = lead ? [lead] : [];
  switch (action.type) {
    case 'buttons':
      return [...before, { type: 'buttons', header: outHeader(header, run, env), text, footer, options: outOptions(flow.id, step.id, action.options, run, env) }];
    case 'list':
      return [
        ...before,
        {
          type: 'list',
          header: header.kind === 'text' ? say(header.text, run, env) : '',
          text,
          footer,
          button: say(action.button, run, env) || env.words.choose,
          sections: action.sections
            .filter((section) => section.options.length)
            .map((section) => ({
              title: say(section.title, run, env),
              rows: section.options.map((option) => ({ id: optionKey(flow.id, step.id, option.id), label: say(option.label, run, env) || option.id, text: say(option.text, run, env) })),
            })),
        },
      ];
    case 'link':
      return [...before, { type: 'link', header: outHeader(header, run, env), text, footer, label: say(action.label, run, env), url: action.track ? env.link('open', step.id) : fillUrl(action.url, run, env) }];
    case 'cards':
      return [...before, { type: 'cards', text, cards: outCards(step, action.cards, action.links, flow.id, run, env) }];
    default: {
      const sections: { title: string; items: string[] }[] = [];
      for (const item of action.items) {
        const title = say(item.section, run, env);
        const section = sections.find((entry) => entry.title === title);
        if (section) section.items.push(item.id.trim());
        else sections.push({ title, items: [item.id.trim()] });
      }
      return [...before, { type: 'products', view: action.view, header: header.kind === 'text' ? say(header.text, run, env) : '', text, footer, catalog: action.catalog.trim(), sections }];
    }
  }
}

export function composeTemplate(step: StepOf<'template'>, flow: FlowView, run: FlowRun, env: FlowEnv): OutMessage {
  const body = numbered(step.text.trim());
  const head = step.header.kind === 'text' ? numbered(step.header.text.trim()) : null;
  const buttons: OutTemplateButton[] = step.buttons.map((button) => {
    const label = say(button.label, run, env);
    if (button.type === 'reply') return { type: 'reply', label, id: optionKey(flow.id, step.id, button.id) };
    if (button.type === 'copy') return { type: 'copy', label, value: say(button.value, run, env) };
    if (button.type === 'phone') return { type: 'phone', label, phone: button.phone.trim() };
    if (button.type === 'contact') return { type: 'contact', label };
    if (button.type === 'form') return { type: 'form', label, token: optionKey(flow.id, step.id, run.id) };
    if (button.track) {
      const url = env.link('open', step.id, button.id);
      return { type: 'link', label, url, name: TRACK_VAR, value: url.slice(url.lastIndexOf('/') + 1) };
    }
    const { slots } = numbered(button.url.trim());
    return { type: 'link', label, url: fillUrl(button.url, run, env), name: slots[0]?.name ?? '', value: slots.length ? say(slots[0].raw, run, env) : null };
  });
  const code = step.category === 'authentication' ? say(step.code, run, env) : null;
  return {
    type: 'template',
    name: step.template.trim(),
    language: step.language,
    category: step.category,
    header: outHeader(step.header, run, env),
    headerValues: head ? head.slots.map((slot) => ({ name: slot.name, value: say(slot.raw, run, env) })) : [],
    text: say(step.text, run, env),
    values: body.slots.map((slot) => ({ name: slot.name, value: say(slot.raw, run, env) })),
    named: step.named,
    footer: step.footer.trim(),
    buttons,
    cards: outCards(step, step.cards, false, flow.id, run, env),
    offer: step.offer.trim() ? { text: step.offer.trim(), until: step.offerMinutes ? Number(run.state.vars[OFFER_VAR]) || env.now() + step.offerMinutes * 60_000 : null } : null,
    code,
  };
}

export function destinationOf(run: FlowRun, step: FlowStep, part: string, env: FlowEnv): string {
  const url = step.kind === 'message' && step.action.type === 'link' ? step.action.url : step.kind === 'template' ? (step.buttons.find((button) => button.id === part)?.url ?? '') : '';
  return fillUrl(url, run, env);
}

export function formFields(step: StepOf<'form'>): FormField[] {
  return step.screens.flatMap((screen) => screen.fields);
}

function fieldChoices(field: FormField, env: FlowEnv): { id: string; label: string }[] {
  if (field.type === 'consent')
    return [
      { id: 'yes', label: env.words.accept },
      { id: 'no', label: env.words.decline },
    ];
  return field.type === 'choice' ? field.options : [];
}

export function composeField(step: StepOf<'form'>, index: number, flow: FlowView, run: FlowRun, env: FlowEnv): OutMessage | null {
  const field = formFields(step)[index];
  if (!field) return null;
  const label = say(field.label, run, env);
  const choices = fieldChoices(field, env);
  const skip = field.required ? [] : [{ id: 'skip', label: env.words.skip }];
  if (choices.length) {
    const options = [...choices, ...skip].map((option) => ({ id: optionKey(flow.id, step.id, `${field.id}.${option.id}`), label: say(option.label, run, env) || option.id }));
    if (options.length <= WA.buttons && options.every((option) => option.label.length <= WA.button)) return { type: 'buttons', header: null, text: label, footer: '', options };
    return { type: 'list', header: '', text: label, footer: '', button: env.words.choose, sections: [{ title: '', rows: options.slice(0, WA.rows).map((option) => ({ ...option, text: option.label.length > WA.rowTitle ? option.label : '' })) }] };
  }
  const lines = [label];
  if (field.type === 'choices') lines.push(field.options.map((option, at) => `${at + 1}. ${say(option.label, run, env)}`).join('\n'), env.words.several);
  if (!field.required) lines.push(env.words.skipHint);
  return { type: 'text', text: lines.filter(Boolean).join('\n\n') };
}

function store(run: FlowRun, name: string, value: string): void {
  if (name) run.state.vars[name] = value.slice(0, VALUE_MAX);
}

function finish(run: FlowRun, status: RunStatus, error: string | null = null): void {
  run.status = status;
  run.error = error;
  run.state.waiting = null;
  run.state.check = null;
}

function wait(run: FlowRun, step: FlowStep, kind: WaitingFor, until: number | null): null {
  run.state.step = step.id;
  run.state.waiting = { for: kind, until };
  if (['choice', 'answer', 'field', 'form', 'order'].includes(kind)) {
    const last = run.state.trail.at(-1);
    if (last?.step !== step.id || last.flow !== run.state.flow) run.state.trail = [...run.state.trail, { flow: run.state.flow, step: step.id }].slice(-MAX_TRAIL);
  }
  return null;
}

function deadline(step: FlowStep, env: FlowEnv): number | null {
  return 'timeout' in step && step.timeout ? env.now() + step.timeout.minutes * 60_000 : null;
}

export function hiddenValues(run: FlowRun, env: Pick<FlowEnv, 'flows'>): string[] {
  const names = new Set([...env.flows.values()].flatMap((flow) => [...secretVariables(flow.definition)]));
  const values = [...names].map((name) => run.state.vars[name] ?? '');
  return [...values, run.state.check?.code ?? ''].filter((value) => value.length >= 3);
}

function* deliver(run: FlowRun, step: FlowStep, outs: readonly OutMessage[], env: FlowEnv): Play<boolean> {
  for (const out of outs) {
    const hide = hiddenValues(run, env);
    const result = yield { type: 'send', step: step.id, out, ...(hide.length ? { hide } : {}) };
    if (!result.ok) {
      run.error = result.error;
      return false;
    }
    run.state.sent = { id: result.id ?? '', flow: run.state.flow, step: step.id, at: env.now(), ...(result.plain ? { plain: true } : {}) };
  }
  return true;
}

function tracks(step: FlowStep): boolean {
  if (step.kind === 'message') return step.action.type === 'link' && step.action.track;
  return step.kind === 'template' && step.buttons.some((button) => button.type === 'link' && button.track);
}

function toNumber(value: string): number {
  const text = value.trim().replace(/\s/g, '');
  if (!text) return Number.NaN;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) return Number(text.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return Number(text.replace(/,/g, ''));
  return Number(text.replace(',', '.'));
}

export function meets(condition: FlowCondition, lookup: Lookup, format: TextFormat): boolean {
  const have = (lookup(condition.name) ?? '').trim();
  const want = fill(condition.value, lookup, format).trim();
  switch (condition.op) {
    case 'is':
      return foldText(have) === foldText(want);
    case 'isnt':
      return foldText(have) !== foldText(want);
    case 'contains':
      return Boolean(want) && foldText(have).includes(foldText(want));
    case 'oneof':
      return want
        .split(/[,;\n]/)
        .map((item) => foldText(item.trim()))
        .filter(Boolean)
        .includes(foldText(have));
    case 'gt':
      return toNumber(have) > toNumber(want);
    case 'lt':
      return toNumber(have) < toNumber(want);
    case 'filled':
      return have !== '';
    default:
      return have === '';
  }
}

function branchTarget(step: StepOf<'branch'>, run: FlowRun, env: FlowEnv): string {
  const lookup = lookupOf(run, env);
  for (const rule of step.rules) {
    if (!rule.when.length) continue;
    const test = (condition: FlowCondition) => meets(condition, lookup, env.format);
    if (rule.all ? rule.when.every(test) : rule.when.some(test)) return rule.to;
  }
  return step.next;
}

function assign(step: StepOf<'set'>, run: FlowRun, env: FlowEnv): void {
  for (const item of step.values) {
    if (!item.name) continue;
    const value = say(item.value, run, env);
    if (item.type === 'clear') delete run.state.vars[item.name];
    else if (item.type === 'code') store(run, item.name, codeFrom(value || '######', env.random));
    else if (item.type === 'time') store(run, item.name, String(env.now() + (Number.isFinite(toNumber(value)) ? toNumber(value) : 0) * 60_000));
    else if (item.type === 'add') {
      const total = (toNumber(run.state.vars[item.name] ?? '0') || 0) + (toNumber(value) || 0);
      store(run, item.name, String(Math.round(total * 1e6) / 1e6));
    } else store(run, item.name, value);
  }
}

function jsonText(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

export function composeRequest(step: StepOf<'request'>, run: FlowRun, env: FlowEnv): FlowRequest {
  const lookup = lookupOf(run, env);
  return {
    method: step.method,
    url: fillUrl(step.url, run, env),
    headers: step.headers.filter((header) => header.name.trim()).map((header) => ({ name: header.name.trim(), value: fill(header.value, lookup, env.format).replace(/[\r\n]+/g, ' ').trim() })),
    body: step.method === 'GET' || step.method === 'DELETE' ? '' : fill(step.body, lookup, env.format, jsonText).trim(),
  };
}

function* perform(run: FlowRun, step: FlowStep, flow: FlowView, env: FlowEnv): Play<string | null> {
  const { state } = run;
  switch (step.kind) {
    case 'message': {
      if (tracks(step)) {
        state.tracked = step.id;
        state.opened = state.opened.filter((item) => item !== step.id);
      }
      const sent = yield* deliver(run, step, composeMessage(step, flow, run, env), env);
      if (!sent) return step.onFail || broken(run);
      if (waitsForChoice(step)) return wait(run, step, 'choice', deadline(step, env));
      if (step.action.type === 'products') return wait(run, step, 'order', deadline(step, env));
      return step.next;
    }
    case 'ask': {
      const text = say(step.text, run, env);
      const sent = yield* deliver(run, step, [step.type === 'location' ? { type: 'location', text } : { type: 'text', text }], env);
      if (!sent) return step.onFail || broken(run);
      state.tries = 0;
      return wait(run, step, 'answer', deadline(step, env));
    }
    case 'form': {
      state.field = 0;
      state.tries = 0;
      state.chat = step.mode === 'chat';
      if (!state.chat) {
        const out: OutMessage = { type: 'form', header: outHeader(step.header, run, env), text: say(step.text, run, env), footer: say(step.footer, run, env), button: say(step.button, run, env), formId: step.formId.trim(), draft: step.draft, screen: '', token: optionKey(flow.id, step.id, run.id) };
        const sent = yield* deliver(run, step, [out], env);
        if (sent) return wait(run, step, 'form', deadline(step, env));
        if (!formFields(step).length) return step.onFail || broken(run);
      }
      return yield* askInChat(run, step, flow, env);
    }
    case 'template': {
      if (tracks(step)) {
        state.tracked = step.id;
        state.opened = state.opened.filter((item) => item !== step.id);
      }
      if (step.offerMinutes) store(run, OFFER_VAR, String(env.now() + step.offerMinutes * 60_000));
      const sent = yield* deliver(run, step, [composeTemplate(step, flow, run, env)], env);
      if (!sent) return step.onFail || broken(run);
      if (waitsForChoice(step) || step.buttons.some((button) => button.type === 'form' || button.type === 'contact')) return wait(run, step, 'choice', deadline(step, env));
      return step.next;
    }
    case 'branch':
      return branchTarget(step, run, env);
    case 'set':
      assign(step, run, env);
      return step.next;
    case 'request': {
      const result = yield { type: 'request', step: step.id, request: composeRequest(step, run, env), sample: step.sample };
      if (!result.ok) return step.onFail || step.next;
      for (const item of step.save) if (item.name) store(run, item.name, plainValue(readPath(result.data, item.path)));
      return step.next;
    }
    case 'claude': {
      const options = step.options.map((option) => ({ id: option.id, label: say(option.label, run, env), text: say(option.text, run, env) }));
      const result = yield { type: 'claude', step: step.id, use: step.use, instruction: say(step.instruction, run, env), question: state.answer, options: step.use === 'pick' ? options : [], sample: say(step.sample, run, env) };
      if (step.use === 'pick') {
        const picked = result.ok ? step.options.find((option) => option.id === result.text) : undefined;
        if (!picked) return step.onFail || broken(run, result.ok ? 'pick' : result.error);
        store(run, step.saveAs, say(picked.value || picked.label, run, env));
        return picked.to;
      }
      if (!result.ok) return step.onFail || step.next;
      const written = (result.text ?? '').trim();
      store(run, step.saveAs, written);
      if (step.use === 'write' && !step.saveAs && written && !(yield* deliver(run, step, [{ type: 'text', text: written }], env))) return step.onFail || broken(run);
      return step.next;
    }
    case 'wait': {
      const ms = step.amount * UNIT_MS[step.unit];
      if (step.until === 'time') {
        if (ms > INLINE_WAIT_MS) return wait(run, step, 'time', env.now() + ms);
        yield { type: 'sleep', step: step.id, ms };
        return step.next;
      }
      if (step.until === 'open' && state.tracked && state.opened.includes(state.tracked)) return step.next;
      if ((step.until === 'delivered' || step.until === 'read') && reached(step.until, env)) return step.next;
      return wait(run, step, step.until, env.now() + ms);
    }
    case 'verify': {
      const code = codeFrom('#'.repeat(step.length), env.random);
      state.check = { step: step.id, code, until: env.now() + step.minutes * 60_000, left: step.tries };
      const outs: OutMessage[] = [
        step.template.trim()
          ? { type: 'template', name: step.template.trim(), language: step.language, category: 'authentication', header: null, headerValues: [], text: '', values: [], named: false, footer: '', buttons: [], cards: [], offer: null, code }
          : { type: 'text', text: env.words.codeText.replace('{code}', code) },
        verifyOut(step, run, env),
      ];
      if (!(yield* deliver(run, step, outs, env))) return step.onFail || broken(run);
      return wait(run, step, 'verify', state.check.until);
    }
    case 'notify':
      yield { type: 'notify', step: step.id, text: say(step.text, run, env) };
      return step.next;
    case 'handoff': {
      const text = say(step.text, run, env);
      if (text) yield* deliver(run, step, [{ type: 'text', text }], env);
      yield { type: 'handoff', step: step.id, reason: say(step.reason, run, env) || step.name || flow.name };
      finish(run, 'handoff');
      return null;
    }
    case 'flow': {
      const target = env.flows.get(step.flow);
      if (!target) return broken(run, 'flow');
      if (target.closed) {
        const text = closedSaying(target.closed, lookupOf(run, env), env.format);
        if (text && !(yield* deliver(run, step, [{ type: 'text', text }], env))) return broken(run);
        return step.returns ? step.next : '@end';
      }
      if (step.returns) state.stack.push({ flow: flow.id, to: step.next });
      state.flow = step.flow;
      return '@start';
    }
    default: {
      const text = say(step.text, run, env);
      if (text && !(yield* deliver(run, step, [{ type: 'text', text }], env))) return broken(run);
      return '@end';
    }
  }
}

function verifyOut(step: StepOf<'verify'>, run: FlowRun, env: FlowEnv): OutMessage {
  return { type: 'link', header: null, text: say(step.text, run, env) || env.words.verifyText, footer: '', label: say(step.button, run, env) || env.words.verifyButton, url: env.link('verify', step.id) };
}

function reached(wanted: 'delivered' | 'read', env: FlowEnv): boolean {
  const { state } = env.delivery();
  return state !== null && RANK[state] >= RANK[wanted];
}

function broken(run: FlowRun, error: string | null = null): null {
  finish(run, 'failed', error ?? run.error ?? 'failed');
  return null;
}

function* askField(run: FlowRun, step: StepOf<'form'>, flow: FlowView, env: FlowEnv): Play<string | null> {
  const out = composeField(step, run.state.field, flow, run, env);
  if (!out) return step.next;
  if (!(yield* deliver(run, step, [out], env))) return step.onFail || broken(run);
  return wait(run, step, 'field', deadline(step, env));
}

function* askInChat(run: FlowRun, step: StepOf<'form'>, flow: FlowView, env: FlowEnv): Play<string | null> {
  run.state.chat = true;
  const intro = say(step.text, run, env);
  if (intro && !(yield* deliver(run, step, [{ type: 'text', text: intro }], env))) return step.onFail || broken(run);
  return yield* askField(run, step, flow, env);
}

function backTarget(run: FlowRun, env: FlowEnv): string {
  const { state } = run;
  if (state.trail.at(-1)?.step === state.step && state.trail.at(-1)?.flow === state.flow) state.trail.pop();
  const previous = state.trail.pop();
  if (!previous || !env.flows.has(previous.flow)) return '@menu';
  if (previous.flow !== state.flow) {
    if (state.stack.at(-1)?.flow === previous.flow) state.stack.pop();
    state.flow = previous.flow;
  }
  return previous.step;
}

function menuTarget(run: FlowRun, definition: FlowDefinition, env: FlowEnv): string {
  const parent = run.state.stack.at(-1);
  if (definition.settings.menuTo || !parent) return definition.settings.menuTo || definition.start;
  const above = env.flows.get(parent.flow);
  if (!above) return definition.start;
  run.state.stack.pop();
  run.state.flow = parent.flow;
  return menuTarget(run, above.definition, env);
}

function around(run: FlowRun): string[] {
  return [run.state.flow, ...run.state.stack.map((item) => item.flow).reverse()];
}

export function flowSaying(run: FlowRun, text: string, words: 'menuWords' | 'backWords' | 'stopWords', env: Pick<FlowEnv, 'flows'>): string | null {
  return around(run).find((id) => isWord(text, env.flows.get(id)?.definition.settings[words] ?? [])) ?? null;
}

export function* stopRun(run: FlowRun, env: FlowEnv): Play {
  const stopText = around(run)
    .map((id) => env.flows.get(id)?.definition.settings.stopText.trim())
    .find(Boolean);
  finish(run, 'stopped');
  const text = say(stopText ?? '', run, env) || env.words.stopped;
  yield { type: 'send', step: run.state.step, out: { type: 'text', text } };
}

export function* enter(run: FlowRun, to: string, env: FlowEnv): Play {
  const { state } = run;
  let target = to;
  run.status = 'active';
  run.error = null;
  state.waiting = null;
  for (let hops = 0; hops <= MAX_HOPS; hops += 1) {
    if (target === '@stop') {
      yield* stopRun(run, env);
      return;
    }
    if (target === '@back') target = backTarget(run, env);
    let flow = env.flows.get(state.flow);
    if (!flow) return void broken(run, 'flow');
    if (target === '@menu') {
      target = menuTarget(run, flow.definition, env);
      flow = env.flows.get(state.flow) as FlowView;
    } else if (target === '@start') target = flow.definition.start;
    const step = target && target !== '@end' ? stepById(flow.definition, target) : null;
    if (!step) {
      if (target && target !== '@end') return void broken(run, 'step');
      const back = state.stack.pop();
      if (!back) return finish(run, 'done');
      state.flow = back.flow;
      target = back.to;
      continue;
    }
    state.step = step.id;
    state.seen[`${flow.id}:${step.id}`] = (state.seen[`${flow.id}:${step.id}`] ?? 0) + 1;
    const mark = say(step.mark, run, env);
    if (mark && !state.marks.includes(mark)) state.marks.push(mark);
    const next = yield* perform(run, step, flow, env);
    if (next === null) return;
    target = next;
  }
  broken(run, 'loop');
}

function here(run: FlowRun, env: FlowEnv): { flow: FlowView; step: FlowStep } | null {
  const flow = env.flows.get(run.state.flow);
  const step = flow ? stepById(flow.definition, run.state.step) : null;
  return flow && step ? { flow, step } : null;
}

function* choose(run: FlowRun, step: FlowStep, option: FlowOption, env: FlowEnv): Play {
  const label = say(option.label, run, env);
  const value = say(option.value, run, env) || label;
  run.state.answer = value;
  if ('saveAs' in step) store(run, step.saveAs, value);
  yield* enter(run, option.to, env);
}

function typedOption(text: string, options: readonly { id: string; label: string }[], labelOf: (label: string) => string): number {
  const key = wordKey(text);
  if (!key) return -1;
  const exact = options.findIndex((option) => wordKey(labelOf(option.label)) === key);
  if (exact >= 0) return exact;
  const number = /^\d{1,2}$/.test(text.trim()) ? Number(text.trim()) : 0;
  if (number >= 1 && number <= options.length) return number - 1;
  const partial = options.filter((option) => key.length >= 3 && wordKey(labelOf(option.label)).startsWith(key));
  return partial.length === 1 ? options.indexOf(partial[0]) : -1;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function readDate(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(value);
  const local = /^(\d{1,2})[-./ ](\d{1,2})[-./ ](\d{4})$/.exec(value);
  const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : ['', '', ''];
  if (!year) return null;
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const same = at.getUTCFullYear() === Number(year) && at.getUTCMonth() === Number(month) - 1 && at.getUTCDate() === Number(day);
  return same ? at.toISOString().slice(0, 10) : null;
}

export function readAnswer(type: string, text: string, limits: { min: number | null; max: number | null } = { min: null, max: null }): string | null {
  const value = text.trim();
  if (!value) return null;
  const within = (size: number) => (limits.min === null || size >= limits.min) && (limits.max === null || size <= limits.max);
  if (type === 'number') {
    const number = toNumber(value);
    return Number.isFinite(number) && within(number) ? String(number) : null;
  }
  if (type === 'email') return EMAIL.test(value) ? value.toLowerCase() : null;
  if (type === 'phone' || type === 'contact') {
    const digits = value.replace(/\D/g, '');
    return /^[+\d\s().-]+$/.test(value) && digits.length >= 7 && digits.length <= 15 ? `${value.startsWith('+') ? '+' : ''}${digits}` : null;
  }
  if (type === 'date') return readDate(value);
  if (type === 'link') {
    const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    return /^https?:\/\/[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i.test(url) ? url : null;
  }
  if (type === 'photo' || type === 'location') return null;
  return within([...value].length) ? value : null;
}

const RETRY: Record<string, FlowWord> = { text: 'retryText', paragraph: 'retryText', number: 'retryNumber', email: 'retryEmail', phone: 'retryPhone', date: 'retryDate', link: 'retryLink', photo: 'retryPhoto', location: 'retryLocation', contact: 'retryContact', choice: 'pick', choices: 'several', consent: 'pick' };

function* answered(run: FlowRun, step: StepOf<'ask'>, input: FlowInput, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  let value: string | null = null;
  if (input.type === 'text') value = readAnswer(step.type, input.text, step);
  else if (input.type === 'location' && step.type === 'location') {
    value = input.address || `${input.lat}, ${input.lng}`;
    if (step.saveAs) {
      store(run, `${step.saveAs}_lat`, String(input.lat));
      store(run, `${step.saveAs}_lng`, String(input.lng));
      store(run, `${step.saveAs}_address`, input.address);
    }
  } else if (input.type === 'contact' && (step.type === 'contact' || step.type === 'phone')) {
    value = input.phone;
    if (step.saveAs) store(run, `${step.saveAs}_name`, input.name);
  } else if (input.type === 'media' && step.type === 'photo') value = input.id || input.caption;
  if (value) {
    state.answer = value;
    store(run, step.saveAs, value);
    yield* enter(run, step.next, env);
    return 'handled';
  }
  const off = env.flows.get(state.flow)?.definition.settings.off ?? 'answer';
  if (input.type === 'text' && off === 'answer' && /[?؟]\s*$/.test(input.text)) return 'unknown';
  state.tries += 1;
  if (step.onFail && state.tries >= step.tries) {
    yield* enter(run, step.onFail, env);
    return 'handled';
  }
  yield* deliver(run, step, [{ type: 'text', text: say(step.retry, run, env) || env.words[RETRY[step.type]] }], env);
  return 'handled';
}

function several(text: string, field: FormField, run: FlowRun, env: FlowEnv): string | null {
  const parts = text
    .split(/[,;\n]+|\s+(?:ve|and)\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
  const picked = parts.map((part) => typedOption(part, field.options, (label) => say(label, run, env)));
  if (!picked.length || picked.some((index) => index < 0)) return null;
  return [...new Set(picked)].map((index) => say(field.options[index].label, run, env)).join(', ');
}

function* fieldAnswered(run: FlowRun, step: StepOf<'form'>, flow: FlowView, input: { text: string; option: string | null }, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  const field = formFields(step)[state.field];
  if (!field) return 'ignored';
  const choices = fieldChoices(field, env);
  let value: string | null = null;
  if (!field.required && (input.option === 'skip' || (input.option === null && isWord(input.text, [env.words.skip])))) value = '';
  else if (choices.length) {
    const index = input.option !== null ? choices.findIndex((choice) => choice.id === input.option) : typedOption(input.text, choices, (label) => say(label, run, env));
    value = index >= 0 ? say(choices[index].label, run, env) : null;
  } else if (field.type === 'choices') value = several(input.text, field, run, env);
  else value = readAnswer(field.type === 'paragraph' ? 'text' : field.type, input.text);
  if (value === null) {
    const off = flow.definition.settings.off;
    if (off === 'answer' && /[?؟]\s*$/.test(input.text)) return 'unknown';
    yield* deliver(run, step, [{ type: 'text', text: env.words[RETRY[field.type]] }], env);
    return 'handled';
  }
  state.answer = value;
  store(run, field.id, value);
  state.field += 1;
  const next = yield* askField(run, step, flow, env);
  if (next !== null) yield* enter(run, next, env);
  return 'handled';
}

function formValue(value: unknown, field: FormField | undefined, run: FlowRun, env: FlowEnv): string {
  const labelOf = (item: unknown): string => {
    const raw = plainValue(item);
    const option = field?.options.find((entry) => entry.id === raw);
    return option ? say(option.label, run, env) : raw;
  };
  if (field?.type === 'consent') return value === true || value === 'true' ? env.words.accept : env.words.decline;
  return Array.isArray(value) ? value.map(labelOf).join(', ') : labelOf(value);
}

function storeForm(run: FlowRun, step: FlowStep, values: Record<string, unknown>, env: FlowEnv): void {
  const form = formOf(env.flows.get(run.state.flow)?.definition ?? { steps: [] }, step);
  const fields = form ? formFields(form) : [];
  const seen: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    if (name === 'flow_token') continue;
    const key = name
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^[^a-z]+/, '')
      .slice(0, 40);
    if (!key) continue;
    const text = formValue(value, fields.find((field) => field.id === name), run, env);
    store(run, key, text);
    if (text) seen.push(text);
  }
  run.state.answer = seen.join(', ').slice(0, VALUE_MAX);
}

function accepts(step: FlowStep, kind: 'form' | 'contact'): boolean {
  if (kind === 'form' && step.kind === 'form') return true;
  return step.kind === 'template' && step.buttons.some((button) => button.type === kind);
}

export function repeatedTap(run: FlowRun, id: string, sentAt: number, grace = REPEAT_TAP_MS): boolean {
  return run.state.taps.some((tap) => tap.id === id && sentAt < tap.at + grace);
}

function keepTap(run: FlowRun, id: string, env: FlowEnv): void {
  run.state.taps = [...run.state.taps.filter((tap) => tap.id !== id), { id, at: env.now() }].slice(-MAX_TAPS);
}

export function* begin(run: FlowRun, key: string, env: FlowEnv): Play {
  yield* enter(run, START_KEY, env);
  if (key) keepTap(run, key, env);
}

function* tapped(run: FlowRun, input: { id: string; label: string; at?: number }, env: FlowEnv): Play<Outcome> {
  const key = readKey(input.id);
  const flow = key ? env.flows.get(key.flow) : undefined;
  const step = key && flow ? stepById(flow.definition, key.step) : null;
  if (!key || !flow || !step) return yield* typed(run, input.label, env);
  if (repeatedTap(run, input.id, input.at ?? env.now())) return 'ignored';
  const outcome = yield* picked(run, { flow, step, option: key.option, label: input.label }, env);
  keepTap(run, input.id, env);
  return outcome;
}

function* picked(run: FlowRun, input: { flow: FlowView; step: FlowStep; option: string; label: string }, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  const { flow, step } = input;
  if (step.kind === 'form') {
    const [fieldId, optionId = ''] = input.option.split('.');
    const index = formFields(step).findIndex((field) => field.id === fieldId);
    if (index < 0) return 'ignored';
    if (state.step !== step.id || state.flow !== flow.id) return 'ignored';
    state.field = index;
    state.chat = true;
    return yield* fieldAnswered(run, step, flow, { text: input.label, option: optionId }, env);
  }
  const option = optionsOf(step).find((item) => item.id === input.option);
  if (!option) return yield* typed(run, input.label, env);
  if (state.flow !== flow.id) {
    const depth = state.stack.findIndex((item) => item.flow === flow.id);
    if (depth >= 0) state.stack = state.stack.slice(0, depth);
    state.flow = flow.id;
  }
  yield* choose(run, step, option, env);
  return 'handled';
}

function* offScript(run: FlowRun, env: FlowEnv): Play<Outcome> {
  const flow = env.flows.get(run.state.flow);
  const off = flow?.definition.settings.off ?? 'answer';
  if (off === 'leave') {
    finish(run, 'stopped');
    return 'left';
  }
  if (off === 'answer') return 'unknown';
  yield* repeat(run, env);
  return 'handled';
}

function* typed(run: FlowRun, text: string, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  if (!env.flows.has(state.flow)) return 'unknown';
  if (flowSaying(run, text, 'stopWords', env)) {
    yield* stopRun(run, env);
    return 'handled';
  }
  const menu = flowSaying(run, text, 'menuWords', env);
  if (menu) {
    if (menu !== state.flow) {
      state.stack = state.stack.slice(0, state.stack.map((item) => item.flow).lastIndexOf(menu));
      state.flow = menu;
    }
    yield* enter(run, '@menu', env);
    return 'handled';
  }
  if (flowSaying(run, text, 'backWords', env)) {
    yield* enter(run, '@back', env);
    return 'handled';
  }
  const at = here(run, env);
  if (!at || !state.waiting) return 'unknown';
  state.answer = text.trim().slice(0, VALUE_MAX);
  if (state.waiting.for === 'choice') {
    const options = optionsOf(at.step);
    const index = typedOption(text, options, (label) => say(label, run, env));
    if (index >= 0) {
      yield* choose(run, at.step, options[index], env);
      return 'handled';
    }
    return yield* offScript(run, env);
  }
  if (state.waiting.for === 'answer' && at.step.kind === 'ask') return yield* answered(run, at.step, { type: 'text', text }, env);
  if (state.waiting.for === 'field' && at.step.kind === 'form') return yield* fieldAnswered(run, at.step, at.flow, { text, option: null }, env);
  if (state.waiting.for === 'verify' && state.check && text.trim() === state.check.code) return yield* verified(run, text, env);
  return yield* offScript(run, env);
}

function* verified(run: FlowRun, code: string, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  const at = here(run, env);
  if (state.waiting?.for !== 'verify' || !state.check || at?.step.kind !== 'verify') return 'late';
  if (env.now() > state.check.until) {
    yield* enter(run, at.step.onFail, env);
    return 'late';
  }
  if (code.replace(/\s/g, '') === state.check.code) {
    state.check = null;
    yield* enter(run, at.step.next, env);
    return 'verified';
  }
  state.check.left -= 1;
  if (state.check.left > 0) return 'wrong';
  state.check = null;
  yield* enter(run, at.step.onFail, env);
  return 'locked';
}

export function* repeat(run: FlowRun, env: FlowEnv): Play {
  const at = here(run, env);
  const waiting = run.state.waiting;
  if (!at || !waiting) return;
  const { step, flow } = at;
  const hint = say(flow.definition.settings.offText, run, env) || env.words.pick;
  if (step.kind === 'message' && waiting.for === 'choice') {
    const outs = composeMessage(step, flow, run, env, hint);
    yield* deliver(
      run,
      step,
      outs.map((out) => (out.type === 'cards' ? (simplerOf(out) ?? out) : out)),
      env,
    );
  } else if (step.kind === 'ask' && waiting.for === 'answer') {
    const text = say(step.text, run, env);
    yield* deliver(run, step, [step.type === 'location' ? { type: 'location', text } : { type: 'text', text }], env);
  } else if (step.kind === 'form' && waiting.for === 'field') {
    const out = composeField(step, run.state.field, flow, run, env);
    if (out) yield* deliver(run, step, [out], env);
  } else if (step.kind === 'verify' && waiting.for === 'verify') yield* deliver(run, step, [verifyOut(step, run, env)], env);
  else if (step.kind === 'template' || step.kind === 'form') yield* deliver(run, step, [{ type: 'text', text: hint }], env);
}

function namedItems(items: string, definition: FlowDefinition | undefined): string {
  const names = new Map((definition?.steps ?? []).flatMap((step) => (step.kind === 'message' && step.action.type === 'products' ? step.action.items.filter((item) => item.name).map((item) => [item.id, item.name] as const) : [])));
  return items
    .split(', ')
    .map((entry) => {
      const cut = entry.indexOf('× ') + 2;
      const id = cut > 1 ? entry.slice(cut) : entry;
      return names.has(id) ? `${cut > 1 ? entry.slice(0, cut) : ''}${names.get(id)}` : entry;
    })
    .join(', ');
}

function awaitedOut(run: FlowRun, step: FlowStep, flow: FlowView, env: FlowEnv): OutMessage | null {
  if (step.kind === 'message') return composeMessage(step, flow, run, env).at(-1) ?? null;
  if (step.kind === 'ask' && step.type === 'location') return { type: 'location', text: say(step.text, run, env) };
  return step.kind === 'verify' ? verifyOut(step, run, env) : null;
}

function* undelivered(run: FlowRun, error: string, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  const { sent } = state;
  const flow = sent ? env.flows.get(sent.flow) : undefined;
  const step = flow && sent ? stepById(flow.definition, sent.step) : null;
  if (!sent || !flow || !step) return 'ignored';
  const out = sent.plain ? null : awaitedOut(run, step, flow, env);
  const plain = out ? simplerOf(out) : null;
  if (plain && (yield* deliver(run, step, [plain], env))) {
    if (state.sent) state.sent.plain = true;
    return 'handled';
  }
  run.error = null;
  const at = here(run, env);
  if (!at || !state.waiting) return 'ignored';
  const own = at.flow.id === flow.id && at.step.id === step.id;
  const awaits = at.step.kind === 'wait' && ['delivered', 'read', 'open'].includes(state.waiting.for);
  if (!own && !awaits) return 'ignored';
  state.fails += 1;
  if (state.fails > MAX_FAILS) {
    broken(run, error);
    return 'handled';
  }
  if (own && step.kind === 'form' && !state.chat && formFields(step).length) {
    const next = yield* askInChat(run, step, flow, env);
    if (next !== null) yield* enter(run, next, env);
    return 'handled';
  }
  const to = at.step.kind === 'wait' ? at.step.late : 'onFail' in at.step ? at.step.onFail : '';
  if (own && !to) broken(run, error);
  else yield* enter(run, to, env);
  return 'handled';
}

const FROM_PERSON = new Set<FlowInput['type']>(['text', 'choice', 'form', 'location', 'contact', 'order', 'media']);

export function* receive(run: FlowRun, input: FlowInput, env: FlowEnv): Play<Outcome> {
  const { state } = run;
  if (input.type === 'failed' && (run.status === 'active' || run.status === 'done')) return yield* undelivered(run, input.error, env);
  if (run.status !== 'active') return 'ignored';
  if (FROM_PERSON.has(input.type)) {
    state.inAt = env.now();
    state.fails = 0;
  }
  const at = here(run, env);
  switch (input.type) {
    case 'text':
      return yield* typed(run, input.text, env);
    case 'choice':
      return yield* tapped(run, input, env);
    case 'form': {
      const key = readKey(input.token);
      const flow = env.flows.get(key?.flow ?? state.flow);
      const step = flow ? stepById(flow.definition, key?.step ?? state.step) : null;
      if (!flow || !step || !accepts(step, 'form') || !('next' in step)) return 'unknown';
      const tap = `form:${flow.id}:${step.id}`;
      if (repeatedTap(run, tap, input.at ?? env.now())) return 'ignored';
      storeForm(run, step, input.values, env);
      state.flow = flow.id;
      yield* enter(run, step.next, env);
      keepTap(run, tap, env);
      return 'handled';
    }
    case 'contact':
      if (at?.step.kind === 'ask') return yield* answered(run, at.step, input, env);
      if (at && accepts(at.step, 'contact') && 'next' in at.step) {
        store(run, 'contact_name', input.name);
        store(run, 'contact_phone', input.phone);
        state.answer = input.name || input.phone;
        yield* enter(run, at.step.next, env);
        return 'handled';
      }
      return yield* offScript(run, env);
    case 'location':
    case 'media':
      if (at?.step.kind === 'ask' && state.waiting?.for === 'answer') return yield* answered(run, at.step, input, env);
      return yield* offScript(run, env);
    case 'order':
      state.answer = namedItems(input.items, at?.flow.definition);
      store(run, 'order_items', state.answer);
      store(run, 'order_total', input.total);
      if (state.waiting?.for !== 'order' || !at || !('next' in at.step)) return yield* offScript(run, env);
      yield* enter(run, at.step.next, env);
      return 'handled';
    case 'open':
      if (!state.opened.includes(input.step)) state.opened.push(input.step);
      if (state.waiting?.for !== 'open' || state.tracked !== input.step || at?.step.kind !== 'wait') return 'ignored';
      yield* enter(run, at.step.next, env);
      return 'handled';
    case 'event': {
      if (state.waiting?.for !== 'event' || at?.step.kind !== 'wait') return 'ignored';
      if (input.data && typeof input.data === 'object' && !Array.isArray(input.data))
        for (const [name, value] of Object.entries(input.data).slice(0, 40)) if (/^[a-z][a-z0-9_]{0,39}$/.test(name)) store(run, name, plainValue(value));
      yield* enter(run, at.step.next, env);
      return 'handled';
    }
    case 'status':
      if ((state.waiting?.for !== 'delivered' && state.waiting?.for !== 'read') || at?.step.kind !== 'wait' || !reached(state.waiting.for, env)) return 'ignored';
      yield* enter(run, at.step.next, env);
      return 'handled';
    case 'verify':
      return yield* verified(run, input.code, env);
    default: {
      if (!at || !state.waiting?.until || env.now() < state.waiting.until) return 'ignored';
      const { step } = at;
      if (step.kind === 'wait') yield* enter(run, step.until === 'time' ? step.next : step.late, env);
      else if (step.kind === 'verify') yield* enter(run, step.onFail, env);
      else if ('timeout' in step && step.timeout) yield* enter(run, step.timeout.to, env);
      else return 'ignored';
      return 'handled';
    }
  }
}

export function namesOption(run: FlowRun, text: string, env: FlowEnv): boolean {
  const at = here(run, env);
  const key = wordKey(text);
  if (!at || !key || run.status !== 'active') return false;
  if (run.state.waiting?.for === 'choice') return optionsOf(at.step).some((option) => wordKey(say(option.label, run, env)) === key);
  if (run.state.waiting?.for !== 'field' || at.step.kind !== 'form') return false;
  const field = formFields(at.step)[run.state.field];
  return Boolean(field) && [...fieldChoices(field, env), ...field.options].some((option) => wordKey(say(option.label, run, env)) === key);
}

export function startedBy(text: string, flows: Iterable<FlowView>, strict = false): FlowView | null {
  const all = [...flows];
  const list = [...all.filter((flow) => !flow.closed), ...all.filter((flow) => flow.closed)];
  const exact = list.find((flow) => isWord(text, flow.definition.settings.words));
  if (exact || strict) return exact ?? null;
  return list.find((flow) => flow.definition.settings.match === 'contains' && hasWord(text, flow.definition.settings.words)) ?? null;
}

export function nextWake(run: FlowRun, definition: FlowDefinition | undefined): number | null {
  if (run.status !== 'active') return null;
  const idle = run.state.inAt + (definition?.settings.idleMinutes ?? 1440) * 60_000;
  const { waiting } = run.state;
  if (waiting?.until && (waiting.for === 'time' || waiting.for === 'event')) return waiting.until;
  return waiting?.until ? Math.min(waiting.until, idle) : idle;
}

export function offerLabel(flow: FlowView, max: number = WA.button): string {
  return clip(flow.definition.settings.label.trim() || flow.name, max);
}

export function offerOut(flows: readonly FlowView[], text: string, choose: string): OutMessage | null {
  const picked = flows.slice(0, WA.rows);
  if (!picked.length) return null;
  const keyOf = (flow: FlowView) => optionKey(flow.id, START_KEY, 'offer');
  if (picked.length <= WA.buttons) return { type: 'buttons', header: null, text: clip(text, WA.body), footer: '', options: picked.map((flow) => ({ id: keyOf(flow), label: offerLabel(flow) })) };
  return { type: 'list', header: '', text, footer: '', button: clip(choose, WA.button), sections: [{ title: '', rows: picked.map((flow) => ({ id: keyOf(flow), label: offerLabel(flow, WA.rowTitle), text: clip(flow.definition.settings.hint.trim(), WA.rowText) })) }] };
}
