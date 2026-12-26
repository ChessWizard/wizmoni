import type { DeliveryState } from '../whatsapp/events';
import type { EffectResult, FlowEffect, FlowEnv, FlowInput, FlowRun, FlowWords, LinkKind, Outcome, Play } from './engine';
import { composeField, composeMessage, composeTemplate, enter, flowSaying, lookupOf, newRun, readKey, receive, repeat } from './engine';
import type { OutMessage } from './message';
import type { FlowStep, FlowView } from './model';
import { SYSTEM_VARS, savedVariables, stepById } from './model';
import { sampleData, sampleValues } from './templates';
import type { TextFormat } from './text';
import { fill, namesIn } from './text';

export type SimNote = 'asleep' | 'request' | 'requestSample' | 'requestFailed' | 'claudeSample' | 'claudeEmpty' | 'claudeFailed' | 'notify' | 'handoff' | 'opened' | 'event' | 'part' | 'skipped' | 'aside' | 'left' | 'done' | 'stopped' | 'failed' | 'wrong' | 'late' | 'ignored';

export type SimEntry =
  | { id: number; kind: 'out'; flow: string; step: string; out: OutMessage; at: number }
  | { id: number; kind: 'in'; text: string; at: number }
  | { id: number; kind: 'note'; flow: string; step: string; note: SimNote; text: string; at: number };

export interface SimSetup {
  flows: ReadonlyMap<string, FlowView>;
  bot: string;
  contact: { name: string; phone: string };
  words: FlowWords;
  format: TextFormat;
  now: () => number;
  random: () => number;
  given?: Readonly<Record<string, string>>;
}

export interface SimAnswers {
  request?: (effect: Extract<FlowEffect, { type: 'request' }>, flow: string) => Promise<EffectResult>;
  claude?: (effect: Extract<FlowEffect, { type: 'claude' }>, flow: string) => Promise<EffectResult>;
}

export interface SimState {
  run: FlowRun;
  entries: SimEntry[];
  skew: number;
  seq: number;
}

export const SIM_LINK = 'https://preview.invalid/';

export function simLink(kind: LinkKind, step: string, part = ''): string {
  return `${SIM_LINK}${kind}/${step}${part ? `/${part}` : ''}`;
}

export function readSimLink(url: string): { kind: LinkKind; step: string; part: string } | null {
  if (!url.startsWith(SIM_LINK)) return null;
  const [kind, step = '', part = ''] = url.slice(SIM_LINK.length).split('/');
  return kind === 'open' || kind === 'verify' || kind === 'event' ? { kind, step, part } : null;
}

export function simEnv(setup: SimSetup, sim: SimState): FlowEnv {
  const nothing: { state: DeliveryState | null; at: number | null } = { state: null, at: null };
  return {
    flows: setup.flows,
    contact: setup.contact,
    bot: setup.bot,
    words: setup.words,
    format: setup.format,
    now: () => setup.now() + sim.skew,
    random: setup.random,
    link: simLink,
    delivery: () => (sim.run.state.sent ? { state: 'read', at: sim.run.state.sent.at } : nothing),
  };
}

export function simStart(setup: SimSetup, flow: string): SimState {
  return { run: newRun('preview', flow, { now: setup.now, random: setup.random }, { ...setup.given }), entries: [], skew: 0, seq: 0 };
}

function put(sim: SimState, entry: Omit<Extract<SimEntry, { kind: 'out' }>, 'id'> | Omit<Extract<SimEntry, { kind: 'in' }>, 'id'> | Omit<Extract<SimEntry, { kind: 'note' }>, 'id'>): void {
  sim.seq += 1;
  sim.entries = [...sim.entries, { ...entry, id: sim.seq } as SimEntry];
}

function note(sim: SimState, setup: SimSetup, kind: SimNote, text = '', step = sim.run.state.step): void {
  put(sim, { kind: 'note', flow: sim.run.state.flow, step, note: kind, text, at: setup.now() + sim.skew });
}

async function answerOf(effect: FlowEffect, sim: SimState, setup: SimSetup, answers: SimAnswers): Promise<EffectResult> {
  const at = setup.now() + sim.skew;
  switch (effect.type) {
    case 'send':
      put(sim, { kind: 'out', flow: sim.run.state.flow, step: effect.step, out: effect.out, at });
      return { ok: true, id: `preview-${sim.seq}` };
    case 'sleep':
      sim.skew += effect.ms;
      return { ok: true };
    case 'notify':
      note(sim, setup, 'notify', effect.text, effect.step);
      return { ok: true };
    case 'handoff':
      note(sim, setup, 'handoff', effect.reason, effect.step);
      return { ok: true };
    case 'request': {
      if (answers.request) {
        const result = await answers.request(effect, sim.run.state.flow);
        note(sim, setup, result.ok ? 'request' : 'requestFailed', result.ok ? effect.request.url : result.error, effect.step);
        return result;
      }
      const data = sampleData(effect.sample);
      note(sim, setup, 'requestSample', effect.request.url, effect.step);
      return data === undefined && effect.sample.trim() ? { ok: false, error: 'sample' } : { ok: true, data: data ?? {} };
    }
    default: {
      if (answers.claude) {
        const result = await answers.claude(effect, sim.run.state.flow);
        if (!result.ok) note(sim, setup, 'claudeFailed', result.error, effect.step);
        if (result.ok && effect.use === 'answer') put(sim, { kind: 'out', flow: sim.run.state.flow, step: effect.step, out: { type: 'text', text: result.text ?? '' }, at });
        return result;
      }
      if (effect.use === 'pick') {
        const wanted = effect.sample.trim().toLowerCase();
        const picked = effect.options.find((option) => option.id === wanted || option.label.toLowerCase() === wanted) ?? effect.options[0];
        note(sim, setup, 'claudeSample', picked?.label ?? '', effect.step);
        return { ok: true, text: picked?.id ?? '' };
      }
      if (!effect.sample.trim()) {
        note(sim, setup, 'claudeEmpty', '', effect.step);
        return { ok: true, text: '' };
      }
      note(sim, setup, 'claudeSample', '', effect.step);
      if (effect.use === 'answer') put(sim, { kind: 'out', flow: sim.run.state.flow, step: effect.step, out: { type: 'text', text: effect.sample }, at });
      return { ok: true, text: effect.sample };
    }
  }
}

async function drive<T>(play: Play<T>, sim: SimState, setup: SimSetup, answers: SimAnswers): Promise<T> {
  let turn = play.next();
  while (!turn.done) turn = play.next(await answerOf(turn.value, sim, setup, answers));
  return turn.value;
}

function closing(sim: SimState, setup: SimSetup, before: string): void {
  const { status, error } = sim.run;
  if (status === before) return;
  if (status === 'done') note(sim, setup, 'done');
  if (status === 'stopped') note(sim, setup, 'stopped');
  if (status === 'failed') note(sim, setup, 'failed', error ?? '');
}

function copyOf(sim: SimState): SimState {
  return { ...sim, run: structuredClone(sim.run), entries: sim.entries };
}

export interface SimBegin {
  flow: string;
  step?: string | null;
  said?: string;
  part?: string;
  vars?: Readonly<Record<string, string>>;
}

export async function simBegin(setup: SimSetup, before: SimState | null, { flow, step = null, said = '', part = '', vars = {} }: SimBegin, answers: SimAnswers = {}): Promise<SimState> {
  const sim = simStart(setup, flow);
  if (before) Object.assign(sim, { entries: before.entries, seq: before.seq, skew: before.skew });
  const view = step ? setup.flows.get(flow) : undefined;
  sim.run.state.vars = { ...sim.run.state.vars, ...(view ? savedSamples(view) : {}), ...vars };
  if (part) note(sim, setup, 'part', part);
  if (said) put(sim, { kind: 'in', text: said, at: setup.now() + sim.skew });
  await drive(enter(sim.run, step ?? '@start', simEnv(setup, sim)), sim, setup, answers);
  closing(sim, setup, 'active');
  return sim;
}

export async function simEnter(setup: SimSetup, flow: string, step: string | null, answers: SimAnswers = {}, said = ''): Promise<SimState> {
  return simBegin(setup, null, { flow, step, said }, answers);
}

export function simContinues(setup: Pick<SimSetup, 'flows'>, sim: SimState, input: FlowInput): boolean {
  if (sim.run.status === 'active') return true;
  if (input.type === 'choice') return readKey(input.id) !== null;
  if (input.type === 'form') return readKey(input.token) !== null;
  return input.type === 'text' && flowSaying(sim.run, input.text, 'menuWords', setup) !== null;
}

export async function simReceive(setup: SimSetup, before: SimState, input: FlowInput, said: string | null, answers: SimAnswers = {}): Promise<{ sim: SimState; outcome: Outcome }> {
  const sim = copyOf(before);
  if (sim.run.status !== 'active' && simContinues(setup, sim, input)) {
    sim.run.status = 'active';
    sim.run.error = null;
    sim.run.state.taps = [];
  }
  if (said !== null) put(sim, { kind: 'in', text: said, at: setup.now() + sim.skew });
  const status = sim.run.status;
  const outcome = await drive(receive(sim.run, input, simEnv(setup, sim)), sim, setup, answers);
  if (outcome === 'unknown') note(sim, setup, 'aside');
  else if (outcome === 'left') note(sim, setup, 'left');
  else if (outcome === 'wrong') note(sim, setup, 'wrong', String(sim.run.state.check?.left ?? 0));
  else if (outcome === 'late' || outcome === 'locked') note(sim, setup, 'late');
  closing(sim, setup, status);
  return { sim, outcome };
}

export async function simAgain(setup: SimSetup, before: SimState, answers: SimAnswers = {}): Promise<SimState> {
  const sim = copyOf(before);
  await drive(repeat(sim.run, simEnv(setup, sim)), sim, setup, answers);
  return sim;
}

export async function simSkip(setup: SimSetup, before: SimState, answers: SimAnswers = {}): Promise<SimState> {
  const sim = copyOf(before);
  const until = sim.run.state.waiting?.until;
  if (!until) return before;
  const at = setup.now() + sim.skew;
  sim.skew += Math.max(0, until - at) + 1;
  note(sim, setup, 'skipped');
  const status = sim.run.status;
  await drive(receive(sim.run, { type: 'time' }, simEnv(setup, sim)), sim, setup, answers);
  closing(sim, setup, status);
  return sim;
}

export function simNote(setup: SimSetup, before: SimState, kind: SimNote, text: string): SimState {
  const sim = copyOf(before);
  note(sim, setup, kind, text);
  return sim;
}

export function simStep(setup: Pick<SimSetup, 'flows'>, sim: SimState): { flow: FlowView; step: FlowStep } | null {
  const flow = setup.flows.get(sim.run.state.flow);
  const step = flow ? stepById(flow.definition, sim.run.state.step) : null;
  return flow && step ? { flow, step } : null;
}

export function simValues(setup: SimSetup, sim: SimState): { name: string; value: string }[] {
  const lookup = lookupOf(sim.run, simEnv(setup, sim));
  return Object.keys(sim.run.state.vars)
    .sort()
    .map((name) => ({ name, value: lookup(name) ?? '' }));
}

const LIVE_VARS = new Set<string>(['bot', 'ref', 'date', 'time', 'hour', 'weekday', 'last_status', 'last_status_time', 'last_sent_time']);

export function sampleOf(name: string): string {
  return `[${name.replace(/_/g, ' ')}]`;
}

export function savedSamples(flow: FlowView): Record<string, string> {
  const samples = sampleValues(flow.definition);
  return Object.fromEntries(savedVariables(flow.definition).map((name) => [name, samples[name] ?? sampleOf(name)]));
}

export function previewVars(flow: FlowView, step: FlowStep | null = null): Record<string, string> {
  const samples = sampleValues(flow.definition);
  const used = step ? namesIn(JSON.stringify(step)).filter((name) => !name.startsWith('secret.')) : [];
  const out: Record<string, string> = {};
  for (const name of [...SYSTEM_VARS, ...savedVariables(flow.definition), ...used]) if (!LIVE_VARS.has(name)) out[name] = samples[name] ?? sampleOf(name);
  return out;
}

export function previewStep(setup: SimSetup, flow: FlowView, step: FlowStep): OutMessage[] {
  const sim = simStart(setup, flow.id);
  sim.run.state.step = step.id;
  sim.run.state.vars = previewVars(flow, step);
  sim.run.state.sent = { id: 'preview', flow: flow.id, step: step.id, at: setup.now() };
  const env = simEnv(setup, sim);
  const say = (text: string) => fill(text, lookupOf(sim.run, env), setup.format).trim();
  const plain = (text: string): OutMessage[] => (text ? [{ type: 'text', text }] : []);
  switch (step.kind) {
    case 'message':
      return composeMessage(step, flow, sim.run, env);
    case 'template':
      return [composeTemplate(step, flow, sim.run, env)];
    case 'ask':
      return step.type === 'location' ? [{ type: 'location', text: say(step.text) }] : plain(say(step.text));
    case 'form': {
      if (step.mode === 'native') {
        const { kind, text, url, filename } = step.header;
        const header = kind === 'none' || kind === 'audio' ? null : { kind, text: say(text), url: url.trim(), filename: say(filename) };
        return [{ type: 'form', header, text: say(step.text), footer: say(step.footer), button: say(step.button), formId: step.formId, draft: step.draft, screen: '', token: '' }];
      }
      const count = step.screens.reduce((sum, screen) => sum + screen.fields.length, 0);
      const fields = Array.from({ length: Math.min(count, 4) }, (_, index) => composeField(step, index, flow, sim.run, env));
      return [...plain(say(step.text)), ...fields.filter((out): out is OutMessage => out !== null)];
    }
    case 'verify':
      return [...plain(setup.words.codeText.replace('{code}', '4'.repeat(step.length))), { type: 'link', header: null, text: say(step.text) || setup.words.verifyText, footer: '', label: say(step.button) || setup.words.verifyButton, url: simLink('verify', step.id) }];
    case 'claude':
      return step.use === 'answer' || (step.use === 'write' && !step.saveAs) ? plain(say(step.sample)) : [];
    case 'handoff':
    case 'end':
      return plain(say(step.text));
    default:
      return [];
  }
}
