import { describe, expect, it } from 'vitest';
import { blocking, checkFlow } from '@/core/botflow/check';
import type { FlowInput } from '@/core/botflow/engine';
import { formFields, optionKey } from '@/core/botflow/engine';
import type { OutMessage } from '@/core/botflow/message';
import { payloadOf } from '@/core/botflow/message';
import type { FlowForm, FlowStep, FlowView } from '@/core/botflow/model';
import { WA, flowFormSchema, optionsOf, stepById } from '@/core/botflow/model';
import type { SimSetup, SimState } from '@/core/botflow/sim';
import { previewStep, readSimLink, simAgain, simContinues, simEnter, simLink, simReceive, simSkip, simStart, simStep, simValues } from '@/core/botflow/sim';
import { STARTERS, blankFlow, starterFlow } from '@/core/botflow/starters';
import { hasKey, translateDynamic } from '@/shared/i18n/translate';
import { FLOW_NOW, everyStep, setupFor } from './fixtures/bot-flow';

const LOCALES = ['en', 'tr'] as const;
const say = (locale: (typeof LOCALES)[number]) => (key: string) => translateDynamic(locale, key, undefined, `missing:${key}`);
const viewOf = (id: string, form: FlowForm): FlowView => ({ id, name: form.name, definition: form.definition });

const SAMPLES: Record<string, string> = { text: 'Some words', number: '42', email: 'deniz@example.com', phone: '+905550000001', date: '24.12.2026', link: 'https://example.com' };

function answerFor(step: FlowStep, setup: SimSetup, sim: SimState, turn: number): { input: FlowInput; said: string } | null {
  const waiting = sim.run.state.waiting;
  if (!waiting) return null;
  const flow = sim.run.state.flow;
  if (waiting.for === 'choice') {
    const options = optionsOf(step);
    const option = options[turn % options.length];
    return { input: { type: 'choice', id: optionKey(flow, step.id, option.id), label: option.label }, said: option.label };
  }
  if (waiting.for === 'answer' && step.kind === 'ask') return { input: { type: 'text', text: SAMPLES[step.type] ?? 'Some words' }, said: 'typed' };
  if (waiting.for === 'field' && step.kind === 'form') {
    const field = formFields(step)[sim.run.state.field ?? 0];
    const typed = field.type === 'choice' || field.type === 'choices' ? '1' : field.type === 'consent' ? setup.words.accept : (SAMPLES[field.type] ?? 'Some words');
    return { input: { type: 'text', text: typed }, said: typed };
  }
  if (waiting.for === 'verify') return { input: { type: 'verify', code: sim.run.state.check?.code ?? '' }, said: '' };
  return null;
}

const texts = (sim: SimState) => sim.entries.filter((entry) => entry.kind === 'out').map((entry) => ('text' in entry.out ? entry.out.text : ''));
const outs = (sim: SimState): OutMessage[] => sim.entries.flatMap((entry) => (entry.kind === 'out' ? [entry.out] : []));

function withinLimits(out: OutMessage): void {
  const payload = payloadOf(out) as { type: string; interactive?: { type: string; body?: { text: string }; footer?: { text: string }; action: { button?: string; buttons?: { reply: { id: string; title: string } }[]; sections?: { title?: string; rows: { id: string; title: string; description?: string }[] }[] } }; text?: { body: string } };
  if (payload.type === 'text') expect(payload.text?.body.length).toBeLessThanOrEqual(4096);
  const { interactive } = payload;
  if (!interactive) return;
  if (interactive.footer) expect(interactive.footer.text.length).toBeLessThanOrEqual(60);
  if (interactive.type === 'button') {
    const buttons = interactive.action.buttons ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.length).toBeLessThanOrEqual(WA.buttons);
    for (const { reply } of buttons) expect([reply.title, reply.title.length <= 20 && reply.id.length <= 256]).toEqual([reply.title, true]);
    expect(new Set(buttons.map(({ reply }) => reply.title)).size).toBe(buttons.length);
  }
  if (interactive.type === 'list') {
    const rows = (interactive.action.sections ?? []).flatMap((section) => section.rows);
    expect(interactive.action.button?.length).toBeLessThanOrEqual(20);
    expect(rows.length).toBeLessThanOrEqual(10);
    for (const row of rows) expect([row.title, row.title.length <= 24 && (row.description ?? '').length <= 72 && row.id.length <= 200]).toEqual([row.title, true]);
  }
}

describe('the ready flows', () => {
  for (const locale of LOCALES)
    for (const starter of STARTERS)
      it(`${starter} works in ${locale} from the first message to the last`, async () => {
        const form = starterFlow(starter, say(locale));
        expect(JSON.stringify(form)).not.toMatch(/missing:|botflow\./);
        expect(flowFormSchema.safeParse(form).success).toBe(true);
        const issues = checkFlow(form.definition, { publicUrl: true, claude: true, secrets: [] });
        expect(blocking(issues)).toEqual([]);
        for (const issue of issues) expect([issue.key, hasKey(issue.key)]).toEqual([issue.key, true]);
        for (const word of form.definition.settings.words) expect(word.trim()).toBe(word);
        const setup = setupFor([viewOf('f1', form)], locale);
        const seen = new Set<string>();
        for (let seed = 0; seed < 12; seed += 1) {
          let sim = await simEnter(setup, 'f1', null, {}, form.definition.settings.words[0]);
          for (let turn = 0; turn < 24 && sim.run.status === 'active'; turn += 1) {
            const place = simStep(setup, sim);
            if (!place) break;
            const next = answerFor(place.step, setup, sim, seed + turn * (seed % 3));
            sim = next ? (await simReceive(setup, sim, next.input, next.said || null)).sim : await simSkip(setup, sim);
          }
          expect([sim.run.status, sim.run.error]).not.toContain('failed');
          for (const entry of sim.entries) if (entry.kind === 'out') seen.add(entry.step);
          for (const out of outs(sim)) {
            withinLimits(out);
            expect(JSON.stringify(out)).not.toContain('{{');
          }
        }
        const spoken = form.definition.steps.filter((step) => step.kind === 'message' && step.id !== 'missing' && step.id !== 'failed').map((step) => step.id);
        for (const id of spoken) expect([id, seen.has(id)]).toEqual([id, true]);
      });

  it('starts a blank flow with one message', async () => {
    const form = blankFlow(say('tr'));
    expect(blocking(checkFlow(form.definition, {}))).toEqual([]);
    const sim = await simEnter(setupFor([viewOf('f1', form)], 'tr'), 'f1', null);
    expect(sim.run.status).toBe('done');
    expect(outs(sim)).toHaveLength(1);
  });
});

describe('trying a flow in the console', () => {
  const setup = setupFor([viewOf('flow-1', everyStep()), viewOf('flow-2', blankFlow(say('en')))]);

  it('writes what the person said and what the bot sent, and keeps the values', async () => {
    let sim = await simEnter(setup, 'flow-1', null, {}, 'DEMO');
    expect(sim.entries.map((entry) => entry.kind)).toEqual(['in', 'out', 'out']);
    sim = (await simReceive(setup, sim, { type: 'choice', id: optionKey('flow-1', 'pick', 'a'), label: 'List' }, 'List')).sim;
    expect(simStep(setup, sim)?.step.id).toBe('rows');
    expect(simValues(setup, sim)).toContainEqual({ name: 'topic', value: 'list' });
  });

  it('does not change the state it was given', async () => {
    const before = await simEnter(setup, 'flow-1', null);
    const copy = structuredClone(before);
    await simReceive(setup, before, { type: 'choice', id: optionKey('flow-1', 'pick', 'a'), label: 'List' }, 'List');
    await simSkip(setup, before);
    await simAgain(setup, before);
    expect(before).toEqual(copy);
  });

  it('answers requests and Claude from the samples unless the real ones are asked for', async () => {
    const sampled = await simEnter(setup, 'flow-1', 'load');
    expect(sampled.entries.flatMap((entry) => (entry.kind === 'note' ? [entry.note] : []))).toEqual(['requestSample', 'claudeSample']);
    expect(simValues(setup, sampled)).toContainEqual({ name: 'status', value: 'ready' });
    const asked: string[] = [];
    const real = await simEnter(setup, 'flow-1', 'load', {
      request: async (effect) => (asked.push(effect.request.url), { ok: false, error: 'HTTP 500' }),
    });
    expect(asked).toEqual(['https://api.example.com/orders']);
    expect(real.entries.some((entry) => entry.kind === 'note' && entry.note === 'requestFailed' && entry.text === 'HTTP 500')).toBe(true);
    expect(real.run.status).toBe('handoff');
  });

  it('jumps over a wait and follows the time a step allows', async () => {
    const sim = await simEnter(setup, 'flow-1', 'pick');
    const late = await simSkip(setup, sim);
    expect(late.entries.some((entry) => entry.kind === 'note' && entry.note === 'skipped')).toBe(true);
    expect(texts(late).at(-1)).toBe('Thanks!');
    expect(late.run.status).toBe('done');
    expect(late.skew).toBeGreaterThanOrEqual(30 * 60_000);
  });

  it('opens a finished flow again with an old button or a menu word, but not with other text', async () => {
    const done = await simEnter(setup, 'flow-1', 'end');
    expect(done.run.status).toBe('done');
    expect(simContinues(setup, done, { type: 'text', text: 'hello there' })).toBe(false);
    expect(simContinues(setup, done, { type: 'text', text: 'MENU' })).toBe(true);
    const again = (await simReceive(setup, done, { type: 'choice', id: optionKey('flow-1', 'pick', 'b'), label: 'Cards' }, 'Cards')).sim;
    expect(again.run.status).toBe('active');
    expect(outs(again).at(-1)?.type).toBe('cards');
  });

  it('checks a code on its own page and never shows it in the chat', async () => {
    const sim = await simEnter(setup, 'flow-1', 'code');
    const code = sim.run.state.check?.code ?? '';
    expect(code).toMatch(/^\d{6}$/);
    const wrong = (await simReceive(setup, sim, { type: 'verify', code: 'nope' }, null)).sim;
    expect(wrong.entries.at(-1)).toMatchObject({ kind: 'note', note: 'wrong' });
    const right = (await simReceive(setup, wrong, { type: 'verify', code }, null)).sim;
    expect(right.run.status).toBe('done');
  });

  it('fills in samples for what was saved before the step or in another flow', async () => {
    const middle = await simEnter(setup, 'flow-1', 'tell');
    expect(simValues(setup, middle)).toContainEqual({ name: 'status', value: 'ready' });
    const given = await simEnter({ ...setup, given: { order_no: '[order no]' } }, 'flow-2', null);
    expect(simValues(setup, given)).toEqual([{ name: 'order_no', value: '[order no]' }]);
  });

  it('has its own links', () => {
    expect(readSimLink(simLink('open', 'site', 'button'))).toEqual({ kind: 'open', step: 'site', part: 'button' });
    expect(readSimLink('https://example.com/open/site')).toBeNull();
    expect(simStart(setup, 'flow-1').entries).toEqual([]);
  });

  it('draws every step without running it', () => {
    const flow = viewOf('flow-1', everyStep());
    for (const step of flow.definition.steps) {
      const drawn = previewStep(setup, flow, step);
      const silent = ['branch', 'set', 'request', 'claude', 'wait', 'notify', 'flow'].includes(step.kind);
      expect([step.id, drawn.length > 0]).toEqual([step.id, !silent]);
      expect(JSON.stringify(drawn)).not.toContain('{{');
      for (const out of drawn) withinLimits(out);
    }
    const hello = previewStep(setup, flow, stepById(flow.definition, 'hello') as FlowStep);
    expect(hello[0]).toMatchObject({ type: 'media', url: 'https://example.com/hello.png' });
    expect(setup.now()).toBe(FLOW_NOW);
  });
});
