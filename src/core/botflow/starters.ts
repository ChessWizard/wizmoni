import type { FlowForm } from './model';
import { flowFormSchema } from './model';

export const STARTERS = ['menu', 'lead', 'order', 'booking', 'survey', 'verify'] as const;
export type Starter = (typeof STARTERS)[number];

export type Say = (key: string) => string;

const option = (id: string, label: string, to: string, extra: { text?: string; value?: string } = {}) => ({ id, label, to, ...extra });

function definitions(say: Say): Record<Starter, { start: string; settings?: Record<string, unknown>; steps: Record<string, unknown>[] }> {
  const s = (key: string) => say(`botflow.starter.${key}`);
  const end = (id: string, text: string) => ({ id, kind: 'end', name: s('step.end'), text });
  return {
    menu: {
      start: 'welcome',
      settings: { menuTo: 'topics' },
      steps: [
        { id: 'welcome', kind: 'message', name: s('step.welcome'), text: s('menu.welcome'), action: { type: 'buttons', options: [option('topics', s('menu.topics'), 'topics'), option('person', s('menu.person'), 'person')] } },
        {
          id: 'topics',
          kind: 'message',
          name: s('step.menu'),
          text: s('menu.pick'),
          action: { type: 'list', button: s('menu.button'), sections: [{ title: '', options: [option('hours', s('menu.hours'), 'hours', { text: s('menu.hoursHint') }), option('prices', s('menu.prices'), 'prices', { text: s('menu.pricesHint') }), option('ask', s('menu.ask'), 'ask', { text: s('menu.askHint') }), option('person', s('menu.person'), 'person')] }] },
        },
        { id: 'hours', kind: 'message', name: s('menu.hours'), text: s('menu.hoursText'), action: { type: 'buttons', options: [option('menu', s('back'), '@menu'), option('done', s('done'), 'bye')] } },
        { id: 'prices', kind: 'message', name: s('menu.prices'), text: s('menu.pricesText'), action: { type: 'buttons', options: [option('menu', s('back'), '@menu'), option('person', s('menu.person'), 'person')] } },
        { id: 'ask', kind: 'ask', name: s('menu.ask'), text: s('menu.askText'), saveAs: 'question', next: 'answer' },
        { id: 'answer', kind: 'claude', name: s('step.claude'), use: 'answer', instruction: s('menu.claude'), next: 'more', onFail: 'person' },
        { id: 'more', kind: 'message', name: s('step.more'), text: s('menu.more'), action: { type: 'buttons', options: [option('again', s('menu.again'), 'ask'), option('menu', s('back'), '@menu'), option('done', s('done'), 'bye')] } },
        { id: 'person', kind: 'handoff', name: s('menu.person'), text: s('menu.personText'), reason: s('menu.personReason') },
        end('bye', s('bye')),
      ],
    },
    lead: {
      start: 'intro',
      steps: [
        { id: 'intro', kind: 'message', name: s('step.welcome'), text: s('lead.intro'), action: { type: 'buttons', options: [option('go', s('lead.go'), 'name'), option('later', s('lead.later'), 'bye')] } },
        { id: 'name', kind: 'ask', name: s('lead.nameStep'), text: s('lead.nameText'), saveAs: 'full_name', next: 'email' },
        { id: 'email', kind: 'ask', name: s('lead.emailStep'), text: s('lead.email'), type: 'email', saveAs: 'email', next: 'need' },
        {
          id: 'need',
          kind: 'message',
          name: s('lead.needStep'),
          text: s('lead.need'),
          saveAs: 'need',
          action: { type: 'list', button: s('menu.button'), sections: [{ title: '', options: [option('demo', s('lead.needDemo'), 'tell'), option('price', s('lead.needPrice'), 'tell'), option('support', s('lead.needSupport'), 'tell'), option('other', s('lead.needOther'), 'tell')] }] },
        },
        { id: 'tell', kind: 'notify', name: s('step.notify'), text: s('lead.notify'), next: 'thanks' },
        end('thanks', s('lead.thanks')),
        end('bye', s('bye')),
      ],
    },
    order: {
      start: 'ask',
      steps: [
        { id: 'ask', kind: 'ask', name: s('order.askStep'), text: s('order.ask'), saveAs: 'order_no', min: 3, max: 40, next: 'load' },
        {
          id: 'load',
          kind: 'request',
          name: s('order.loadStep'),
          method: 'GET',
          url: 'https://api.example.com/orders/{{order_no}}',
          headers: [{ name: 'Accept', value: 'application/json' }],
          save: [{ path: 'status', name: 'order_status' }],
          sample: '{"status":"shipped"}',
          next: 'check',
          onFail: 'missing',
        },
        {
          id: 'check',
          kind: 'branch',
          name: s('order.checkStep'),
          rules: [
            { id: 'shipped', label: s('order.shippedRule'), when: [{ name: 'order_status', op: 'is', value: 'shipped' }], to: 'shipped' },
            { id: 'delivered', label: s('order.deliveredRule'), when: [{ name: 'order_status', op: 'is', value: 'delivered' }], to: 'delivered' },
          ],
          next: 'preparing',
        },
        { id: 'shipped', kind: 'message', name: s('order.shippedRule'), text: s('order.shipped'), action: { type: 'link', label: s('order.track'), url: 'https://www.example.com/orders/{{order_no}}' }, next: '' },
        end('delivered', s('order.delivered')),
        end('preparing', s('order.preparing')),
        { id: 'missing', kind: 'message', name: s('order.missingStep'), text: s('order.missing'), action: { type: 'buttons', options: [option('again', s('order.again'), 'ask'), option('person', s('menu.person'), 'person')] } },
        { id: 'person', kind: 'handoff', name: s('menu.person'), text: s('menu.personText'), reason: s('order.personReason') },
      ],
    },
    booking: {
      start: 'details',
      steps: [
        {
          id: 'details',
          kind: 'form',
          name: s('booking.formStep'),
          text: s('booking.intro'),
          button: s('booking.button'),
          screens: [
            {
              title: s('booking.screen'),
              text: '',
              button: s('booking.send'),
              fields: [
                { id: 'service', label: s('booking.service'), type: 'choice', options: [{ id: 'meeting', label: s('booking.serviceMeeting') }, { id: 'visit', label: s('booking.serviceVisit') }, { id: 'call', label: s('booking.serviceCall') }] },
                { id: 'day', label: s('booking.day'), type: 'date' },
                { id: 'note', label: s('booking.note'), type: 'paragraph', required: false },
              ],
            },
          ],
          next: 'confirm',
        },
        { id: 'confirm', kind: 'message', name: s('step.confirm'), text: s('booking.confirm'), action: { type: 'buttons', options: [option('yes', s('booking.yes'), 'tell'), option('change', s('booking.change'), 'details'), option('no', s('booking.no'), 'cancelled')] } },
        { id: 'tell', kind: 'notify', name: s('step.notify'), text: s('booking.notify'), next: 'thanks' },
        end('thanks', s('booking.thanks')),
        end('cancelled', s('booking.cancelled')),
      ],
    },
    survey: {
      start: 'score',
      steps: [
        {
          id: 'score',
          kind: 'message',
          name: s('survey.scoreStep'),
          text: s('survey.score'),
          saveAs: 'score',
          action: { type: 'list', button: s('survey.button'), sections: [{ title: '', options: ['5', '4', '3', '2', '1'].map((value) => option(`s${value}`, s(`survey.s${value}`), 'check', { value })) }] },
        },
        { id: 'check', kind: 'branch', name: s('survey.checkStep'), rules: [{ id: 'happy', label: s('survey.happyRule'), when: [{ name: 'score', op: 'gt', value: '3' }], to: 'happy' }], next: 'sad' },
        { id: 'happy', kind: 'ask', name: s('survey.happyStep'), text: s('survey.happy'), saveAs: 'comment', next: 'thanks' },
        { id: 'sad', kind: 'ask', name: s('survey.sadStep'), text: s('survey.sad'), saveAs: 'comment', next: 'tell' },
        { id: 'tell', kind: 'notify', name: s('step.notify'), text: s('survey.notify'), next: 'thanks' },
        end('thanks', s('survey.thanks')),
      ],
    },
    verify: {
      start: 'intro',
      steps: [
        { id: 'intro', kind: 'message', name: s('step.welcome'), text: s('verify.intro'), action: { type: 'buttons', options: [option('send', s('verify.send'), 'code'), option('no', s('lead.later'), 'bye')] } },
        { id: 'code', kind: 'verify', name: s('verify.codeStep'), text: '', minutes: 5, tries: 5, next: 'done', onFail: 'failed' },
        end('done', s('verify.done')),
        { id: 'failed', kind: 'message', name: s('verify.failedStep'), text: s('verify.failed'), action: { type: 'buttons', options: [option('again', s('verify.again'), 'code'), option('no', s('lead.later'), 'bye')] } },
        end('bye', s('bye')),
      ],
    },
  };
}

export function starterFlow(starter: Starter, say: Say): FlowForm {
  const { start, settings, steps } = definitions(say)[starter];
  const words = (key: string) =>
    say(`botflow.starter.${key}`)
      .split(',')
      .map((word) => word.trim())
      .filter(Boolean);
  return flowFormSchema.parse({
    name: say(`botflow.starter.${starter}.name`),
    description: say(`botflow.starter.${starter}.about`),
    definition: {
      start,
      settings: { words: words(`${starter}.words`), when: say(`botflow.starter.${starter}.when`), label: say(`botflow.starter.${starter}.label`), menuWords: words('words.menu'), backWords: words('words.back'), stopWords: words('words.stop'), ...settings },
      steps,
    },
  });
}

export function blankFlow(say: Say): FlowForm {
  return flowFormSchema.parse({
    name: say('botflow.starter.blank.name'),
    description: '',
    definition: {
      start: 'welcome',
      settings: { menuWords: [], backWords: [], stopWords: say('botflow.starter.words.stop').split(',').map((word) => word.trim()).filter(Boolean) },
      steps: [{ id: 'welcome', kind: 'message', name: say('botflow.starter.step.welcome'), text: say('botflow.starter.blank.text') }],
    },
  });
}
