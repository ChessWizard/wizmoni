import { describe, expect, it } from 'vitest';
import type { EffectResult, FlowEffect, FlowEnv, FlowInput, FlowRun, FlowWords, Outcome, Play } from '@/core/botflow/engine';
import { FLOW_WORDS, INLINE_WAIT_MS, MAX_FAILS, REPEAT_TAP_MS, enter, meets, newRun, nextWake, optionKey, readAnswer, readDate, receive, repeat, startedBy } from '@/core/botflow/engine';
import type { OutMessage } from '@/core/botflow/message';
import { transcriptOf } from '@/core/botflow/message';
import type { FlowDefinition, FlowView } from '@/core/botflow/model';
import { flowDefinitionSchema } from '@/core/botflow/model';
import { clip, codeFrom, fill, foldText, hasWord, isWord, numbered, plainValue, readPath } from '@/core/botflow/text';

const NOW = Date.UTC(2026, 11, 23, 9, 30);
const words = Object.fromEntries(FLOW_WORDS.map((word) => [word, `<${word}>`])) as FlowWords;
words.codeText = 'Code {code}';
words.skip = 'Skip';
words.accept = 'I agree';
words.decline = 'No';

function flowOf(id: string, input: Record<string, unknown>): FlowView {
  return { id, name: id, definition: flowDefinitionSchema.parse(input) as FlowDefinition };
}

interface Sim {
  env: FlowEnv;
  run: FlowRun;
  effects: FlowEffect[];
  outs: OutMessage[];
  clock: { at: number };
  status: { state: 'sent' | 'delivered' | 'read' | 'failed' | null; at: number | null };
  start(at?: string): void;
  send(input: FlowInput): Outcome;
  say(text: string): Outcome;
  tap(step: string, option: string, label?: string, flow?: string): Outcome;
  again(): void;
  texts(): string[];
}

function sim(flows: FlowView[], answer: (effect: FlowEffect) => EffectResult | undefined = () => undefined): Sim {
  const clock = { at: NOW };
  const status: Sim['status'] = { state: null, at: null };
  let seed = 7;
  const env: FlowEnv = {
    flows: new Map(flows.map((flow) => [flow.id, flow])),
    contact: { name: 'Ayşe Yılmaz', phone: '+905551112233' },
    bot: 'Demo',
    words,
    format: { locale: 'tr-TR', timeZone: 'Europe/Istanbul' },
    now: () => clock.at,
    random: () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    },
    link: (kind, step, part) => `https://console.example.com/api/bots/${kind}/${['r1', step, part].filter(Boolean).join('.')}`,
    delivery: () => status,
  };
  const run = newRun('r1', flows[0].id, env);
  const effects: FlowEffect[] = [];
  const outs: OutMessage[] = [];
  let sent = 0;
  const drive = <T>(play: Play<T>): T => {
    let turn = play.next();
    while (!turn.done) {
      const effect = turn.value;
      effects.push(effect);
      let result = answer(effect);
      if (!result) result = effect.type === 'send' ? { ok: true, id: `wamid.${(sent += 1)}` } : { ok: true };
      if (effect.type === 'send' && result.ok) outs.push(effect.out);
      turn = play.next(result);
    }
    return turn.value;
  };
  return {
    env,
    run,
    effects,
    outs,
    clock,
    status,
    start: (at = '@start') => drive(enter(run, at, env)),
    send: (input) => drive(receive(run, input, env)),
    say: (text) => drive(receive(run, { type: 'text', text }, env)),
    tap: (step, option, label = option, flow = flows[0].id) => drive(receive(run, { type: 'choice', id: optionKey(flow, step, option), label }, env)),
    again: () => drive(repeat(run, env)),
    texts: () => outs.map(transcriptOf),
  };
}

const option = (id: string, label: string, to = '', extra: Record<string, unknown> = {}) => ({ id, label, to, ...extra });

const menuFlow = () =>
  flowOf('main', {
    start: 'hello',
    settings: { words: ['MERHABA'], menuWords: ['menü'], backWords: ['geri'], stopWords: ['dur'], stopText: 'Tamam, {{first_name}}.', off: 'answer' },
    steps: [
      { id: 'hello', kind: 'message', text: 'Hoş geldin {{first_name}}!', action: { type: 'buttons', options: [option('go', 'Başlayalım 🚀', 'topic'), option('order', 'Sipariş', 'code'), option('bye', 'Kapat', '@stop')] } },
      { id: 'topic', kind: 'message', mark: 'Konu', text: 'Bir konu seç', saveAs: 'topic', action: { type: 'list', button: 'Seç', sections: [{ title: '', options: [option('a', 'Fiyatlar', 'thanks'), option('b', 'Kargo', 'thanks', { value: 'kargo' })] }] } },
      { id: 'thanks', kind: 'message', text: '{{topic}} seçildi. ({{completed_count}}: {{completed}})', next: '' },
      { id: 'code', kind: 'set', values: [{ name: 'order_no', type: 'code', value: 'DEMO-####' }, { name: 'state', value: 'Hazırlanıyor' }], next: 'order' },
      { id: 'order', kind: 'message', text: '{{order_no}} durumu: {{state}}', action: { type: 'buttons', options: [option('menu', 'Menü', '@menu'), option('back', 'Geri', '@back')] } },
    ],
  });

describe('flow text', () => {
  it('matches Turkish words whatever their case, accents and punctuation', () => {
    expect(foldText('İPTAL ŞIK')).toBe('iptal sik');
    expect(isWord(' menü! ', ['MENÜ'])).toBe(true);
    expect(isWord('DIŞ', ['dış'])).toBe(true);
    expect(isWord('menüye dön', ['menü'])).toBe(false);
    expect(hasWord('ben gateway demosunu istiyorum', ['Gateway'])).toBe(true);
    expect(hasWord('gatewaydemo', ['Gateway'])).toBe(false);
  });

  it('fills variables once, with filters and a text for an empty one', () => {
    const lookup = (name: string) => ({ name: 'Ayşe {{phone}}', at: String(NOW), empty: '' })[name];
    const format = { locale: 'tr-TR', timeZone: 'Europe/Istanbul' };
    expect(fill('Merhaba {{name}}', lookup, format)).toBe('Merhaba Ayşe {{phone}}');
    expect(fill('{{at|time}} · {{ at | date }}', lookup, format)).toBe('12:30 · 23.12.2026');
    expect(fill('{{empty|henüz yok}} {{missing}}!', lookup, format)).toBe('henüz yok !');
    expect(fill('Bearer {{secret.KEY}}', lookup, format)).toBe('Bearer {{secret.KEY}}');
    expect(fill('{{done|list|nothing yet}}', (name) => (name === 'done' ? 'Prices, Terms & support' : undefined), format)).toBe('• Prices\n• Terms & support');
    expect(fill('{{done|list|nothing yet}}', () => '', format)).toBe('nothing yet');
    expect(fill('{{spend|number}} · {{count|number}}', (name) => (name === 'spend' ? '28.9184' : '12500'), format)).toBe('28,92 · 12.500');
  });

  it('numbers the variables of a template in order', () => {
    const { text, slots } = numbered('{{order_no}} için {{state|yok}} ve {{order_no}}');
    expect(text).toBe('{{1}} için {{2}} ve {{3}}');
    expect(slots.map((slot) => slot.name)).toEqual(['order_no', 'state', 'order_no']);
  });

  it('makes codes from a pattern, reads JSON paths and never cuts an emoji in half', () => {
    expect(codeFrom('GW-####', () => 0.5)).toBe('GW-5555');
    expect(readPath({ data: { items: [{ id: 4 }] } }, 'data.items[0].id')).toBe(4);
    expect(plainValue([1, 'iki'])).toBe('1, iki');
    expect(clip('abc🚀def', 5)).toBe('abc…');
  });
});

describe('walking a flow', () => {
  it('sends the first step and waits for a choice', () => {
    const s = sim([menuFlow()]);
    s.start();
    expect(s.outs).toHaveLength(1);
    expect(s.outs[0]).toMatchObject({ type: 'buttons', text: 'Hoş geldin Ayşe!', options: [{ id: 'wz:main:hello:go', label: 'Başlayalım 🚀' }, { id: 'wz:main:hello:order' }, { id: 'wz:main:hello:bye' }] });
    expect(s.run.status).toBe('active');
    expect(s.run.state.waiting).toEqual({ for: 'choice', until: null });
  });

  it('follows a tap, keeps the chosen value and finishes', () => {
    const s = sim([menuFlow()]);
    s.start();
    expect(s.tap('hello', 'go')).toBe('handled');
    expect(s.tap('topic', 'b', 'Kargo')).toBe('handled');
    expect(s.texts().at(-1)).toBe('kargo seçildi. (1: Konu)');
    expect(s.run.status).toBe('done');
    expect(s.run.state.vars.topic).toBe('kargo');
  });

  it('takes a typed label, its number or its unique beginning as the choice', () => {
    for (const said of ['başlayalım', '1', 'Başla']) {
      const s = sim([menuFlow()]);
      s.start();
      expect(s.say(said)).toBe('handled');
      expect(s.run.state.step).toBe('topic');
    }
  });

  it('leaves anything else to the bot and then shows the step again', () => {
    const s = sim([menuFlow()]);
    s.start();
    expect(s.say('Bu hizmet ücretli mi?')).toBe('unknown');
    s.again();
    expect(s.outs.at(-1)).toMatchObject({ type: 'buttons', text: '<pick>', options: [{ label: 'Başlayalım 🚀' }, {}, {}] });
  });

  it('repeats the step or leaves the flow when the flow says so', () => {
    const repeating = menuFlow();
    repeating.definition.settings.off = 'repeat';
    repeating.definition.settings.offText = 'Bir düğmeye dokun';
    const first = sim([repeating]);
    first.start();
    expect(first.say('farklı bir şey')).toBe('handled');
    expect(first.texts().at(-1)).toBe('Bir düğmeye dokun');
    const leaving = menuFlow();
    leaving.definition.settings.off = 'leave';
    const second = sim([leaving]);
    second.start();
    expect(second.say('farklı bir şey')).toBe('left');
    expect(second.run.status).toBe('stopped');
  });

  it('knows the menu, back and stop words at any stage', () => {
    const s = sim([menuFlow()]);
    s.start();
    s.tap('hello', 'order');
    expect(s.texts().at(-1)).toMatch(/^DEMO-\d{4} durumu: Hazırlanıyor$/);
    s.say('GERİ');
    expect(s.run.state.step).toBe('hello');
    s.tap('hello', 'go');
    s.say('MENÜ');
    expect(s.run.state.step).toBe('hello');
    s.say('Dur');
    expect(s.run.status).toBe('stopped');
    expect(s.texts().at(-1)).toBe('Tamam, Ayşe.');
  });

  it('runs an older button, and a double tap only once', () => {
    const s = sim([menuFlow()]);
    s.start();
    s.tap('hello', 'go');
    expect(s.tap('hello', 'order')).toBe('handled');
    const code = s.run.state.vars.order_no;
    const count = s.outs.length;
    expect(s.tap('hello', 'order')).toBe('ignored');
    expect(s.outs).toHaveLength(count);
    s.clock.at += REPEAT_TAP_MS + 1;
    expect(s.tap('hello', 'order')).toBe('handled');
    expect(s.run.state.vars.order_no).not.toBe(code);
  });

  it('counts a tap sent while the flow was still answering the first one once', () => {
    let clock: { at: number } | null = null;
    const slow = flowOf('main', { start: 'ask', steps: [{ id: 'ask', kind: 'message', text: 'Hazır mısın?', action: { type: 'buttons', options: [option('go', 'Evet', 'pause')] } }, { id: 'pause', kind: 'wait', until: 'time', amount: 15, unit: 'seconds', next: 'ask' }] });
    const s = sim([slow], (effect) => {
      if (effect.type !== 'sleep' || !clock) return undefined;
      clock.at += effect.ms;
      return { ok: true };
    });
    clock = s.clock;
    s.start();
    const tap = (at: number) => s.send({ type: 'choice', id: optionKey('main', 'ask', 'go'), label: 'Evet', at });
    expect(tap(NOW)).toBe('handled');
    expect(s.clock.at).toBe(NOW + 15_000);
    expect(tap(NOW + 12_000)).toBe('ignored');
    expect(s.outs).toHaveLength(2);
    expect(tap(NOW + 15_000 + REPEAT_TAP_MS)).toBe('handled');
    expect(s.outs).toHaveLength(3);
  });

  it('stops a flow that goes round without waiting for anyone', () => {
    const s = sim([flowOf('loop', { start: 'a', steps: [{ id: 'a', kind: 'set', values: [{ name: 'n', type: 'add', value: '1' }], next: 'a' }] })]);
    s.start();
    expect(s.run).toMatchObject({ status: 'failed', error: 'loop' });
  });

  it('goes to the failure step when a message is refused, else fails', () => {
    const definition = { start: 'a', steps: [{ id: 'a', kind: 'template', template: 'x', text: 'Hi', onFail: 'b' }, { id: 'b', kind: 'message', text: 'Plain' }] };
    const refuse = (effect: FlowEffect): EffectResult | undefined => (effect.type === 'send' && effect.out.type === 'template' ? { ok: false, error: '#132001 no template' } : undefined);
    const s = sim([flowOf('f', definition)], refuse);
    s.start();
    expect(s.texts()).toEqual(['Plain']);
    expect(s.run.status).toBe('done');
    const t = sim([flowOf('f', { ...definition, steps: [{ ...definition.steps[0], onFail: '' }] })], refuse);
    t.start();
    expect(t.run).toMatchObject({ status: 'failed', error: '#132001 no template' });
  });
});

describe('questions', () => {
  it('checks an answer before it goes on', () => {
    const s = sim([flowOf('ask', { start: 'mail', settings: { off: 'answer' }, steps: [{ id: 'mail', kind: 'ask', type: 'email', text: 'E-posta?', saveAs: 'mail', retry: 'Geçersiz', next: 'end' }, { id: 'end', kind: 'end', text: '{{mail}} kaydedildi' }] })]);
    s.start();
    expect(s.say('ayse(at)x')).toBe('handled');
    expect(s.texts().at(-1)).toBe('Geçersiz');
    expect(s.say('Neden istiyorsunuz?')).toBe('unknown');
    s.again();
    expect(s.texts().at(-1)).toBe('E-posta?');
    s.say(' Ayse@Example.com ');
    expect(s.texts().at(-1)).toBe('ayse@example.com kaydedildi');
    expect(s.run.status).toBe('done');
  });

  it('gives up after the allowed tries when there is a step for it', () => {
    const s = sim([flowOf('ask', { start: 'n', steps: [{ id: 'n', kind: 'ask', type: 'number', min: 1, max: 5, text: 'Puan?', saveAs: 'n', tries: 2, next: 'ok', onFail: 'no' }, { id: 'ok', kind: 'end', text: 'ok' }, { id: 'no', kind: 'end', text: 'no' }] })]);
    s.start();
    s.say('9');
    s.say('on');
    expect(s.texts().at(-1)).toBe('no');
  });

  it('reads numbers, dates, phones and links people type', () => {
    expect(readAnswer('number', '1.250,50')).toBe('1250.5');
    expect(readAnswer('number', '1,250.5')).toBe('1250.5');
    expect(readAnswer('number', '3,5')).toBe('3.5');
    expect(readAnswer('phone', '+90 555 111 22 33')).toBe('+905551112233');
    expect(readAnswer('phone', '12')).toBeNull();
    expect(readAnswer('link', 'example.com/a')).toBe('https://example.com/a');
    expect(readDate('23.12.2026')).toBe('2026-12-23');
    expect(readDate('31/02/2026')).toBeNull();
  });

  it('takes a location and a shared contact', () => {
    const s = sim([flowOf('f', { start: 'where', steps: [{ id: 'where', kind: 'ask', type: 'location', text: 'Neredesin?', saveAs: 'place', next: 'who' }, { id: 'who', kind: 'ask', type: 'contact', text: 'Numaran?', saveAs: 'tel', next: 'end' }, { id: 'end', kind: 'end', text: '{{place}} / {{tel_name}} {{tel}}' }] })]);
    s.start();
    expect(s.outs[0]).toEqual({ type: 'location', text: 'Neredesin?' });
    s.send({ type: 'location', lat: 41.01, lng: 28.97, address: 'Fatih' });
    s.send({ type: 'contact', name: 'Ayşe', phone: '+90555' });
    expect(s.texts().at(-1)).toBe('Fatih / Ayşe +90555');
    expect(s.run.state.vars.place_lat).toBe('41.01');
  });
});

describe('forms', () => {
  const screens = [
    { title: 'Proje', button: 'Devam', fields: [{ id: 'kind', label: 'Ne geliştiriyorsun?', type: 'choice', options: [{ id: 'saas', label: 'SaaS' }, { id: 'shop', label: 'E-ticaret' }] }, { id: 'needs', label: 'Neler lazım?', type: 'choices', options: [{ id: 'otp', label: 'OTP' }, { id: 'ads', label: 'Pazarlama' }, { id: 'log', label: 'Analitik' }] }] },
    { title: 'Not', button: 'Bitir', fields: [{ id: 'note', label: 'Not?', type: 'paragraph', required: false }, { id: 'ok', label: 'Onaylıyor musun?', type: 'consent' }] },
  ];
  const formFlow = (mode: string) => flowOf('form', { start: 'form', steps: [{ id: 'form', kind: 'form', mode, text: 'Birkaç soru', button: 'Başla', formId: '123456', screens, next: 'end' }, { id: 'end', kind: 'end', text: '{{kind}} | {{needs}} | {{note|-}} | {{ok}}' }] });

  it('asks the questions one by one in the chat', () => {
    const s = sim([formFlow('chat')]);
    s.start();
    expect(s.outs[0]).toEqual({ type: 'text', text: 'Birkaç soru' });
    expect(s.outs[1]).toMatchObject({ type: 'buttons', text: 'Ne geliştiriyorsun?' });
    s.send({ type: 'choice', id: 'wz:form:form:kind.shop', label: 'E-ticaret' });
    expect(s.texts().at(-1)).toBe('Neler lazım?\n\n1. OTP\n2. Pazarlama\n3. Analitik\n\n<several>');
    expect(s.say('1, 9')).toBe('handled');
    expect(s.texts().at(-1)).toBe('<several>');
    s.say('1 ve analitik');
    s.say('geçiyorum');
    expect(s.outs.at(-1)).toMatchObject({ type: 'buttons', options: [{ label: 'I agree' }, { label: 'No' }] });
    s.say('I agree');
    expect(s.texts().at(-1)).toBe('E-ticaret | OTP, Analitik | geçiyorum | I agree');
  });

  it('opens the WhatsApp form and turns its answer into labels', () => {
    const s = sim([formFlow('native')]);
    s.start();
    expect(s.outs).toHaveLength(1);
    expect(s.outs[0]).toMatchObject({ type: 'form', formId: '123456', button: 'Başla', token: 'wz:form:form:r1' });
    expect(s.send({ type: 'form', token: 'wz:form:form:r1', values: { flow_token: 'wz:form:form:r1', kind: 'saas', needs: ['otp', 'ads'], note: '', ok: true } })).toBe('handled');
    expect(s.texts().at(-1)).toBe('SaaS | OTP, Pazarlama | - | I agree');
  });

  it('reads the answer of a form opened by a template with the form step that has the same ID', () => {
    const invite = (formId: string) => ({ id: 'invite', kind: 'template', category: 'marketing', template: 'invite_tr', text: 'Üç soru', buttons: [{ id: 'open', type: 'form', label: 'Başla', formId }], next: 'end', onFail: 'form' });
    const flow = (formId: string) => flowOf('main', { start: 'invite', steps: [invite(formId), { id: 'form', kind: 'form', text: 'Birkaç soru', formId: '123456', screens, next: 'end' }, { id: 'end', kind: 'end', text: '{{kind}} | {{ok}}' }] });
    for (const [formId, text] of [['123456', 'SaaS | I agree'], ['654321', 'saas | true']]) {
      const s = sim([flow(formId)]);
      s.start();
      s.send({ type: 'form', token: 'wz:main:invite:r1', values: { kind: 'saas', ok: true } });
      expect(s.texts().at(-1)).toBe(text);
    }
  });

  it('falls back to the chat when the form cannot be sent', () => {
    const s = sim([formFlow('native')], (effect) => (effect.type === 'send' && effect.out.type === 'form' ? { ok: false, error: 'unsupported' } : undefined));
    s.start();
    expect(s.outs.map((out) => out.type)).toEqual(['text', 'buttons']);
    expect(s.run.status).toBe('active');
  });
});

describe('branches, requests and Claude', () => {
  it('takes the first rule that holds', () => {
    const format = { locale: 'tr-TR', timeZone: 'UTC' };
    const lookup = (name: string) => ({ need: 'Pazarlama', total: '1.250', none: '' })[name];
    expect(meets({ name: 'need', op: 'oneof', value: 'otp, PAZARLAMA' }, lookup, format)).toBe(true);
    expect(meets({ name: 'total', op: 'gt', value: '1000' }, lookup, format)).toBe(true);
    expect(meets({ name: 'none', op: 'empty', value: '' }, lookup, format)).toBe(true);
    expect(meets({ name: 'need', op: 'isnt', value: 'pazarlama' }, lookup, format)).toBe(false);
  });

  it('puts variables safely into a request and reads its answer', () => {
    const flow = flowOf('r', {
      start: 'ask',
      steps: [
        { id: 'ask', kind: 'ask', text: 'Ad?', saveAs: 'who', next: 'call' },
        { id: 'call', kind: 'request', method: 'POST', url: 'https://api.example.com/p/{{who}}?q={{who}}', headers: [{ name: 'Authorization', value: 'Bearer {{secret.KEY}}' }], body: '{"name":"{{who}}"}', save: [{ path: 'data.sent', name: 'sent' }, { path: 'data.read', name: 'seen' }], next: 'end', onFail: 'sorry' },
        { id: 'end', kind: 'end', text: 'Gönderilen {{sent}}, okunan {{seen|henüz yok}}' },
        { id: 'sorry', kind: 'end', text: 'Şu an okunamadı' },
      ],
    });
    const s = sim([flow], (effect) => (effect.type === 'request' ? { ok: true, data: { data: { sent: 12, read: null } } } : undefined));
    s.start();
    s.say('a"b/c&d');
    const request = s.effects.find((effect) => effect.type === 'request');
    expect(request).toMatchObject({ request: { method: 'POST', url: 'https://api.example.com/p/a%22b%2Fc%26d?q=a%22b%2Fc%26d', headers: [{ name: 'Authorization', value: 'Bearer {{secret.KEY}}' }], body: '{"name":"a\\"b/c&d"}' } });
    expect(s.texts().at(-1)).toBe('Gönderilen 12, okunan henüz yok');
    const t = sim([flow], (effect) => (effect.type === 'request' ? { ok: false, error: 'HTTP 500' } : undefined));
    t.start();
    t.say('x');
    expect(t.texts().at(-1)).toBe('Şu an okunamadı');
  });

  it('lets Claude pick a way, and write a text into a variable', () => {
    const flow = flowOf('c', {
      start: 'ask',
      steps: [
        { id: 'ask', kind: 'ask', text: 'Derdin ne?', saveAs: 'issue', next: 'pick' },
        { id: 'pick', kind: 'claude', use: 'pick', instruction: 'Konu?', options: [option('bill', 'Fatura', 'write'), option('tech', 'Teknik', 'end')], onFail: 'end' },
        { id: 'write', kind: 'claude', use: 'write', instruction: 'Özetle: {{issue}}', saveAs: 'summary', next: 'end' },
        { id: 'end', kind: 'end', text: 'Özet: {{summary|yok}}' },
      ],
    });
    const s = sim([flow], (effect) => (effect.type === 'claude' ? { ok: true, text: effect.use === 'pick' ? 'bill' : ' Fatura yanlış ' } : undefined));
    s.start();
    s.say('Faturam yanlış');
    expect(s.effects.filter((effect) => effect.type === 'claude')).toMatchObject([{ use: 'pick', question: 'Faturam yanlış', options: [{ id: 'bill' }, { id: 'tech' }] }, { use: 'write', instruction: 'Özetle: Faturam yanlış' }]);
    expect(s.texts().at(-1)).toBe('Özet: Fatura yanlış');
    const t = sim([flow], (effect) => (effect.type === 'claude' ? { ok: false, error: 'no key' } : undefined));
    t.start();
    t.say('x');
    expect(t.texts().at(-1)).toBe('Özet: yok');
  });
});

describe('waiting', () => {
  it('sleeps through a short wait and keeps a long one for the timer', () => {
    const s = sim([flowOf('w', { start: 'a', steps: [{ id: 'a', kind: 'wait', amount: 3, unit: 'seconds', next: 'b' }, { id: 'b', kind: 'wait', amount: 5, unit: 'minutes', next: 'end' }, { id: 'end', kind: 'end', text: 'Süre doldu' }] })]);
    s.start();
    expect(s.effects).toEqual([{ type: 'sleep', step: 'a', ms: 3000 }]);
    expect(s.run.state.waiting).toEqual({ for: 'time', until: NOW + 300_000 });
    expect(300_000).toBeGreaterThan(INLINE_WAIT_MS);
    expect(s.send({ type: 'time' })).toBe('ignored');
    s.clock.at += 300_000;
    expect(s.send({ type: 'time' })).toBe('handled');
    expect(s.texts()).toEqual(['Süre doldu']);
  });

  it('goes on when a followed link is opened, even before the wait began', () => {
    const steps = [
      { id: 'link', kind: 'message', text: 'Takip et', action: { type: 'link', label: 'Aç', url: 'https://shop.example.com/{{ref}}', track: true }, next: 'wait' },
      { id: 'wait', kind: 'wait', until: 'open', amount: 10, unit: 'minutes', next: 'seen', late: 'late' },
      { id: 'seen', kind: 'end', text: 'Açtın' },
      { id: 'late', kind: 'end', text: 'Açmadın' },
    ];
    const s = sim([flowOf('l', { start: 'link', steps })]);
    s.start();
    expect(s.outs[0]).toMatchObject({ type: 'link', url: 'https://console.example.com/api/bots/open/r1.link' });
    expect(s.send({ type: 'open', step: 'link' })).toBe('handled');
    expect(s.texts().at(-1)).toBe('Açtın');
    const t = sim([flowOf('l', { start: 'link', steps })]);
    t.start();
    t.clock.at += 600_000;
    t.send({ type: 'time' });
    expect(t.texts().at(-1)).toBe('Açmadın');
  });

  it('waits for a message to be delivered and shows only the observed state', () => {
    const s = sim([flowOf('d', { start: 'a', steps: [{ id: 'a', kind: 'message', text: 'Durum: {{last_status}}', next: 'w' }, { id: 'w', kind: 'wait', until: 'delivered', amount: 1, unit: 'minutes', next: 'end', late: 'end' }, { id: 'end', kind: 'end', text: 'Durum: {{last_status}}' }] })]);
    s.start();
    expect(s.texts()).toEqual(['Durum: <pending>']);
    expect(s.send({ type: 'status' })).toBe('ignored');
    s.status.state = 'delivered';
    expect(s.send({ type: 'status' })).toBe('handled');
    expect(s.texts().at(-1)).toBe('Durum: <delivered>');
  });

  it('names the products of an order as the step names them', () => {
    const shop = flowOf('shop', {
      start: 'goods',
      steps: [
        { id: 'goods', kind: 'message', text: 'Pick', action: { type: 'products', view: 'list', catalog: '123456', items: [{ section: 'Bags', id: 'bag-1', name: 'City Bag' }, { section: 'Bags', id: 'bag-2', name: '' }] }, next: 'thanks' },
        { id: 'thanks', kind: 'message', text: 'Got {{order_items}} for {{order_total|—}}' },
      ],
    });
    const s = sim([shop]);
    s.start();
    expect(s.send({ type: 'order', items: '2 × bag-1, 1 × bag-2, 1 × other', total: '40 USD' })).toBe('handled');
    expect(s.outs.at(-1)).toMatchObject({ text: 'Got 2 × City Bag, 1 × bag-2, 1 × other for 40 USD' });
  });

  it('goes on when an order comes from the button of a template', () => {
    const template = (id: string, extra: Record<string, unknown>) => ({ id, kind: 'template', template: 'autumn_bags', language: 'en_US', category: 'marketing', text: 'Our new bags are here.', next: 'thanks', ...extra });
    const thanks = { id: 'thanks', kind: 'message', text: 'Got {{order_items}} for {{order_total|—}}: {{order_note|—}}' };
    const catalog = sim([flowOf('catalog', { start: 'bags', steps: [template('bags', { buttons: [{ id: 'see', type: 'catalog', label: 'View catalog' }] }), thanks] })]);
    catalog.start();
    expect(catalog.run.state.waiting).toMatchObject({ for: 'order' });
    expect(catalog.send({ type: 'order', items: '2 × bag-1', total: '40 USD', note: 'Gift wrap' })).toBe('handled');
    expect(catalog.outs.at(-1)).toMatchObject({ text: 'Got 2 × bag-1 for 40 USD: Gift wrap' });

    const mixed = sim([flowOf('mixed', { start: 'bags', steps: [template('bags', { products: [{ section: 'Bags', id: 'bag-1', name: 'City Bag' }], buttons: [{ id: 'see', type: 'products', label: 'View items' }, { id: 'no', type: 'reply', label: 'Not now', to: 'bye' }] }), thanks, { id: 'bye', kind: 'message', text: 'Another time' }] })]);
    mixed.start();
    expect(mixed.run.state.waiting).toMatchObject({ for: 'choice' });
    expect(mixed.send({ type: 'order', items: '1 × bag-1', total: '20 USD' })).toBe('handled');
    expect(mixed.outs.at(-1)).toMatchObject({ text: 'Got 1 × City Bag for 20 USD: —' });
    mixed.start();
    expect(mixed.tap('bags', 'no')).toBe('handled');
    expect(mixed.outs.at(-1)).toMatchObject({ text: 'Another time' });
  });

  it('takes data from an outside event', () => {
    const s = sim([flowOf('e', { start: 'w', steps: [{ id: 'w', kind: 'wait', until: 'event', amount: 1, unit: 'hours', next: 'end' }, { id: 'end', kind: 'end', text: 'Kargo: {{carrier}}' }] })]);
    s.start();
    s.send({ type: 'event', data: { carrier: 'Hızlı', 'bad name': 'x' } });
    expect(s.texts()).toEqual(['Kargo: Hızlı']);
    expect(s.run.state.vars).toEqual({ carrier: 'Hızlı' });
  });

  it('follows the timeout of a step, and an idle flow ends on its own clock', () => {
    const flow = menuFlow();
    const hello = flow.definition.steps[0];
    if (hello.kind === 'message') hello.timeout = { minutes: 5, to: 'thanks' };
    const s = sim([flow]);
    s.start();
    expect(nextWake(s.run, flow.definition)).toBe(NOW + 300_000);
    s.clock.at += 300_000;
    s.send({ type: 'time' });
    expect(s.run.status).toBe('done');
    const t = sim([menuFlow()]);
    t.start();
    expect(nextWake(t.run, menuFlow().definition)).toBe(NOW + 1440 * 60_000);
  });
});

describe('a message WhatsApp could not deliver in the end', () => {
  const failed = (s: Sim) => s.send({ type: 'failed', error: '#131053 Media upload error' });
  const picture = { kind: 'image', url: 'https://cdn.example.test/a.png' };
  const choices = { type: 'buttons', options: [option('go', 'Devam', 'bye')] };
  const bye = { id: 'bye', kind: 'end', text: 'Bitti' };

  it('goes out once more without its picture, and the buttons keep working', () => {
    const s = sim([flowOf('f', { start: 'hello', steps: [{ id: 'hello', kind: 'message', text: 'Merhaba', header: picture, action: choices }, bye] })]);
    s.start();
    expect(s.outs[0]).toMatchObject({ type: 'buttons', header: { kind: 'image' } });
    expect(failed(s)).toBe('handled');
    expect(s.outs).toHaveLength(2);
    expect(s.outs[1]).toMatchObject({ type: 'buttons', header: null, text: 'Merhaba' });
    expect(s.run.state).toMatchObject({ step: 'hello', waiting: { for: 'choice' }, sent: { id: 'wamid.2', plain: true } });
    s.tap('hello', 'go');
    expect(s.texts().at(-1)).toBe('Bitti');
  });

  it('takes the failure way when the simpler one fails too, else stops with the reason', () => {
    const steps = (onFail: string) => [{ id: 'hello', kind: 'message', text: 'Merhaba', header: picture, action: choices, onFail }, { id: 'plan', kind: 'message', text: 'B planı', action: choices }, bye];
    const s = sim([flowOf('f', { start: 'hello', steps: steps('plan') })]);
    s.start();
    failed(s);
    expect(failed(s)).toBe('handled');
    expect(s.texts().at(-1)).toContain('B planı');
    expect(s.run).toMatchObject({ status: 'active', state: { step: 'plan', fails: 1 } });
    const t = sim([flowOf('f', { start: 'hello', steps: steps('') })]);
    t.start();
    failed(t);
    failed(t);
    expect(t.run).toMatchObject({ status: 'failed', error: '#131053 Media upload error' });
    expect(t.outs).toHaveLength(2);
  });

  it('does not repeat what was already sent in its simpler form', () => {
    const s = sim([flowOf('f', { start: 'hello', steps: [{ id: 'hello', kind: 'message', text: 'Merhaba', header: picture, action: choices, onFail: 'bye' }, bye] })], (effect) => (effect.type === 'send' && effect.out.type === 'buttons' ? { ok: true, id: 'wamid.plain', plain: true } : undefined));
    s.start();
    failed(s);
    expect(s.outs).toHaveLength(2);
    expect(s.texts().at(-1)).toBe('Bitti');
  });

  it('never goes round between messages that all fail', () => {
    const loop = () => sim([flowOf('f', { start: 'a', steps: [{ id: 'a', kind: 'message', text: 'A', action: { type: 'buttons', options: [option('go', 'Git', 'b')] }, onFail: 'b' }, { id: 'b', kind: 'message', text: 'B', action: { type: 'buttons', options: [option('go', 'Git', 'a')] }, onFail: 'a' }] })]);
    const s = loop();
    s.start();
    for (let turn = 0; turn < 10; turn += 1) failed(s);
    expect(s.run.status).toBe('failed');
    expect(s.outs).toHaveLength(MAX_FAILS + 1);
    const t = loop();
    t.start();
    failed(t);
    expect(t.run.state.fails).toBe(1);
    t.tap('b', 'go');
    expect(t.run).toMatchObject({ status: 'active', state: { step: 'a', fails: 0 } });
  });

  it('stops waiting for a delivery that will not come', () => {
    const definition = (header: object) => ({ start: 'offer', steps: [{ id: 'offer', kind: 'template', template: 'offer_tr', text: 'Fırsat', header, next: 'got' }, { id: 'got', kind: 'wait', until: 'delivered', amount: 5, unit: 'minutes', next: 'yes', late: 'no' }, { id: 'yes', kind: 'end', text: 'Ulaştı' }, { id: 'no', kind: 'end', text: 'Ulaşmadı' }] });
    const s = sim([flowOf('f', definition({ kind: 'none' }))]);
    s.start();
    expect(s.run.state.waiting?.for).toBe('delivered');
    expect(failed(s)).toBe('handled');
    expect(s.texts().at(-1)).toBe('Ulaşmadı');
    expect(s.run.status).toBe('done');
  });

  it('asks the questions in the chat when the WhatsApp form did not arrive', () => {
    const s = sim([flowOf('f', { start: 'form', steps: [{ id: 'form', kind: 'form', mode: 'native', formId: '1234567890', text: 'Bilgileriniz', button: 'Aç', screens: [{ id: 'one', title: 'Bir', fields: [{ id: 'mail', type: 'email', label: 'E-posta', required: true }] }], next: 'bye' }, bye] })]);
    s.start();
    expect(s.outs[0].type).toBe('form');
    expect(failed(s)).toBe('handled');
    expect(s.texts().slice(1)).toEqual(['Bilgileriniz', 'E-posta']);
    s.say('a@b.co');
    expect(s.texts().at(-1)).toBe('Bitti');
  });

  it('sends the last picture of a finished flow as a link, and leaves other failures alone', () => {
    const s = sim([flowOf('f', { start: 'pass', steps: [{ id: 'pass', kind: 'message', text: 'Kartınız', header: picture }] })]);
    s.start();
    expect(s.run.status).toBe('done');
    expect(failed(s)).toBe('handled');
    expect(s.texts().at(-1)).toBe('Kartınız\nhttps://cdn.example.test/a.png');
    expect(failed(s)).toBe('ignored');
    expect(s.run).toMatchObject({ status: 'done', error: null });
  });
});

describe('checking a code', () => {
  const flow = () => flowOf('v', { start: 'v', steps: [{ id: 'v', kind: 'verify', template: 'login_code', language: 'tr', length: 6, minutes: 5, tries: 2, next: 'ok', onFail: 'no' }, { id: 'ok', kind: 'end', text: 'ok' }, { id: 'no', kind: 'end', text: 'no' }] });

  it('sends the code with a template, never in the transcript, and waits for the page', () => {
    const s = sim([flow()]);
    s.start();
    const code = s.run.state.check?.code ?? '';
    expect(code).toMatch(/^\d{6}$/);
    expect(s.outs[0]).toMatchObject({ type: 'template', name: 'login_code', category: 'authentication', code });
    expect(s.effects[0]).toMatchObject({ type: 'send', hide: [code] });
    expect(transcriptOf(s.outs[0])).toBe('[login_code]');
    expect(s.outs[1]).toMatchObject({ type: 'link', url: 'https://console.example.com/api/bots/verify/r1.v', label: '<verifyButton>' });
    expect(s.send({ type: 'verify', code: '000000' === code ? '111111' : '000000' })).toBe('wrong');
    expect(s.send({ type: 'verify', code })).toBe('verified');
    expect(s.texts().at(-1)).toBe('ok');
    expect(s.send({ type: 'verify', code })).toBe('ignored');
  });

  it('locks after the allowed tries and expires on time', () => {
    const s = sim([flow()]);
    s.start();
    s.send({ type: 'verify', code: 'x' });
    expect(s.send({ type: 'verify', code: 'x' })).toBe('locked');
    expect(s.texts().at(-1)).toBe('no');
    const t = sim([flow()]);
    t.start();
    t.clock.at += 300_001;
    expect(t.send({ type: 'verify', code: t.run.state.check?.code ?? '' })).toBe('late');
    expect(t.texts().at(-1)).toBe('no');
  });
});

describe('flows that work together', () => {
  const main = () => flowOf('main', { start: 'menu', settings: { menuWords: ['menü'], menuTo: 'menu' }, steps: [{ id: 'menu', kind: 'message', text: 'Ana menü', action: { type: 'buttons', options: [option('lab', 'Lab', 'go')] } }, { id: 'go', kind: 'flow', flow: 'lab', returns: true, next: 'after' }, { id: 'after', kind: 'end', text: 'Döndün: {{pick}}' }] });
  const lab = () => flowOf('lab', { start: 'pick', settings: { menuWords: ['menü'] }, steps: [{ id: 'pick', kind: 'message', text: 'Seç', saveAs: 'pick', action: { type: 'buttons', options: [option('one', 'Bir', ''), option('back', 'Geri', '@back')] } }] });

  it('opens another flow, shares what it learned and comes back', () => {
    const s = sim([main(), lab()]);
    s.start();
    s.tap('menu', 'lab');
    expect(s.run.state.flow).toBe('lab');
    s.tap('pick', 'one', 'Bir', 'lab');
    expect(s.texts()).toEqual(['Ana menü', 'Seç', 'Döndün: Bir']);
    expect(s.run.status).toBe('done');
  });

  it('goes to the menu of the flow that opened it, and back across flows', () => {
    const s = sim([main(), lab()]);
    s.start();
    s.tap('menu', 'lab');
    s.say('menü');
    expect(s.run.state).toMatchObject({ flow: 'main', step: 'menu', stack: [] });
    s.clock.at += REPEAT_TAP_MS + 1;
    s.tap('menu', 'lab');
    s.tap('pick', 'back', 'Geri', 'lab');
    expect(s.run.state).toMatchObject({ flow: 'main', step: 'menu', stack: [] });
  });

  it('keeps the words of the flow that opened it, unless it has its own', () => {
    const parent = main();
    parent.definition.settings = { ...parent.definition.settings, stopWords: ['dur'], stopText: 'Durdu, {{first_name}}.', backWords: ['geri'] };
    const plain = lab();
    plain.definition.settings.menuWords = [];
    const open = (flows: FlowView[]) => {
      const s = sim(flows);
      s.start();
      s.tap('menu', 'lab');
      return s;
    };
    const menu = open([parent, plain]);
    expect(menu.say('Menü')).toBe('handled');
    expect(menu.run.state).toMatchObject({ flow: 'main', step: 'menu', stack: [] });
    const back = open([parent, plain]);
    expect(back.say('GERİ')).toBe('handled');
    expect(back.run.state).toMatchObject({ flow: 'main', step: 'menu' });
    const stop = open([parent, plain]);
    expect(stop.say('dur')).toBe('handled');
    expect(stop.run.status).toBe('stopped');
    expect(stop.texts().at(-1)).toBe('Durdu, Ayşe.');
    const own = lab();
    own.definition.settings = { ...own.definition.settings, menuWords: ['liste'], menuTo: 'pick', stopWords: ['dur'], stopText: 'Bitti.' };
    const both = open([parent, own]);
    both.say('liste');
    expect(both.run.state).toMatchObject({ flow: 'lab', step: 'pick', stack: [{ flow: 'main' }] });
    both.say('menü');
    expect(both.run.state).toMatchObject({ flow: 'main', step: 'menu', stack: [] });
    const last = open([parent, own]);
    last.say('dur');
    expect(last.texts().at(-1)).toBe('Bitti.');
  });

  it('fails plainly when the other flow is gone', () => {
    const s = sim([main()]);
    s.start();
    s.tap('menu', 'lab');
    expect(s.run).toMatchObject({ status: 'failed', error: 'flow' });
  });

  it('finds the flow a start word belongs to', () => {
    const loose = menuFlow();
    loose.definition.settings.match = 'contains';
    expect(startedBy('merhaba!', [menuFlow()])?.id).toBe('main');
    expect(startedBy('merhaba, bir sorum var', [menuFlow()])).toBeNull();
    expect(startedBy('merhaba, bir sorum var', [loose])?.id).toBe('main');
    expect(startedBy('merhaba, bir sorum var', [loose], true)).toBeNull();
  });
});

describe('handing over', () => {
  it('leaves a note, hands the talk to the team and ends', () => {
    const s = sim([flowOf('h', { start: 'n', steps: [{ id: 'n', kind: 'notify', text: '{{first_name}} görüşmek istiyor', next: 'h' }, { id: 'h', kind: 'handoff', text: 'Ekip yazacak', reason: 'Demo talebi: {{phone}}' }] })]);
    s.start();
    expect(s.effects).toEqual([{ type: 'notify', step: 'n', text: 'Ayşe görüşmek istiyor' }, { type: 'send', step: 'h', out: { type: 'text', text: 'Ekip yazacak' } }, { type: 'handoff', step: 'h', reason: 'Demo talebi: +905551112233' }]);
    expect(s.run.status).toBe('handoff');
  });
});
