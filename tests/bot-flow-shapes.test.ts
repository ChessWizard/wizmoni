import { describe, expect, it } from 'vitest';
import { blocking, checkFlow, endlessSteps, isPublicBase, knownFlow, sharedVariables, urlProblem } from '@/core/botflow/check';
import { NODE_W, autoLayout, boxesOf, columnsOf, edgesOf, flowOrder, nearSpot, placeAll } from '@/core/botflow/layout';
import type { OutMessage, OutTemplate } from '@/core/botflow/message';
import { payloadOf, simplerOf, summaryOf, transcriptOf } from '@/core/botflow/message';
import type { FlowDefinition, FlowStep } from '@/core/botflow/model';
import { WA, exitsOf, flowDefinitionSchema, freeId, idFrom, newStep, removeStep, renameStep, savedVariables, secretVariables, setExit, stepById, varFrom } from '@/core/botflow/model';
import { FLOW_JSON_VERSION, formJson, sampleValues, screenId, sheetJson, templateSheets } from '@/core/botflow/templates';

const flow = (input: Record<string, unknown>): FlowDefinition => flowDefinitionSchema.parse(input);
const option = (id: string, label: string, to = '') => ({ id, label, to });
const keys = (definition: FlowDefinition, step: string | null = null, context = {}) =>
  checkFlow(definition, context)
    .filter((issue) => issue.step === step)
    .map((issue) => issue.key.replace('botflow.issue.', ''));

const template = (extra: Partial<OutTemplate> = {}): OutTemplate => ({
  type: 'template',
  name: 'order_update',
  language: 'tr',
  category: 'utility',
  header: null,
  headerValues: [],
  text: 'Sipariş 4821',
  values: [],
  named: false,
  footer: '',
  buttons: [],
  cards: [],
  offer: null,
  code: null,
  ...extra,
});

describe('what WhatsApp gets', () => {
  it('writes reply buttons within the limits', () => {
    const out: OutMessage = { type: 'buttons', header: { kind: 'video', text: '', url: 'https://cdn.example.com/a.mp4', filename: '' }, text: 'Hazır mısın?', footer: 'Not', options: [option('a', 'Çok uzun bir düğme adı bu'), option('b', 'Evet')] };
    expect(payloadOf(out)).toEqual({
      type: 'interactive',
      interactive: {
        type: 'button',
        header: { type: 'video', video: { link: 'https://cdn.example.com/a.mp4' } },
        body: { text: 'Hazır mısın?' },
        footer: { text: 'Not' },
        action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'Çok uzun bir düğme…' } }, { type: 'reply', reply: { id: 'b', title: 'Evet' } }] },
      },
    });
    expect(simplerOf(out)).toMatchObject({ type: 'buttons', header: null });
  });

  it('writes a list with sections', () => {
    expect(payloadOf({ type: 'list', header: 'Menü', text: 'Seç', footer: '', button: 'Aç', sections: [{ title: 'Genel', rows: [{ id: 'x', label: 'Fiyat', text: 'Paketler' }] }, { title: '', rows: [{ id: 'y', label: 'Kargo', text: '' }] }] })).toEqual({
      type: 'interactive',
      interactive: { type: 'list', header: { type: 'text', text: 'Menü' }, body: { text: 'Seç' }, action: { button: 'Aç', sections: [{ title: 'Genel', rows: [{ id: 'x', title: 'Fiyat', description: 'Paketler' }] }, { rows: [{ id: 'y', title: 'Kargo' }] }] } },
    });
  });

  it('writes a media carousel, and turns it into a list when it is refused', () => {
    const cards: OutMessage = {
      type: 'cards',
      text: 'Kaydır',
      cards: ['Bir', 'İki'].map((title, index) => ({ title, video: false, url: `https://cdn.example.com/${index}.png`, text: `${title} metni`, values: [], options: [{ id: `o${index}`, label: 'Keşfet' }], link: null })),
    };
    expect(payloadOf(cards)).toMatchObject({
      interactive: {
        type: 'carousel',
        body: { text: 'Kaydır' },
        action: { cards: [{ card_index: 0, type: 'cta_url', header: { type: 'image', image: { link: 'https://cdn.example.com/0.png' } }, body: { text: 'Bir metni' }, action: { buttons: [{ type: 'quick_reply', quick_reply: { id: 'o0', title: 'Keşfet' } }] } }, { card_index: 1 }] },
      },
    });
    expect(simplerOf(cards)).toEqual({ type: 'list', header: '', text: 'Kaydır', footer: '', button: 'Keşfet', sections: [{ title: '', rows: [{ id: 'o0', label: 'Bir', text: 'Bir metni' }, { id: 'o1', label: 'İki', text: 'İki metni' }] }] });
  });

  it('writes links, forms, location requests and products', () => {
    expect(payloadOf({ type: 'link', header: null, text: 'Bak', footer: '', label: 'Aç', url: 'https://example.com' })).toMatchObject({ interactive: { type: 'cta_url', action: { name: 'cta_url', parameters: { display_text: 'Aç', url: 'https://example.com' } } } });
    expect(simplerOf({ type: 'link', header: null, text: 'Bak', footer: '', label: 'Aç', url: 'https://example.com' })).toEqual({ type: 'text', text: 'Bak\n\nAç: https://example.com' });
    expect(payloadOf({ type: 'form', header: null, text: 'Doldur', footer: '', button: 'Başla', formId: '99', draft: true, screen: '', token: 't' })).toMatchObject({ interactive: { type: 'flow', action: { name: 'flow', parameters: { flow_message_version: '3', flow_id: '99', flow_cta: 'Başla', flow_token: 't', mode: 'draft', flow_action: 'navigate' } } } });
    expect(payloadOf({ type: 'location', text: 'Neredesin?' })).toEqual({ type: 'interactive', interactive: { type: 'location_request_message', body: { text: 'Neredesin?' }, action: { name: 'send_location' } } });
    expect(payloadOf({ type: 'products', view: 'list', header: 'Ürünler', text: 'Bak', footer: '', catalog: '55', sections: [{ title: 'Çanta', items: ['bag-1'] }] })).toMatchObject({ interactive: { type: 'product_list', header: { type: 'text', text: 'Ürünler' }, action: { catalog_id: '55', sections: [{ title: 'Çanta', product_items: [{ product_retailer_id: 'bag-1' }] }] } } });
    expect(payloadOf({ type: 'media', media: 'document', url: 'https://example.com/a.pdf', text: 'Rehber', filename: 'a.pdf' })).toEqual({ type: 'document', document: { link: 'https://example.com/a.pdf', caption: 'Rehber', filename: 'a.pdf' } });
  });

  it('writes template parameters by position and index', () => {
    const out = template({
      header: { kind: 'text', text: 'Hazır', url: '', filename: '' },
      values: [{ name: 'order', value: 'DEMO-1' }, { name: 'state', value: 'Yolda\nşimdi' }, { name: 'gone', value: '' }],
      buttons: [{ type: 'link', label: 'Takip', url: 'https://x.example/DEMO 1', name: 'order', value: 'DEMO 1' }, { type: 'link', label: 'Site', url: 'https://x.example', name: '', value: null }, { type: 'reply', label: 'Menü', id: 'wz:f:s:menu' }],
    });
    expect(payloadOf(out)).toEqual({
      type: 'template',
      template: {
        name: 'order_update',
        language: { code: 'tr' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: 'DEMO-1' }, { type: 'text', text: 'Yolda şimdi' }, { type: 'text', text: '-' }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'DEMO%201' }] },
          { type: 'button', sub_type: 'quick_reply', index: '2', parameters: [{ type: 'payload', payload: 'wz:f:s:menu' }] },
        ],
      },
    });
    expect(payloadOf(template())).toEqual({ type: 'template', template: { name: 'order_update', language: { code: 'tr' } } });
  });

  it('writes named parameters, an offer with its code, a login code and a template carousel', () => {
    expect(payloadOf(template({ named: true, values: [{ name: 'order', value: '7' }] }))).toMatchObject({ template: { components: [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'order', text: '7' }] }] } });
    expect(payloadOf(template({ category: 'marketing', header: { kind: 'image', text: '', url: 'https://x.example/a.png', filename: '' }, offer: { text: 'Son 5 dakika', until: 1700000000000 }, values: [{ name: 'code', value: 'GW-1' }], buttons: [{ type: 'copy', label: '', value: 'GW-DEMO-4821-LONG' }] }))).toMatchObject({
      template: {
        components: [
          { type: 'header', parameters: [{ type: 'image', image: { link: 'https://x.example/a.png' } }] },
          { type: 'limited_time_offer', parameters: [{ type: 'limited_time_offer', limited_time_offer: { expiration_time_ms: 1700000000000 } }] },
          { type: 'body' },
          { type: 'button', sub_type: 'copy_code', index: '0', parameters: [{ type: 'coupon_code', coupon_code: 'GW-DEMO-4821-LO' }] },
        ],
      },
    });
    expect(payloadOf(template({ category: 'authentication', code: '123456', text: '' }))).toMatchObject({ template: { components: [{ type: 'body', parameters: [{ type: 'text', text: '123456' }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] }] } });
    expect(payloadOf(template({ cards: [{ title: 'A', video: false, url: 'https://x.example/1.png', text: 'a', values: ['v'], options: [{ id: 'p1', label: 'Keşfet' }], link: { label: 'Aç', url: 'https://x.example/v', value: 'v' } }] }))).toMatchObject({
      template: { components: [{ type: 'carousel', cards: [{ card_index: 0, components: [{ type: 'header' }, { type: 'body', parameters: [{ type: 'text', text: 'v' }] }, { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'p1' }] }, { type: 'button', sub_type: 'url', index: '1' }] }] }] },
    });
  });

  it('keeps a readable transcript and a small summary', () => {
    const out = template({ header: { kind: 'text', text: 'Hazır', url: '', filename: '' }, buttons: [{ type: 'reply', label: 'Menü', id: 'x' }] });
    expect(transcriptOf(out)).toBe('*Hazır*\nSipariş 4821');
    expect(summaryOf(out)).toEqual({ type: 'template', template: 'order_update', header: { kind: 'text', text: 'Hazır' }, options: ['Menü'] });
  });
});

describe('checking a flow', () => {
  const good = flow({
    start: 'a',
    settings: { words: ['MERHABA'] },
    steps: [
      { id: 'a', kind: 'message', text: 'Merhaba', action: { type: 'buttons', options: [option('x', 'Devam', 'b'), option('y', 'Menü', '@menu')] } },
      { id: 'b', kind: 'end', text: 'Bitti' },
    ],
  });

  it('has nothing to say about a sound flow', () => {
    expect(checkFlow(good)).toEqual([]);
  });

  it('names an empty flow, a missing start and targets that do not exist', () => {
    expect(keys(flow({}))).toEqual(['empty']);
    const broken = flow({ start: 'nope', steps: [{ id: 'a', kind: 'message', text: 'x', next: 'gone' }] });
    expect(keys(broken)).toEqual(['start']);
    expect(keys(broken, 'a')).toEqual(['target', 'unreachable']);
  });

  it('knows the limits of WhatsApp', () => {
    const bad = flow({
      start: 'a',
      steps: [
        { id: 'a', kind: 'message', text: 'x'.repeat(WA.body + 1), footer: 'f'.repeat(61), action: { type: 'buttons', options: ['Bu düğme adı çok ama çok uzun', 'İki', 'iki', 'Dört'].map((label, index) => option(`o${index}`, label, 'b')) } },
        { id: 'b', kind: 'message', text: 'x', action: { type: 'cards', cards: [{ id: 'c1', url: 'not a url', text: 't', options: [option('k', 'Keşfet')] }] } },
      ],
    });
    expect(keys(bad, 'a')).toEqual(['footerLong', 'textLong', 'buttonCount', 'labelLong', 'labelTwice']);
    expect(keys(bad, 'b')).toEqual(['cardCount', 'cardMedia', 'optionEnds']);
    expect(blocking(checkFlow(bad)).length).toBeGreaterThan(5);
  });

  it('knows the rules of templates', () => {
    const step = (extra: Record<string, unknown>) => flow({ start: 't', steps: [{ id: 't', kind: 'template', template: 'demo_tr', text: 'Kodun {{ref}} hazır.', ...extra }] });
    expect(keys(step({}), 't')).toEqual([]);
    expect(keys(step({ template: 'Demo TR' }), 't')).toEqual(['templateName']);
    expect(keys(step({ text: '{{ref}} hazır' }), 't')).toEqual(['templateEdge']);
    expect(keys(step({ buttons: [{ id: 'a', type: 'reply', label: 'A', to: '@menu' }, { id: 'b', type: 'link', label: 'B', url: 'https://x.example/{{ref}}/yol' }, { id: 'c', type: 'reply', label: 'C', to: '@menu' }] }), 't')).toEqual(['templateOrder', 'templateUrl']);
    expect(keys(step({ category: 'marketing', offer: 'Son dakika', offerMinutes: 5, footer: 'Not', header: { kind: 'text', text: 'Başlık' }, buttons: [{ id: 'a', type: 'copy', value: '{{ref}}' }] }), 't')).toEqual(['offerHeader', 'offerFooter', 'offerButtons']);
    expect(keys(step({ buttons: [{ id: 'a', type: 'contact' }, { id: 'b', type: 'copy', value: 'X' }] }), 't')).toEqual(['templateContact']);
    expect(keys(step({ named: true, text: 'Merhaba {{step2}} ve {{ref}}.' }), 't')).toContain('templateNamed');
    expect(keys(step({ category: 'authentication', text: '' }), 't')).toEqual(['templateCode']);
  });

  it('finds steps that would go round for ever, and only those', () => {
    const round = flow({ start: 'a', steps: [{ id: 'a', kind: 'set', values: [{ name: 'n', value: '1' }], next: 'b' }, { id: 'b', kind: 'message', text: 'x', next: 'a' }, { id: 'c', kind: 'ask', text: '?', saveAs: 'q', next: 'c' }] });
    expect(endlessSteps(round).sort()).toEqual(['a', 'b']);
    expect(endlessSteps(good)).toEqual([]);
  });

  it('points at example addresses and at titles WhatsApp refuses in a template', () => {
    const template = (text: string) => flow({ start: 't', steps: [{ id: 't', kind: 'template', template: 'order_tr', header: { kind: 'text', text }, text: 'Your order is ready.' }] });
    expect(keys(template('Order {{ref}}'), 't')).toEqual([]);
    for (const text of ['Your order 📦', '*Order*', 'Your\norder']) expect(checkFlow(template(text))).toEqual([{ level: 'warn', step: 't', key: 'botflow.issue.templateHeaderPlain', params: {} }]);
    const link = (url: string) => checkFlow(flow({ start: 'a', steps: [{ id: 'a', kind: 'message', text: 'x', action: { type: 'link', label: 'Open', url } }] })).map((issue) => issue.key);
    for (const url of ['https://example.com', 'https://www.example.com/orders/{{ref}}', 'http://api.example.org:8080/x']) expect(link(url)).toEqual(['botflow.issue.url.example']);
    for (const url of ['https://example.com.tr/a', 'https://myexample.com', 'https://shop.test/example.com']) expect(link(url)).toEqual([]);
  });

  it('points at example pictures on cards once, however many there are', () => {
    const cards = (host: string) => flow({ start: 'a', steps: [{ id: 'a', kind: 'message', text: 'Pick', action: { type: 'cards', cards: ['One', 'Two'].map((title, index) => ({ id: `c${index}`, title, url: `https://${host}/${index}.jpg`, options: [{ id: `o${index}`, label: 'Choose', to: '@end' }] })) } }] });
    expect(checkFlow(cards('images.example.org'))).toEqual([{ level: 'warn', step: 'a', key: 'botflow.issue.url.example', params: { what: 'cards' } }]);
    expect(checkFlow(cards('images.shop.test'))).toEqual([]);
  });

  it('knows which panel addresses phones can open', () => {
    for (const base of ['https://ops.example.com', 'https://ops.example.com/wizmoni']) expect(isPublicBase(base)).toBe(true);
    for (const base of ['', 'http://localhost:3200', 'https://localhost', 'http://ops.example.com', 'https://panel.localhost', 'ops.example.com']) expect(isPublicBase(base)).toBe(false);
  });

  it('says which variables nobody fills, and what a Gateway number may refuse', () => {
    const definition = flow({ start: 'a', steps: [{ id: 'a', kind: 'message', text: '{{order}} {{first_name}} {{secret.KEY}}', action: { type: 'link', label: 'Aç', url: 'https://x.example' } }] });
    expect(checkFlow(definition).filter((issue) => issue.key === 'botflow.issue.variable')).toEqual([{ level: 'warn', step: 'a', key: 'botflow.issue.variable', params: { name: 'order' } }]);
    expect(checkFlow(definition, { gateway: true }).find((issue) => issue.key === 'botflow.issue.gateway')).toMatchObject({ level: 'info', params: { what: 'link' } });
  });

  it('checks requests, their secrets and their body', () => {
    const definition = flow({ start: 'r', steps: [{ id: 'r', kind: 'request', method: 'POST', url: 'https://{{ref}}.example.com', headers: [{ name: 'X', value: '{{secret.KEY}}' }], body: '{"a": {{ref}}, }' }] });
    expect(keys(definition, 'r', { secrets: [] })).toEqual(['url.host', 'requestBody', 'requestSecret']);
    expect(urlProblem('https://api.example.com/{{ref}}?a={{ref|x y}}')).toBeNull();
    expect(urlProblem('javascript:alert(1)')).toBe('invalid');
    expect(urlProblem('')).toBe('missing');
  });

  it('checks linked flows', () => {
    const definition = flow({ start: 'f', steps: [{ id: 'f', kind: 'flow', flow: 'other' }] });
    expect(keys(definition, 'f', { flows: new Map() })).toEqual(['flowMissing']);
    expect(keys(definition, 'f', { flows: new Map([['other', { name: 'Diğer', enabled: false }]]) })).toEqual(['flowOff']);
  });
});

describe('values across linked flows', () => {
  const view = (name: string, steps: object[]) => ({ name, definition: flowDefinitionSchema.parse({ start: 'a', steps }) });
  const main = view('Main', [
    { id: 'a', kind: 'set', values: [{ name: 'order_no', type: 'code', value: 'A-####' }], next: 'b' },
    { id: 'b', kind: 'flow', flow: 'detail', returns: true, next: '' },
  ]);
  const detail = view('Detail', [
    { id: 'a', kind: 'ask', text: 'About {{order_no}}: what happened?', saveAs: 'problem', next: 'b' },
    { id: 'b', kind: 'end', text: 'Noted: {{problem}} {{shoe_size}}' },
  ]);
  const apart = view('Apart', [{ id: 'a', kind: 'ask', text: 'Your shoe size?', saveAs: 'shoe_size', next: '' }]);

  it('knows what the flows that lead here saved, and nothing of the others', () => {
    const context = { self: 'detail', flows: new Map([['main', knownFlow(main, true)], ['apart', knownFlow(apart, true)]]) };
    expect([...sharedVariables(detail.definition, context)]).toEqual([['order_no', 'Main']]);
    expect(checkFlow(detail.definition, context).filter((issue) => issue.key === 'botflow.issue.variable').map((issue) => issue.params.name)).toEqual(['shoe_size']);
    expect(checkFlow(detail.definition).filter((issue) => issue.key === 'botflow.issue.variable').map((issue) => issue.params.name)).toEqual(['order_no', 'shoe_size']);
  });

  it('follows links in both directions and over several flows', () => {
    const third = view('Third', [{ id: 'a', kind: 'flow', flow: 'main' }]);
    const context = { self: 'third', flows: new Map([['main', knownFlow(main, true)], ['detail', knownFlow(detail, true)], ['apart', knownFlow(apart, true)]]) };
    expect([...sharedVariables(third.definition, context)]).toEqual([['order_no', 'Main'], ['problem', 'Detail']]);
  });
});

describe('changing a flow', () => {
  const definition = flow({
    start: 'a',
    settings: { menuTo: 'a' },
    steps: [
      { id: 'a', kind: 'message', text: 'x', action: { type: 'buttons', options: [option('x', 'X', 'b')] } },
      { id: 'b', kind: 'message', text: 'y', next: 'c' },
      { id: 'c', kind: 'branch', rules: [{ id: 'r', when: [{ name: 'q', op: 'filled' }], to: 'a' }], next: 'b' },
    ],
  });

  it('renames, removes and points steps elsewhere', () => {
    expect(renameStep(definition, 'a', 'first')).toMatchObject({ start: 'first', settings: { menuTo: 'first' }, steps: [{ id: 'first' }, {}, { rules: [{ to: 'first' }] }] });
    const less = removeStep(definition, 'b');
    expect(less.steps.map((step) => step.id)).toEqual(['a', 'c']);
    expect(exitsOf(less.steps[0])[0].to).toBe('c');
    expect(exitsOf(setExit(definition.steps[0], 'option:x', '@menu'))[0].to).toBe('@menu');
    expect(exitsOf(setExit(definition.steps[2], 'rule:r', 'b')).map((exit) => exit.to)).toEqual(['b', 'b']);
    expect(exitsOf(setExit(definition.steps[1], 'next', ''))[0].to).toBe('');
  });

  it('makes ids and variable names from labels', () => {
    expect(idFrom('Şipariş Güncellemesi!', 'x')).toBe('siparis-guncellemesi');
    expect(varFrom('2. Öncelik', 'x')).toBe('oncelik');
    expect(freeId(['step', 'step-2'], 'step')).toBe('step-3');
  });

  it('knows the variables of a flow', () => {
    const known = flow({ start: 'a', steps: [{ id: 'a', kind: 'ask', type: 'contact', text: '?', saveAs: 'who', next: 'b' }, { id: 'b', kind: 'set', values: [{ name: 'code', type: 'code', value: '####', secret: true }] }] });
    expect(savedVariables(known)).toEqual(['code', 'who', 'who_name']);
    expect([...secretVariables(known)]).toEqual(['code']);
  });

  it('lays the steps out in columns without overlaps', () => {
    expect(flowOrder(definition)).toEqual(['a', 'b', 'c']);
    expect([...columnsOf(definition).entries()]).toEqual([['a', 0], ['b', 1], ['c', 2]]);
    const many = flow({ start: 'm', steps: [{ id: 'm', kind: 'message', text: 'x', action: { type: 'list', button: 'b', sections: [{ options: Array.from({ length: 8 }, (_, index) => option(`o${index}`, `O${index}`, `s${index}`)) }] } }, ...Array.from({ length: 8 }, (_, index) => ({ id: `s${index}`, kind: 'message', text: 'y', next: '@menu' }))] });
    const boxes = [...boxesOf(placeAll(many)).values()];
    for (const one of boxes) for (const other of boxes) if (one.id !== other.id) expect(one.x < other.x + other.w && one.x + one.w > other.x && one.y < other.y + other.h && one.y + one.h > other.y).toBe(false);
    expect(edgesOf(many, boxesOf(many))).toHaveLength(8);
    const spot = nearSpot(placeAll(many), 'm');
    expect(spot.x).toBeGreaterThan(NODE_W);
    expect(autoLayout(flow({}))).toEqual(new Map());
  });

  it('keeps a long tour close to the menu that opens it', () => {
    const stops = Array.from({ length: 9 }, (_, index) => ({ id: `s${index}`, kind: 'message', text: 'x', action: { type: 'buttons', options: [option('go', 'Go on', index < 8 ? `s${index + 1}` : 'm')] } }));
    const tour = flow({ start: 'm', steps: [{ id: 'm', kind: 'message', text: 'x', action: { type: 'list', button: 'b', sections: [{ options: stops.map((stop, index) => option(`o${index}`, `O${index}`, stop.id)) }] } }, ...stops] });
    const columns = columnsOf(tour);
    expect(columns.get('m')).toBe(0);
    expect(Math.max(...columns.values())).toBe(3);
    const line = flow({ start: 's0', steps: stops.map((stop, index) => (index === 8 ? { ...stop, action: { type: 'none' } } : stop)) });
    expect([...columnsOf(line).values()]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('starts every kind of step from sensible defaults', () => {
    expect((newStep('verify', 'v') as FlowStep).kind).toBe('verify');
    expect(newStep('message', 'm', { text: 'Selam' })).toMatchObject({ text: 'Selam', action: { type: 'none' }, next: '' });
    expect(stepById(definition, 'zz')).toBeNull();
  });
});

describe('what has to exist at Meta', () => {
  const definition = flow({
    start: 'code',
    steps: [
      { id: 'code', kind: 'set', values: [{ name: 'order_no', type: 'code', value: 'DEMO-####' }, { name: 'state', value: 'Hazırlanıyor' }], next: 'order' },
      { id: 'order', kind: 'template', template: 'order_update_tr', header: { kind: 'text', text: 'Siparişin hazır' }, text: 'Sipariş {{order_no}} şu an: {{state}}.', buttons: [{ id: 'go', type: 'link', label: 'Takip et', url: 'https://x.example/t/{{order_no}}', track: true }, { id: 'site', type: 'link', label: 'Site', url: 'https://x.example/{{order_no}}' }], next: 'cards' },
      { id: 'cards', kind: 'template', category: 'marketing', template: 'cards_tr', text: 'Kaydır', cards: ['a', 'b'].map((id) => ({ id, title: id, url: `https://x.example/${id}.png`, text: `Kart ${id}`, options: [option(`k-${id}`, 'Keşfet', 'login')] })) },
      { id: 'login', kind: 'verify', template: 'login_tr', minutes: 5 },
    ],
  });

  it('describes each template the way Meta takes it', () => {
    const sheets = templateSheets(definition, 'https://console.example.com/api/bots/go/');
    expect(sheets.map((sheet) => [sheet.name, sheet.category])).toEqual([['order_update_tr', 'UTILITY'], ['cards_tr', 'MARKETING'], ['login_tr', 'AUTHENTICATION']]);
    expect(sheets[0].components).toEqual([
      { type: 'HEADER', format: 'TEXT', text: 'Siparişin hazır' },
      { type: 'BODY', text: 'Sipariş {{1}} şu an: {{2}}.', example: { body_text: [[sampleValues(definition).order_no, 'Hazırlanıyor']] } },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'URL', text: 'Takip et', url: 'https://console.example.com/api/bots/go/{{1}}', example: ['https://console.example.com/api/bots/go/x'] },
          { type: 'URL', text: 'Site', url: 'https://x.example/{{1}}', example: [`https://x.example/${sampleValues(definition).order_no}`] },
        ],
      },
    ]);
    expect(sheets[1].components[1]).toMatchObject({ type: 'CAROUSEL', cards: [{ components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Kart a' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Keşfet' }] }] }, {}] });
    expect(sheets[2].components).toEqual([{ type: 'BODY', add_security_recommendation: true }, { type: 'FOOTER', code_expiration_minutes: 5 }, { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] }]);
    expect(JSON.parse(sheetJson(sheets[0]))).toMatchObject({ name: 'order_update_tr', language: 'tr', category: 'UTILITY' });
  });

  it('keeps the names of a named template', () => {
    const named = flow({ start: 't', steps: [{ id: 't', kind: 'template', named: true, template: 'n', text: 'Merhaba {{first_name}}, hazır.' }] });
    const [sheet] = templateSheets(named, '');
    expect(sheet.components).toEqual([{ type: 'BODY', text: 'Merhaba {{first_name}}, hazır.', example: { body_text_named_params: [{ param_name: 'first_name', example: 'Deniz' }] } }]);
    expect(JSON.parse(sheetJson(sheet)).parameter_format).toBe('NAMED');
  });

  it('writes the WhatsApp form that a form step describes', () => {
    const step = newStep('form', 'f', {
      mode: 'native',
      screens: [
        { title: 'Proje', text: 'Kısa bir soru', button: '', fields: [{ id: 'kind', label: 'Ne geliştiriyorsun?', type: 'choice', required: true, options: [{ id: 'saas', label: 'SaaS' }, { id: 'shop', label: 'E-ticaret' }] }] },
        { title: 'Not', text: '', button: 'Bitir', fields: [{ id: 'note', label: 'Bize anlatmak istediğin bir şey var mı?', type: 'paragraph', required: false, options: [] }, { id: 'mail', label: 'E-posta', type: 'email', required: true, options: [] }] },
      ],
    });
    const json = formJson(step, { choice: 'Seçimin', answer: 'Cevabın', next: 'Devam', done: 'Gönder' });
    expect(json.version).toBe(FLOW_JSON_VERSION);
    expect(json.screens[0]).toEqual({
      id: 'SCREEN_A',
      title: 'Proje',
      data: {},
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextBody', text: 'Kısa bir soru' },
          { type: 'RadioButtonsGroup', name: 'kind', label: 'Ne geliştiriyorsun?', required: true, 'data-source': [{ id: 'saas', title: 'SaaS' }, { id: 'shop', title: 'E-ticaret' }] },
          { type: 'Footer', label: 'Devam', 'on-click-action': { name: 'navigate', next: { type: 'screen', name: 'SCREEN_B' }, payload: {} } },
        ],
      },
    });
    expect(json.screens[1]).toMatchObject({
      id: 'SCREEN_B',
      terminal: true,
      layout: { children: [{ type: 'TextSubheading', text: 'Bize anlatmak istediğin bir şey var mı?' }, { type: 'TextArea', label: 'Cevabın', required: false }, { type: 'TextInput', 'input-type': 'email' }, { type: 'Footer', label: 'Bitir', 'on-click-action': { name: 'complete', payload: { kind: '${screen.SCREEN_A.form.kind}', note: '${form.note}', mail: '${form.mail}' } } }] },
    });
    expect([screenId(0), screenId(25), screenId(26)]).toEqual(['SCREEN_A', 'SCREEN_Z', 'SCREEN_AA']);
  });
});
