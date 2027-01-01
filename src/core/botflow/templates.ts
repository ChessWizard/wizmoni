import { buttonKey, cardKey, placeLabel, valueKey } from './compose-template';
import type { FlowCard, FlowDefinition, FlowStep, FormField, StepOf, TemplateButton } from './model';
import { WA } from './model';
import { clip, codeFrom, oneLine, plainValue, readPath, slotsOf, templateText, urlTail, writeTemplate } from './text';

export const FLOW_JSON_VERSION = '7.3';

export interface FormWords {
  choice: string;
  answer: string;
  next: string;
  done: string;
}

export function screenId(index: number): string {
  let value = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) value = String.fromCharCode(65 + ((rest - 1) % 26)) + value;
  return `SCREEN_${value}`;
}

function fieldComponents(field: FormField, words: FormWords): object[] {
  const label = oneLine(field.label);
  const required = field.required;
  const named = (max: number, short: string): { lead: object[]; label: string } =>
    label.length <= max ? { lead: [], label } : { lead: [label.length <= 80 ? { type: 'TextSubheading', text: label } : { type: 'TextBody', text: label }], label: clip(short, max) };
  const source = field.options.map((option) => ({ id: option.id, title: clip(oneLine(option.label), WA.formOption) }));
  switch (field.type) {
    case 'choice': {
      const { lead, label: name } = named(30, words.choice);
      return [...lead, { type: 'RadioButtonsGroup', name: field.id, label: name, required, 'data-source': source }];
    }
    case 'choices': {
      const { lead, label: name } = named(30, words.choice);
      return [...lead, { type: 'CheckboxGroup', name: field.id, label: name, required, 'data-source': source }];
    }
    case 'paragraph': {
      const { lead, label: name } = named(20, words.answer);
      return [...lead, { type: 'TextArea', name: field.id, label: name, required }];
    }
    case 'date': {
      const { lead, label: name } = named(40, words.choice);
      return [...lead, { type: 'DatePicker', name: field.id, label: name, required }];
    }
    case 'consent':
      return [{ type: 'OptIn', name: field.id, label: clip(label, 120), required }];
    default: {
      const { lead, label: name } = named(20, words.answer);
      return [...lead, { type: 'TextInput', name: field.id, label: name, 'input-type': field.type === 'number' || field.type === 'email' || field.type === 'phone' ? field.type : 'text', required }];
    }
  }
}

export function formJson(step: StepOf<'form'>, words: FormWords): { version: string; screens: object[] } {
  const last = step.screens.length - 1;
  return {
    version: FLOW_JSON_VERSION,
    screens: step.screens.map((screen, index) => {
      const answers = Object.fromEntries(step.screens.flatMap((other, at) => other.fields.map((field) => [field.id, at === index ? `\${form.${field.id}}` : `\${screen.${screenId(at)}.form.${field.id}}`])));
      return {
        id: screenId(index),
        title: oneLine(screen.title) || String(index + 1),
        ...(index === last ? { terminal: true, success: true } : {}),
        data: {},
        layout: {
          type: 'SingleColumnLayout',
          children: [
            ...(screen.text.trim() ? [{ type: 'TextBody', text: screen.text.trim() }] : []),
            ...screen.fields.flatMap((field) => fieldComponents(field, words)),
            {
              type: 'Footer',
              label: clip(oneLine(screen.button) || (index === last ? words.done : words.next), 35),
              'on-click-action': index === last ? { name: 'complete', payload: answers } : { name: 'navigate', next: { type: 'screen', name: screenId(index + 1) }, payload: {} },
            },
          ],
        },
      };
    }),
  };
}

const SYSTEM_SAMPLES: Record<string, string> = {
  first_name: 'Deniz',
  name: 'Deniz Kaya',
  phone: '+905550000000',
  bot: 'Demo',
  ref: 'AB12CD',
  date: '01.01.2027',
  time: '10:30',
  hour: '10',
  weekday: '1',
  completed_count: '3',
  offer_until: '10:35',
  link: 'x',
};

export function sampleData(sample: string): unknown {
  try {
    return JSON.parse(sample);
  } catch {
    return undefined;
  }
}

export function sampleValues(definition: Pick<FlowDefinition, 'steps'>): Record<string, string> {
  const out: Record<string, string> = { ...SYSTEM_SAMPLES };
  let turn = 0;
  const random = () => ((turn = (turn + 3) % 10) + 0.5) / 10;
  for (const step of definition.steps) {
    if (step.kind === 'set')
      for (const value of step.values) {
        if (!value.name || out[value.name]) continue;
        if (value.type === 'code') out[value.name] = codeFrom(slotsOf(value.value).length ? '######' : value.value || '######', random);
        else if (value.type === 'text' && value.value.trim() && !slotsOf(value.value).length) out[value.name] = value.value.trim();
      }
    if (step.kind === 'form') for (const field of step.screens.flatMap((screen) => screen.fields)) if (field.options[0]?.label) out[field.id] = field.options[0].label;
    if (step.kind === 'request') {
      const answer = sampleData(step.sample);
      for (const item of step.save) {
        const value = item.name && !out[item.name] ? plainValue(readPath(answer, item.path)) : '';
        if (value) out[item.name] = value;
      }
    }
    if (step.kind === 'claude' && step.use !== 'pick' && step.saveAs && step.sample.trim()) out[step.saveAs] ||= step.sample.trim();
  }
  return out;
}

export interface TemplateSheet {
  step: string;
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  files: string[];
  components: object[];
}

interface Written {
  text: string;
  names: string[];
  values: string[];
}

function sampled(text: string, samples: Record<string, string>): string {
  return slotsOf(text).reduce((out, slot) => out.replace(slot.raw, samples[slot.name] || slot.name.replace(/_/g, ' ')), text.trim());
}

function written(text: string, step: StepOf<'template'>, samples: Record<string, string>, keyOf: (place: string) => string): Written {
  const { parts, places } = templateText(text.trim(), step.named);
  const values = places.map((place) => {
    const given = place.raw && !step.named ? '' : (step.values[keyOf(place.key)] ?? '').trim();
    return sampled(given || place.raw, samples) || place.key;
  });
  return { text: writeTemplate(parts, placeLabel), names: places.map((place) => place.key), values };
}

function exampleOf(part: Written, key: 'header_text' | 'body_text'): { example?: object } {
  if (!part.values.length) return {};
  if (part.names.some((name) => !/^\d+$/.test(name))) return { example: { [`${key}_named_params`]: part.values.map((value, at) => ({ param_name: part.names[at], example: value })) } };
  return { example: { [key]: key === 'body_text' ? [part.values] : part.values } };
}

function mediaHeader(kind: string): object {
  return { type: 'HEADER', format: kind.toUpperCase(), example: { header_handle: ['<HEADER_HANDLE>'] } };
}

function urlButton(label: string, url: Written): object {
  const filled = url.values.reduce((text, value, at) => text.replace(`{{${url.names[at]}}}`, () => urlTail(value, url.text)), url.text);
  return { type: 'URL', text: label, url: url.text, ...(url.values.length ? { example: [filled] } : {}) };
}

function buttonObject(button: TemplateButton, step: StepOf<'template'>, samples: Record<string, string>, tracking: string): object {
  const text = button.label.trim();
  switch (button.type) {
    case 'reply':
      return { type: 'QUICK_REPLY', text };
    case 'link':
      return urlButton(text, button.track ? { text: `${tracking}{{${step.named ? 'link' : 1}}}`, names: [step.named ? 'link' : '1'], values: [samples.link || 'x'] } : written(button.url, step, samples, () => buttonKey(button.id)));
    case 'copy':
      return { type: 'COPY_CODE', example: clip(sampled(button.value, samples), WA.copyCode) };
    case 'phone':
      return { type: 'PHONE_NUMBER', text, phone_number: button.phone.replace(/[^\d+]/g, '') };
    case 'form':
      return { type: 'FLOW', text, flow_id: button.formId.trim() || '<FLOW_ID>', flow_action: 'navigate', navigate_screen: button.screen.trim() || screenId(0) };
    case 'call':
      return { type: 'VOICE_CALL', text };
    case 'catalog':
      return { type: 'CATALOG', text: text || 'View catalog' };
    case 'products':
      return { type: 'MPM', text: text || 'View items' };
    case 'other':
      return { type: 'SPM', text: text || 'View' };
    default:
      return { type: 'REQUEST_CONTACT_INFO' };
  }
}

function cardObject(card: FlowCard, step: StepOf<'template'>, samples: Record<string, string>): object {
  const body = written(card.text, step, samples, (place) => cardKey(card.id, place));
  const buttons = [...card.options.map((option) => ({ type: 'QUICK_REPLY', text: option.label.trim() })), ...(card.linkUrl.trim() ? [urlButton(card.linkLabel.trim(), written(card.linkUrl, step, samples, () => cardKey(card.id, 'link')))] : [])];
  return { components: [mediaHeader(card.video ? 'video' : 'image'), ...(body.text ? [{ type: 'BODY', text: body.text, ...exampleOf(body, 'body_text') }] : []), ...(buttons.length ? [{ type: 'BUTTONS', buttons }] : [])] };
}

function loginSheet(step: string, name: string, language: string, minutes: number): TemplateSheet {
  return {
    step,
    name,
    language,
    category: 'AUTHENTICATION',
    files: [],
    components: [
      { type: 'BODY', add_security_recommendation: true },
      ...(minutes ? [{ type: 'FOOTER', code_expiration_minutes: Math.min(90, minutes) }] : []),
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] },
    ],
  };
}

export const TRACKING_PATH = '/api/bots/go/';

export function trackingBase(base: string): string {
  return `${(base || 'https://example.com').replace(/\/+$/, '')}${TRACKING_PATH}`;
}

export function templateSheet(step: FlowStep, samples: Record<string, string>, tracking: string): TemplateSheet | null {
  if (step.kind === 'verify') return step.template.trim() ? loginSheet(step.id, step.template.trim(), step.language, step.minutes) : null;
  if (step.kind !== 'template' || !step.template.trim()) return null;
  if (step.category === 'authentication') return loginSheet(step.id, step.template.trim(), step.language, 0);
  const body = written(step.text, step, samples, (place) => valueKey('body', place));
  const components: object[] = [];
  const files: string[] = [];
  if (step.header.kind === 'text' && step.header.text.trim()) {
    const head = written(step.header.text, step, samples, (place) => valueKey('header', place));
    components.push({ type: 'HEADER', format: 'TEXT', text: head.text, ...exampleOf(head, 'header_text') });
  } else if (step.header.kind === 'location' || step.header.kind === 'product') {
    components.push({ type: 'HEADER', format: step.header.kind.toUpperCase() });
  } else if (step.header.kind === 'image' || step.header.kind === 'video' || step.header.kind === 'document') {
    components.push(mediaHeader(step.header.kind));
    files.push(step.header.url.trim());
  }
  if (step.offer.trim()) components.push({ type: 'LIMITED_TIME_OFFER', limited_time_offer: { text: step.offer.trim(), has_expiration: true } });
  components.push({ type: 'BODY', text: body.text, ...exampleOf(body, 'body_text') });
  if (step.footer.trim()) components.push({ type: 'FOOTER', text: step.footer.trim() });
  if (step.buttons.length) components.push({ type: 'BUTTONS', buttons: step.buttons.map((button) => buttonObject(button, step, samples, tracking)) });
  if (step.cards.length) {
    components.push({ type: 'CAROUSEL', cards: step.cards.map((card) => cardObject(card, step, samples)) });
    files.push(...step.cards.map((card) => card.url.trim()));
  }
  return { step: step.id, name: step.template.trim(), language: step.language, category: step.category === 'marketing' ? 'MARKETING' : 'UTILITY', files: files.filter(Boolean), components };
}

export function templateSheets(definition: FlowDefinition, tracking: string): TemplateSheet[] {
  const samples = sampleValues(definition);
  const out: TemplateSheet[] = [];
  for (const step of definition.steps) {
    const sheet = templateSheet(step, samples, tracking);
    if (sheet && !out.some((other) => other.name === sheet.name && other.language === sheet.language)) out.push(sheet);
  }
  return out;
}

export function sheetJson(sheet: TemplateSheet): string {
  return JSON.stringify({ name: sheet.name, language: sheet.language, category: sheet.category, ...(sheet.category !== 'AUTHENTICATION' && sheet.components.some((part) => 'example' in part && JSON.stringify(part).includes('_named_params')) ? { parameter_format: 'NAMED' } : {}), components: sheet.components }, null, 2);
}
