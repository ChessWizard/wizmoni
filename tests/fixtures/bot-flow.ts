import type { FlowForm, FlowView } from '@/core/botflow/model';
import { flowFormSchema } from '@/core/botflow/model';
import type { SimSetup } from '@/core/botflow/sim';
import { formatFor } from '@/core/botflow/text';
import { flowWords } from '@/features/bots/flow-words';

export const FLOW_NOW = Date.UTC(2026, 11, 23, 9, 30);

export function everyStep(): FlowForm {
  return flowFormSchema.parse({
    name: 'Every step',
    description: 'One of each kind',
    definition: {
      start: 'hello',
      settings: { words: ['DEMO', 'start demo'], match: 'contains', when: 'Someone wants to see the demo', offer: true, label: 'See the demo', hint: 'Two minutes', menuWords: ['menu'], menuTo: 'pick', backWords: ['back'], stopWords: ['stop'], stopText: 'Stopped.', off: 'repeat', offText: 'Please pick one.', idleMinutes: 90 },
      steps: [
        { id: 'hello', kind: 'message', name: 'Hello', mark: 'Welcome', x: 0, y: 0, header: { kind: 'image', url: 'https://example.com/hello.png' }, text: 'Hi {{first_name}}', footer: 'Example', next: 'pick', onFail: 'end' },
        {
          id: 'pick',
          kind: 'message',
          name: 'Pick',
          x: 328,
          y: 0,
          header: { kind: 'text', text: 'Topics' },
          text: 'What would you like to see?',
          saveAs: 'topic',
          action: { type: 'buttons', options: [{ id: 'a', label: 'List', value: 'list', to: 'rows' }, { id: 'b', label: 'Cards', to: 'cards' }, { id: 'c', label: 'Stop', to: '@stop' }] },
          timeout: { minutes: 30, to: 'end' },
        },
        {
          id: 'rows',
          kind: 'message',
          name: 'Rows',
          x: 656,
          y: 0,
          text: 'Choose a row',
          action: {
            type: 'list',
            button: 'Open',
            sections: [
              { title: 'Data', options: [{ id: 'r1', label: 'Question', text: 'Ask me', to: 'age' }, { id: 'r2', label: 'Request', to: 'load' }] },
              { title: 'More', options: [{ id: 'r3', label: 'Template', value: 'tpl', to: 'offer' }, { id: 'r4', label: 'Products', to: 'goods' }] },
            ],
          },
        },
        { id: 'site', kind: 'message', name: 'Site', x: 656, y: 300, text: 'Our site', action: { type: 'link', label: 'Open', url: 'https://example.com/{{topic}}', track: true }, next: 'opened' },
        { id: 'opened', kind: 'wait', name: 'Opened', x: 984, y: 300, until: 'open', amount: 10, unit: 'minutes', next: 'end', late: 'pick' },
        {
          id: 'cards',
          kind: 'message',
          name: 'Cards',
          x: 656,
          y: 500,
          text: 'Swipe',
          saveAs: 'card',
          action: {
            type: 'cards',
            cards: [
              { id: 'one', title: 'One', url: 'https://example.com/1.png', text: 'First', options: [{ id: 'one-o', label: 'Look', value: 'one', to: 'site' }] },
              { id: 'two', title: 'Two', url: 'https://example.com/2.png', text: 'Second', options: [{ id: 'two-o', label: 'Look', value: 'two', to: 'site' }] },
            ],
          },
        },
        { id: 'goods', kind: 'message', name: 'Goods', x: 984, y: 100, header: { kind: 'text', text: 'Our bags' }, text: 'Products', action: { type: 'products', view: 'list', catalog: '123456789012345', items: [{ section: 'Bags', id: 'sku-1', name: 'Bag' }] }, next: 'end' },
        { id: 'age', kind: 'ask', name: 'Age', x: 984, y: 0, text: 'How old are you?', type: 'number', saveAs: 'age', min: 18, max: 99, retry: 'A number, please', tries: 2, next: 'form', onFail: 'person', timeout: { minutes: 15, to: '@menu' } },
        {
          id: 'form',
          kind: 'form',
          name: 'Form',
          x: 1312,
          y: 0,
          text: 'A few questions',
          button: 'Fill in',
          screens: [{ title: 'You', text: '', button: 'Send', fields: [{ id: 'size', label: 'Company size', type: 'choice', options: [{ id: 's', label: 'Small' }, { id: 'l', label: 'Large' }] }, { id: 'terms', label: 'I agree', type: 'consent' }] }],
          next: 'split',
          onFail: 'end',
        },
        { id: 'split', kind: 'branch', name: 'Split', x: 1640, y: 0, rules: [{ id: 'small', label: 'Small', all: false, when: [{ name: 'size', op: 'is', value: 'Small' }, { name: 'age', op: 'lt', value: '30' }], to: 'score' }], next: 'think' },
        { id: 'score', kind: 'set', name: 'Score', x: 1968, y: 0, values: [{ name: 'code', type: 'code', value: 'EX-####', secret: true }, { name: 'count', type: 'add', value: '1' }], next: 'tell' },
        { id: 'load', kind: 'request', name: 'Load', x: 984, y: 700, method: 'POST', url: 'https://api.example.com/orders', headers: [{ name: 'Authorization', value: 'Bearer {{secret.token}}' }], body: '{"topic":"{{topic}}"}', save: [{ path: 'data.status', name: 'status' }], sample: '{"data":{"status":"ready"}}', next: 'think', onFail: 'person' },
        { id: 'think', kind: 'claude', name: 'Think', x: 1968, y: 300, use: 'pick', instruction: 'Choose the best way', options: [{ id: 'yes', label: 'Yes', text: 'They agree', to: 'code' }, { id: 'no', label: 'No', to: 'end' }], sample: 'Yes', onFail: 'end' },
        {
          id: 'offer',
          kind: 'template',
          name: 'Offer',
          x: 984,
          y: 900,
          template: 'example_offer',
          language: 'en',
          category: 'marketing',
          header: { kind: 'image', url: 'https://example.com/offer.png' },
          text: 'Hello {{first_name}}, your code is ready.',
          buttons: [{ id: 'copy', type: 'copy', label: 'Copy', value: '{{code}}' }, { id: 'go', type: 'link', label: 'Open', url: 'https://example.com/pass/{{code}}' }],
          offer: 'Ends soon',
          offerMinutes: 5,
          code: '{{code}}',
          next: 'end',
          onFail: 'pick',
          timeout: { minutes: 5, to: 'end' },
        },
        { id: 'code', kind: 'verify', name: 'Code', x: 2296, y: 300, template: 'example_code', language: 'en', text: 'Enter the code on the page.', button: 'Open page', length: 6, minutes: 5, tries: 3, pageTitle: 'Check', pageText: 'Type the code', next: 'end', onFail: 'person' },
        { id: 'tell', kind: 'notify', name: 'Tell', x: 2296, y: 0, text: '{{name}} finished', next: 'other' },
        { id: 'other', kind: 'flow', name: 'Other', x: 2624, y: 0, flow: 'flow-2', returns: true, next: 'end' },
        { id: 'person', kind: 'handoff', name: 'Person', x: 1312, y: 700, text: 'A colleague will write to you.', reason: 'Needs a person' },
        { id: 'end', kind: 'end', name: 'End', x: 2952, y: 0, text: 'Thanks!' },
      ],
    },
  });
}

export function setupFor(flows: readonly FlowView[], locale: 'en' | 'tr' = 'en'): SimSetup {
  let seed = 11;
  return {
    flows: new Map(flows.map((flow) => [flow.id, flow])),
    bot: 'Demo',
    contact: { name: 'Deniz Kaya', phone: '+905550000000' },
    words: flowWords(locale),
    format: formatFor(locale, 'Europe/Istanbul'),
    now: () => FLOW_NOW,
    random: () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    },
  };
}
