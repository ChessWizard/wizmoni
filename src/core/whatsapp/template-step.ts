import type { TemplateSpot } from '../botflow/compose-template';
import { PLAIN_VOICE, buttonKey, cardKey, placeLabel, templateOut, templateSpots, valueKey } from '../botflow/compose-template';
import type { OutTemplate, TemplateGap } from '../botflow/message';
import type { FlowCard, FlowDefinition, FlowOption, StepOf, TemplateButton } from '../botflow/model';
import { WA, freeId, templateButtonSchema, templateHeaderSchema, templateStepSchema } from '../botflow/model';
import { TRACKING_PATH, sheetJson, templateSheets } from '../botflow/templates';
import { foldText } from '../botflow/text';
import type { DefinedButton, DefinedCard, DefinedPlace, TemplateDefinition } from './templates';
import { readTemplate } from './templates';

type Step = StepOf<'template'>;

const DEFAULT_OFFER_MINUTES = 60;

interface OldValue {
  key: string;
  value: string;
}

function oldValues(step: Step, part: 'header' | 'body' | 'button' | 'card' | 'cardLink', number: number): OldValue[] {
  return templateSpots(step).flatMap((spot) => (spot.part === part && spot.number === number ? [{ key: spot.place.key, value: (spot.own ? '' : (step.values[spot.key] ?? '').trim()) || spot.place.raw }] : []));
}

function carried(places: readonly DefinedPlace[], old: readonly OldValue[]): string[] {
  const named = new Set(places.map((place) => place.key));
  const rest = old.filter((item) => !named.has(item.key));
  return places.map((place) => old.find((item) => item.key === place.key)?.value ?? rest.shift()?.value ?? '');
}

function keep(out: Record<string, string>, places: readonly DefinedPlace[], old: readonly OldValue[], keyOf: (place: string) => string): void {
  carried(places, old).forEach((value, index) => {
    const { key } = places[index];
    if (value && value !== `{{${key}}}`) out[keyOf(key)] = value;
  });
}

const HEADER_KINDS = ['text', 'image', 'video', 'document', 'location', 'product'] as const;

function headerFrom(definition: TemplateDefinition, step: Step): Step['header'] {
  const kind = HEADER_KINDS.find((item) => item === definition.header?.kind);
  if (!kind) return templateHeaderSchema.parse({});
  if (kind === 'text') return templateHeaderSchema.parse({ kind, text: definition.header?.text ?? '' });
  return step.header.kind === kind ? { ...step.header, text: '' } : templateHeaderSchema.parse({ kind });
}

function partners<T>(defined: readonly DefinedButton[], given: readonly T[], typeOf: (item: T) => DefinedButton['type'], labelOf: (item: T) => string): (T | null)[] {
  const left = [...given];
  const take = (test: (item: T) => boolean): T | null => {
    const at = left.findIndex(test);
    return at < 0 ? null : left.splice(at, 1)[0];
  };
  const same = defined.map((button) => take((item) => typeOf(item) === button.type && foldText(labelOf(item).trim()) === foldText(button.label.trim())));
  return defined.map((button, index) => same[index] ?? take((item) => typeOf(item) === button.type));
}

function buttonsFrom(definition: TemplateDefinition, step: Step, taken: string[], values: Record<string, string>): TemplateButton[] {
  const defined = definition.buttons.filter((button) => button.type !== 'code').slice(0, 12);
  const old = partners(defined, step.buttons, (button) => button.type, (button) => button.label);
  return defined.map((button, index) => {
    const before = old[index];
    const id = before?.id ?? freeId(taken, 'button');
    if (!before) taken.push(id);
    const tracked = Boolean(before?.track) && button.url.includes(TRACKING_PATH);
    if (button.type === 'link' && button.place && !tracked) {
      const number = before ? step.buttons.indexOf(before) + 1 : 0;
      keep(values, [button.place], oldValues(step, 'button', number), () => buttonKey(id));
    } else if (tracked && step.values[buttonKey(id)]) values[buttonKey(id)] = step.values[buttonKey(id)];
    return templateButtonSchema.parse({
      ...(before ?? {}),
      id,
      type: button.type,
      label: button.label.slice(0, 100),
      url: button.type !== 'link' ? '' : tracked ? (before?.url ?? '') : button.url.slice(0, 2000),
      track: tracked,
      ...(button.type === 'phone' ? { phone: button.phone.slice(0, 40) } : {}),
      ...(button.type === 'form' ? { formId: button.formId || (before?.formId ?? ''), screen: button.screen || (before?.screen ?? '') } : {}),
    });
  });
}

function cardFrom(card: DefinedCard, index: number, step: Step, taken: string[], cardIds: string[], values: Record<string, string>): FlowCard {
  const before = step.cards[index];
  const id = before?.id ?? freeId(cardIds, 'card');
  if (!before) cardIds.push(id);
  const replies = card.buttons.filter((button) => button.type === 'reply');
  const link = card.buttons.find((button) => button.type === 'link');
  const old = partners(replies, before?.options ?? [], () => 'reply', (option) => option.label);
  const options = replies.slice(0, WA.cardButtons).map((button, at): FlowOption => {
    const option = old[at];
    if (option) return { ...option, label: button.label };
    const fresh = freeId(taken, 'option');
    taken.push(fresh);
    return { id: fresh, label: button.label, text: '', value: '', to: '' };
  });
  keep(values, card.body.places, oldValues(step, 'card', index + 1), (place) => cardKey(id, place));
  if (link?.place) keep(values, [link.place], oldValues(step, 'cardLink', index + 1), () => cardKey(id, 'link'));
  return { id, title: before?.title ?? '', video: card.media === 'video', url: before && before.video === (card.media === 'video') ? before.url : '', text: card.body.text.slice(0, 600), options, linkLabel: link?.label ?? '', linkUrl: link?.url ?? '' };
}

export function stepFromTemplate(definition: TemplateDefinition, step: Step): Step {
  const values: Record<string, string> = {};
  const taken = [...step.buttons.map((button) => button.id), ...step.cards.flatMap((card) => card.options.map((option) => option.id))];
  const login = definition.category === 'authentication';
  const base = { ...step, template: definition.name, language: definition.language, category: definition.category, named: !login && definition.named };
  if (login) return { ...base, header: templateHeaderSchema.parse({}), text: '', values: {}, footer: '', buttons: [], cards: [], offer: '', offerMinutes: 0 };
  if (definition.header?.kind === 'text') keep(values, definition.header.places, oldValues(step, 'header', 1), (place) => valueKey('header', place));
  keep(values, definition.body.places, oldValues(step, 'body', 1), (place) => valueKey('body', place));
  const buttons = buttonsFrom(definition, step, taken, values);
  const cardIds = step.cards.map((card) => card.id);
  const cards = definition.cards.slice(0, 12).map((card, index) => cardFrom(card, index, step, taken, cardIds, values));
  return {
    ...base,
    header: headerFrom(definition, step),
    text: definition.body.text.slice(0, 4000),
    values,
    footer: definition.footer.slice(0, 300),
    buttons,
    cards,
    offer: definition.offer ? definition.offer.text.slice(0, 100) : '',
    offerMinutes: definition.offer ? step.offerMinutes || DEFAULT_OFFER_MINUTES : 0,
  };
}

export function newTemplateStep(definition: TemplateDefinition): Step {
  return stepFromTemplate(definition, templateStepSchema.parse({ id: 'template', kind: 'template' }));
}

const GAP_OF: Record<TemplateSpot['part'], TemplateGap['part']> = { header: 'header', body: 'body', button: 'link', card: 'card', cardLink: 'card' };

export function teamTemplate(step: Step, now: number): OutTemplate {
  const out = templateOut(step, { ...PLAIN_VOICE, reply: () => '', token: 'unused', until: step.offerMinutes > 0 ? now + step.offerMinutes * 60_000 : null });
  const unsaid = templateSpots(step).flatMap((spot): TemplateGap[] => (!spot.place.raw || (step.values[spot.key] ?? '').trim() ? [] : [{ part: GAP_OF[spot.part], name: placeLabel(spot.place) }]));
  return unsaid.length ? { ...out, gaps: [...(out.gaps ?? []), ...unsaid] } : out;
}

export function measuredLink(definition: Pick<TemplateDefinition, 'buttons' | 'cards'>): boolean {
  return [...definition.buttons, ...definition.cards.flatMap((card) => card.buttons)].some((button) => button.type === 'link' && button.place !== null && button.url.includes(TRACKING_PATH));
}

export function examplesFor(definition: TemplateDefinition, step: Step): Map<string, string> {
  const out = new Map<string, string>();
  const put = (key: string, place: DefinedPlace | null | undefined) => {
    if (place?.example) out.set(key, place.example);
  };
  for (const place of definition.header?.places ?? []) put(valueKey('header', place.key), place);
  for (const place of definition.body.places) put(valueKey('body', place.key), place);
  const defined = definition.buttons.filter((button) => button.type !== 'code');
  step.buttons.forEach((button, index) => put(buttonKey(button.id), defined[index]?.place));
  step.cards.forEach((card, index) => {
    for (const place of definition.cards[index]?.body.places ?? []) put(cardKey(card.id, place.key), place);
    put(cardKey(card.id, 'link'), definition.cards[index]?.buttons.find((button) => button.type === 'link')?.place);
  });
  return out;
}

export function templatesOfFlows(flows: readonly FlowDefinition[], tracking: string): TemplateDefinition[] {
  const found = new Map<string, TemplateDefinition>();
  for (const flow of flows) {
    for (const sheet of templateSheets(flow, tracking)) {
      const read = readTemplate(JSON.parse(sheetJson(sheet)));
      if (read && !found.has(`${read.name}:${read.language}`)) found.set(`${read.name}:${read.language}`, read);
    }
  }
  return [...found.values()];
}
