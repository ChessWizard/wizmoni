import { dateInput } from '../reports/model';
import type { Exit, FlowForm, FlowStep } from './model';
import { exitsOf } from './model';
import type { FlowTiming } from './schedule';
import { isTimed, overnight, timingNow } from './schedule';
import { clip, oneLine } from './text';

const TEXT_MAX = 140;

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export function timingLine({ enabled, version, timing }: { enabled: boolean; version: number; timing: FlowTiming }, now: number): string {
  if (!isTimed(timing) && !timing.pause) return '';
  const zone = timing.zone || 'UTC';
  const at = (value: string | number) => dateInput(typeof value === 'number' ? value : Date.parse(value), zone).replace('T', ' ');
  const { state, until } = timingNow(timing, now);
  const news = {
    open: until === null ? '' : `open now, closes at ${at(until)}`,
    paused: until === null ? 'paused until someone resumes it' : `paused until ${at(until)}`,
    scheduled: until === null ? '' : `not open yet, opens at ${at(until)}`,
    resting: until === null ? 'closed right now' : `closed right now, its next hours begin at ${at(until)}`,
    ended: 'its end date has passed, so nobody can start it any more',
  }[state];
  const plan = [
    timing.from ? `from ${at(timing.from)}` : '',
    timing.until ? `until ${at(timing.until)}` : '',
    ...timing.windows.map((window) => `${window.days.map((day) => DAY_NAMES[day]).join(', ')} ${window.from}-${window.to}${overnight(window) ? ' (the next day)' : ''}`),
  ].filter(Boolean);
  return [
    version && enabled ? news : '',
    plan.length ? `schedule (${zone}): ${plan.join('; ')}` : '',
    isTimed(timing) || timing.pause ? (timing.closedText.trim() ? `says while closed: ${quoted(timing.closedText, TEXT_MAX)}` : 'has no message for the time it is closed') : '',
  ]
    .filter(Boolean)
    .join('; ');
}

const quoted = (value: string, max: number) => (value.trim() ? `"${clip(oneLine(value), max)}"` : '(no text)');

function messageGist(step: Extract<FlowStep, { kind: 'message' }>, max: number): string {
  const { action, header } = step;
  const media = header.kind === 'none' || header.kind === 'text' ? '' : ` with ${header.kind}${header.url.trim() ? '' : ' (no address yet)'}`;
  const text = quoted(step.text, max);
  if (action.type === 'buttons') return `buttons${media} ${text}`;
  if (action.type === 'list') return `list ${text}`;
  if (action.type === 'link') return `link${media} ${text} opens ${action.url.trim() || '(no address yet)'}`;
  if (action.type === 'cards') return `carousel of ${action.cards.length} cards ${text}`;
  if (action.type === 'products') return `products (${action.view}) ${text}`;
  return `message${media} ${text}`;
}

export function stepGist(step: FlowStep, max = TEXT_MAX): string {
  switch (step.kind) {
    case 'message':
      return messageGist(step, max);
    case 'ask':
      return `question (${step.type}) ${quoted(step.text, max)}${step.saveAs ? ` saved as ${step.saveAs}` : ''}`;
    case 'form':
      return `form (${step.mode === 'native' ? 'WhatsApp Flow' : 'in the chat'}) ${quoted(step.text, max)} asks ${step.screens.flatMap((screen) => screen.fields.map((field) => field.id)).join(', ') || 'nothing yet'}`;
    case 'template':
      return `template ${step.template || '(no name yet)'} [${step.language}, ${step.category}] ${quoted(step.text, max)}`;
    case 'branch':
      return `branch on ${[...new Set(step.rules.flatMap((rule) => rule.when.map((item) => item.name).filter(Boolean)))].join(', ') || 'nothing yet'}`;
    case 'set':
      return `sets ${step.values.map((item) => item.name).filter(Boolean).join(', ') || 'nothing yet'}`;
    case 'request':
      return `request ${step.method} ${clip(step.url, max) || '(no address yet)'}${step.save.length ? ` saves ${step.save.map((item) => item.name).join(', ')}` : ''}`;
    case 'claude':
      return `Claude ${step.use === 'answer' ? 'answers' : step.use === 'write' ? 'writes' : 'picks'} ${quoted(step.instruction, max)}`;
    case 'wait':
      return step.until === 'time' ? `waits ${step.amount} ${step.unit}` : `waits for ${step.until}, at most ${step.amount} ${step.unit}`;
    case 'verify':
      return `one-time code with template ${step.template || '(no name yet)'}`;
    case 'notify':
      return `note for the team ${quoted(step.text, max)}`;
    case 'handoff':
      return `hands over to a person ${quoted(step.text, max)}`;
    case 'flow':
      return `goes to flow ${step.flow || '(none chosen)'}${step.returns ? ' and comes back' : ''}`;
    default:
      return `end ${quoted(step.text, max)}`;
  }
}

function exitText(exit: Exit): string {
  const name = exit.role === 'option' || exit.role === 'rule' ? `"${clip(oneLine(exit.label), 40) || '…'}"` : exit.role;
  return `${name} → ${exit.to || 'end'}`;
}

export interface FlowNumbers {
  started: number;
  finished: number;
  active: number;
  failed: number;
}

export interface FlowNews {
  state: string;
  problems: readonly string[];
  numbers: FlowNumbers | null;
  reach: Readonly<Record<string, number>>;
}

const list = (items: readonly string[]) => items.map((item) => `"${item}"`).join(', ');

export function flowHead(id: string, form: Pick<FlowForm, 'name' | 'description' | 'definition'>, news: FlowNews): string {
  const { settings, steps } = form.definition;
  const starts = [
    settings.words.length ? `the messages ${list(settings.words)}${settings.match === 'contains' ? ' anywhere in a message' : ''}` : '',
    settings.when.trim() ? `Claude, when: ${oneLine(settings.when)}` : '',
    settings.offer ? `a button of the bot${settings.label.trim() ? ` "${settings.label.trim()}"` : ''}` : '',
  ].filter(Boolean);
  const { numbers } = news;
  return [
    `Flow "${form.name}" (id ${id}): ${news.state}; ${steps.length} steps`,
    form.description ? `about: ${oneLine(form.description)}` : '',
    `starts with: ${starts.join('; ') || 'nothing; only another flow can lead here'}`,
    numbers && numbers.started ? `last 30 days: started ${numbers.started}, finished ${numbers.finished}, still running ${numbers.active}, failed ${numbers.failed}` : '',
    ...news.problems.map((problem) => `problem: ${problem}`),
  ]
    .filter(Boolean)
    .join('\n');
}

export function flowDigest(id: string, form: Pick<FlowForm, 'name' | 'description' | 'definition'>, news: FlowNews, max = TEXT_MAX): string {
  const { settings, start, steps } = form.definition;
  const words = [
    settings.menuWords.length ? `menu words ${list(settings.menuWords)} lead to ${settings.menuTo || start}` : '',
    settings.backWords.length ? `back words ${list(settings.backWords)}` : '',
    settings.stopWords.length ? `stop words ${list(settings.stopWords)}` : '',
    `anything unexpected: ${settings.off === 'answer' ? 'Claude answers, then the step is shown again' : settings.off === 'repeat' ? 'the step is shown again' : 'the flow ends'}`,
  ].filter(Boolean);
  const lines = steps.map((step) => {
    const seen = news.reach[step.id];
    const exits = exitsOf(step).map(exitText);
    return `- ${step.id}${step.id === start ? ' (first)' : ''}${step.name ? ` "${oneLine(step.name)}"` : ''}: ${stepGist(step, max)}${exits.length ? ` | ${exits.join('; ')}` : ''}${seen ? ` | reached ${seen} times` : ''}`;
  });
  return [flowHead(id, form, news), words.join('; '), lines.length ? `steps:\n${lines.join('\n')}` : 'steps: none yet'].join('\n');
}
