import type { OutAddress, OutCard, OutTemplate, OutTemplateButton, OutValue, TemplateGap } from './message';
import type { FlowCard, FlowProduct, StepOf, TemplateButton } from './model';
import type { TemplatePlace } from './text';
import { PLACE_MARK, templateText, urlTail, writeTemplate } from './text';

export type TemplateStep = StepOf<'template'>;

export interface TemplateVoice {
  say(text: string): string;
  url(text: string): string;
  reply(id: string): string;
  tracked(button: string): string;
  token: string;
  until: number | null;
}

export const TRACK_VAR = 'link';

const WHOLE_PLACE = /^\{\{[^{}]*\}\}$/;

export const PLAIN_VOICE: TemplateVoice = { say: (text) => text.trim(), url: (text) => text.trim(), reply: (id) => id, tracked: (button) => button, token: '', until: null };

export function valueKey(part: 'header' | 'body', place: string): string {
  return `${part}.${place}`;
}

export function buttonKey(button: string): string {
  return `button.${button}`;
}

export function cardKey(card: string, place: string): string {
  return `card.${card}.${place}`;
}

export function mediaAddress(address: string, voice: Pick<TemplateVoice, 'say' | 'url'>): string {
  const text = address.trim();
  return WHOLE_PLACE.test(text) ? voice.say(text) : voice.url(text);
}

function valueOf(step: TemplateStep, key: string, place: TemplatePlace, voice: TemplateVoice): string | null {
  const given = place.raw && !step.named ? '' : (step.values[key] ?? '').trim();
  if (given) return voice.say(given);
  return place.raw ? voice.say(place.raw) : null;
}

export function placeLabel(place: Pick<TemplatePlace, 'key'>): string {
  return `{{${place.key}}}`;
}

interface Written {
  text: string;
  values: OutValue[];
  spots: number[];
  frame: string;
}

function written(text: string, step: TemplateStep, voice: TemplateVoice, keyOf: (place: string) => string, missing: (place: TemplatePlace) => void): Written {
  const { parts, places, spots } = templateText(text.trim(), step.named);
  const found = new Map(places.map((place) => [place.key, valueOf(step, keyOf(place.key), place, voice)] as const));
  for (const place of places) if (found.get(place.key) === null) missing(place);
  return {
    text: writeTemplate(parts, (place) => found.get(place.key) ?? placeLabel(place)).trim(),
    values: places.map((place) => ({ name: place.name || place.key, value: found.get(place.key) ?? '' })),
    spots: spots.map((key) => places.findIndex((place) => place.key === key)),
    frame: writeTemplate(parts, () => PLACE_MARK),
  };
}

export function addressOf(address: string, key: string, step: TemplateStep, voice: TemplateVoice): OutAddress & { missing: boolean } {
  const { parts, places } = templateText(address.trim(), step.named);
  const at = parts.findIndex((part) => typeof part !== 'string');
  if (at < 0) return { url: voice.url(address), name: '', value: null, before: address.trim(), missing: false };
  const before = parts.slice(0, at).join('');
  const value = valueOf(step, key, places[0], voice);
  const url = writeTemplate(parts, (place) => urlTail((place.key === places[0].key ? value : valueOf(step, key, place, voice)) ?? '', before));
  return { url, name: places[0].name || places[0].key, value: value ?? '', before, missing: value === null };
}

export function productGroups(items: readonly FlowProduct[], voice: Pick<TemplateVoice, 'say'>): { title: string; items: string[] }[] {
  const out: { title: string; items: string[] }[] = [];
  for (const item of items) {
    if (!item.id.trim()) continue;
    const title = voice.say(item.section);
    const section = out.find((entry) => entry.title === title);
    if (section) section.items.push(voice.say(item.id));
    else out.push({ title, items: [voice.say(item.id)] });
  }
  return out;
}

function composeButton(button: TemplateButton, step: TemplateStep, voice: TemplateVoice, gaps: TemplateGap[]): OutTemplateButton {
  const label = voice.say(button.label);
  switch (button.type) {
    case 'reply':
      return { type: 'reply', label, id: voice.reply(button.id) };
    case 'copy': {
      const value = voice.say(button.value);
      if (!value) gaps.push({ part: 'copy', name: label });
      return { type: 'copy', label, value };
    }
    case 'phone':
      return { type: 'phone', label, phone: button.phone.trim() };
    case 'form':
      return { type: 'form', label, token: voice.token };
    case 'catalog':
      return { type: 'catalog', label, item: voice.say(button.value) };
    case 'products': {
      const sections = productGroups(step.products, voice);
      if (!sections.length) gaps.push({ part: 'products', name: label });
      return { type: 'products', label, item: voice.say(button.value), sections };
    }
    case 'link': {
      const address = addressOf(button.url, buttonKey(button.id), step, voice);
      if (button.track) {
        const url = voice.tracked(button.id);
        const cut = url.lastIndexOf('/') + 1;
        return { type: 'link', label, url, name: TRACK_VAR, value: url.slice(cut), before: url.slice(0, cut), own: { url: address.url, value: address.value, before: address.before, name: address.name } };
      }
      if (address.missing) gaps.push({ part: 'link', name: label });
      return { type: 'link', label, url: address.url, name: address.name, value: address.value, before: address.before };
    }
    default:
      return { type: button.type, label };
  }
}

function composeCard(card: FlowCard, index: number, step: TemplateStep, voice: TemplateVoice, gaps: TemplateGap[]): OutCard {
  const name = voice.say(card.title) || String(index + 1);
  const body = written(card.text, step, voice, (place) => cardKey(card.id, place), () => gaps.push({ part: 'card', name }));
  const url = mediaAddress(card.url, voice);
  if (!url) gaps.push({ part: 'cardMedia', name });
  const address = card.linkUrl.trim() ? addressOf(card.linkUrl, cardKey(card.id, 'link'), step, voice) : null;
  if (address?.missing) gaps.push({ part: 'card', name });
  return {
    title: voice.say(card.title),
    video: card.video,
    url,
    text: body.text,
    values: body.values.map((item) => item.value),
    ...(step.named ? { names: body.values.map((item) => item.name) } : {}),
    options: card.options.map((option) => ({ id: voice.reply(option.id), label: voice.say(option.label) || option.id })),
    link: address ? { label: voice.say(card.linkLabel), url: address.url, value: address.value, before: address.before, ...(step.named ? { name: address.name } : {}) } : null,
  };
}

function composeHeader(step: TemplateStep, voice: TemplateVoice, gaps: TemplateGap[]): Pick<OutTemplate, 'header' | 'headerValues' | 'place' | 'product'> {
  const { header } = step;
  switch (header.kind) {
    case 'none':
      return { header: null, headerValues: [] };
    case 'text': {
      const head = written(header.text, step, voice, (place) => valueKey('header', place), (place) => gaps.push({ part: 'header', name: placeLabel(place) }));
      return { header: head.text ? { kind: 'text', text: head.text, url: '', filename: '' } : null, headerValues: head.values };
    }
    case 'location': {
      const place = { lat: voice.say(header.lat), lng: voice.say(header.lng), name: voice.say(header.place), address: voice.say(header.address) };
      if (!place.lat || !place.lng) gaps.push({ part: 'place', name: '' });
      return { header: null, headerValues: [], place };
    }
    case 'product': {
      const product = { catalog: voice.say(header.catalog), item: voice.say(header.product) };
      if (!product.catalog || !product.item) gaps.push({ part: 'product', name: '' });
      return { header: null, headerValues: [], product };
    }
    default: {
      const url = mediaAddress(header.url, voice);
      if (!url) gaps.push({ part: 'media', name: header.kind });
      return { header: { kind: header.kind, text: '', url, filename: voice.say(header.filename) }, headerValues: [] };
    }
  }
}

export interface TemplateSpot {
  key: string;
  part: 'header' | 'body' | 'button' | 'card' | 'cardLink';
  number: number;
  place: TemplatePlace;
  own: boolean;
}

export function templateSpots(step: TemplateStep): TemplateSpot[] {
  if (step.category === 'authentication') return [];
  const spots: TemplateSpot[] = [];
  const read = (text: string, part: TemplateSpot['part'], number: number, keyOf: (place: string) => string) => {
    for (const place of templateText(text.trim(), step.named).places) spots.push({ key: keyOf(place.key), part, number, place, own: Boolean(place.raw) && !step.named });
  };
  if (step.header.kind === 'text') read(step.header.text, 'header', 1, (place) => valueKey('header', place));
  read(step.text, 'body', 1, (place) => valueKey('body', place));
  step.buttons.forEach((button, index) => {
    if (button.type === 'link') read(button.url, 'button', index + 1, () => buttonKey(button.id));
  });
  step.cards.forEach((card, index) => {
    read(card.text, 'card', index + 1, (place) => cardKey(card.id, place));
    read(card.linkUrl, 'cardLink', index + 1, () => cardKey(card.id, 'link'));
  });
  return spots;
}

export function loginOut(name: string, language: string, text: string, code: string): OutTemplate {
  return { type: 'template', name: name.trim(), language, category: 'authentication', header: null, headerValues: [], text, values: [], named: false, footer: '', buttons: [], cards: [], offer: null, code };
}

export function templateTexts(step: TemplateStep): string[] {
  const texts: string[] = [];
  const heard = (text: string) => {
    if (text.trim()) texts.push(text);
    return text.trim();
  };
  templateOut(step, { ...PLAIN_VOICE, say: heard, url: heard });
  return texts;
}

export function plainTemplate(step: TemplateStep): OutTemplate {
  return templateOut(step, PLAIN_VOICE);
}

export function templateOut(step: TemplateStep, voice: TemplateVoice): OutTemplate {
  const gaps: TemplateGap[] = [];
  const login = step.category === 'authentication';
  const code = login ? voice.say(step.code) : null;
  if (login && !code) gaps.push({ part: 'code', name: '' });
  const head = login ? { header: null, headerValues: [] } : composeHeader(step, voice, gaps);
  const body = login ? { text: voice.say(step.text), values: [] } : written(step.text, step, voice, (place) => valueKey('body', place), (place) => gaps.push({ part: 'body', name: placeLabel(place) }));
  return {
    type: 'template',
    name: step.template.trim(),
    language: step.language,
    category: step.category,
    ...head,
    ...body,
    named: step.named,
    footer: step.footer.trim(),
    buttons: login ? [] : step.buttons.map((button) => composeButton(button, step, voice, gaps)),
    cards: login ? [] : step.cards.map((card, index) => composeCard(card, index, step, voice, gaps)),
    offer: !login && step.offer.trim() ? { text: step.offer.trim(), until: voice.until } : null,
    code,
    ...(gaps.length ? { gaps } : {}),
  };
}
