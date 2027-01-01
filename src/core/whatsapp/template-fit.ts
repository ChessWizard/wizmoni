import type { OutAddress, OutCard, OutTemplate, OutTemplateButton, OutValue } from '../botflow/message';
import { PLACE_MARK, foldText, urlTail } from '../botflow/text';
import type { CodedParams } from '../format/coded';
import type { DefinedButton, DefinedCard, DefinedText, TemplateDefinition } from './templates';
import { fillPlaces, languageCode, sendable, spotsOf } from './templates';

export const FIT_PROBLEMS = ['missing', 'language', 'status', 'values', 'names', 'media', 'place', 'product', 'products', 'link', 'copy', 'code', 'offer', 'category', 'cards', 'card', 'cardMedia'] as const;
export type FitProblem = (typeof FIT_PROBLEMS)[number];

export const FIT_CHANGES = ['language', 'names', 'values', 'header', 'buttons', 'link', 'offer', 'cards', 'code', 'text'] as const;
export type FitChange = (typeof FIT_CHANGES)[number];

export interface FitNote<K extends string> {
  key: K;
  params: CodedParams;
}

export interface TemplateFit {
  definition: TemplateDefinition | null;
  out: OutTemplate;
  changes: FitNote<FitChange>[];
  problems: FitNote<FitProblem>[];
}

interface Notes {
  change: (key: FitChange, params?: CodedParams) => void;
  problem: (key: FitProblem, params?: CodedParams) => void;
}

interface Given {
  values: readonly OutValue[];
  named: boolean;
  spots?: readonly number[];
  frame?: string;
}

const PLACE = /\{\{[^{}]*\}\}/g;

export function sameFrame(left: string, right: string): boolean {
  const plain = (text: string) =>
    foldText(text.replace(PLACE, PLACE_MARK))
      .replace(/[*_~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  return plain(left) === plain(right);
}

function inOrder(defined: DefinedText, given: Given): Map<string, string> | null {
  const keys = spotsOf(defined.text);
  if (given.frame === undefined || !given.spots || given.spots.length !== keys.length || !sameFrame(defined.text, given.frame)) return null;
  const found = new Map<string, string>();
  for (const [index, key] of keys.entries()) {
    const value = given.values[given.spots[index]]?.value;
    if (value === undefined || (found.has(key) && found.get(key) !== value)) return null;
    found.set(key, value);
  }
  return found;
}

function matched(defined: DefinedText, named: boolean, given: Given): Map<string, string> | null {
  const byOrder = inOrder(defined, given);
  if (byOrder) return byOrder;
  const keys = defined.places.map((place) => place.key);
  const byName = new Map(given.values.map((item) => [item.name, item.value]));
  if (named && keys.every((key) => byName.has(key))) return new Map(keys.map((key) => [key, byName.get(key) ?? '']));
  if (keys.length !== given.values.length) return null;
  const listed = !given.named && (!named || given.frame === undefined);
  return keys.length === 1 || listed ? new Map(keys.map((key, index) => [key, given.values[index].value])) : null;
}

function valuesOf(defined: DefinedText, found: ReadonlyMap<string, string>): OutValue[] {
  return defined.places.map((place) => ({ name: place.key, value: found.get(place.key) ?? '' }));
}

function sameValues(left: readonly OutValue[], right: readonly OutValue[], named: boolean): boolean {
  return left.length === right.length && left.every((item, index) => item.value === right[index].value && (!named || item.name === right[index].name));
}

function lacking(part: string, defined: DefinedText, given: readonly OutValue[], notes: Notes): void {
  if (defined.places.length === given.length) notes.problem('names', { part, names: defined.places.map((place) => place.key).join(', ') });
  else notes.problem('values', { part, needs: defined.places.length, given: given.length });
}

type Head = Pick<OutTemplate, 'header' | 'headerValues' | 'place' | 'product'>;

function fitHeader(definition: TemplateDefinition, out: OutTemplate, notes: Notes): Head {
  const own: Head = { header: out.header, headerValues: out.headerValues, place: out.place, product: out.product };
  const none: Head = { header: null, headerValues: [], place: null, product: null };
  const { header } = definition;
  const sends = Boolean(out.place || out.product || out.headerValues.length || (out.header && out.header.kind !== 'text'));
  if (!header) {
    if (sends) notes.change('header');
    return none;
  }
  if (header.kind === 'text') {
    const plain: Head = { ...none, header: { kind: 'text', text: header.text, url: '', filename: '' } };
    if (!header.places.length) {
      if (sends) notes.change('header');
      return plain;
    }
    const found = matched(header, definition.named, { values: out.headerValues, named: out.named });
    if (!found) {
      lacking('msg:botflow.part.header', header, out.headerValues, notes);
      return own;
    }
    return { ...none, header: { kind: 'text', text: fillPlaces(header.text, found), url: '', filename: '' }, headerValues: valuesOf(header, found) };
  }
  if (header.kind === 'location') {
    if (!out.place) notes.problem('place');
    return out.place ? { ...none, place: out.place } : own;
  }
  if (header.kind === 'product') {
    if (!out.product) notes.problem('product');
    return out.product ? { ...none, product: out.product } : own;
  }
  if (header.kind === 'other') return own;
  if (out.header?.kind === header.kind && out.header.url) return { ...none, header: out.header };
  notes.problem('media', { what: `msg:botflow.what.${header.kind}` });
  return own;
}

function restOf(url: string, before: string): string | null {
  return before && url.length > before.length && url.toLowerCase().startsWith(before.toLowerCase()) ? url.slice(before.length) : null;
}

function linkValue(link: Extract<OutTemplateButton, { type: 'link' }>, before: string): string | null {
  const ways: Partial<OutAddress>[] = [link, ...(link.own ? [link.own] : [])];
  for (const way of ways) if (typeof way.value === 'string' && (way.before === undefined || way.before.toLowerCase() === before.toLowerCase())) return way.value;
  for (const way of ways) {
    const rest = restOf(way.url ?? '', before);
    if (rest) return rest;
  }
  return (link.own ?? link).value;
}

function fitLink(defined: DefinedButton, link: Extract<OutTemplateButton, { type: 'link' }> | null, notes: Notes): OutTemplateButton {
  const label = defined.label || link?.label || '';
  if (!defined.place) {
    if (link && link.value !== null) notes.change('link', { label });
    return { type: 'link', label, url: defined.url, name: '', value: null, before: defined.url };
  }
  const before = defined.url.slice(0, defined.url.search(/\{\{/));
  const value = link ? linkValue(link, before) : null;
  if (value === null) {
    notes.problem('link', { label });
    return link ?? { type: 'link', label, url: defined.url, name: '', value: null };
  }
  if (link?.before !== undefined && (link.before !== before || link.value !== value)) notes.change('link', { label });
  return { type: 'link', label, url: `${before}${urlTail(value, before)}`, name: defined.place.key, value, before };
}

function paired(defined: readonly DefinedButton[], given: readonly OutTemplateButton[]): (number | null)[] {
  const left = new Set(given.keys());
  const take = (test: (button: OutTemplateButton) => boolean): number | null => {
    for (const index of left) {
      if (!test(given[index])) continue;
      left.delete(index);
      return index;
    }
    return null;
  };
  const exact = defined.map((button) => (button.label ? take((item) => item.type === button.type && foldText(item.label.trim()) === foldText(button.label.trim())) : null));
  const inPlace = defined.map((button, index) => {
    if (exact[index] !== null || !left.has(index) || given[index].type !== button.type) return exact[index];
    left.delete(index);
    return index;
  });
  return defined.map((button, index) => inPlace[index] ?? take((item) => item.type === button.type));
}

function fitButton(defined: DefinedButton, button: OutTemplateButton | null, notes: Notes): OutTemplateButton[] {
  const label = defined.label || button?.label || '';
  switch (defined.type) {
    case 'reply':
      return [button?.type === 'reply' ? { ...button, label } : { type: 'reply', label, id: '' }];
    case 'link':
      return [fitLink(defined, button?.type === 'link' ? button : null, notes)];
    case 'copy':
      if (button?.type === 'copy' && button.value) return [button];
      notes.problem('copy');
      return [];
    case 'form':
      return [button?.type === 'form' ? { ...button, label } : { type: 'form', label, token: 'unused' }];
    case 'phone':
      return [{ type: 'phone', label, phone: defined.phone }];
    case 'catalog':
      return [button?.type === 'catalog' ? { ...button, label } : { type: 'catalog', label, item: '' }];
    case 'products':
      if (button?.type === 'products' && button.sections.length) return [{ ...button, label }];
      notes.problem('products');
      return [];
    case 'code':
      return [];
    default:
      return [{ type: defined.type, label }];
  }
}

function fitButtons(defined: readonly DefinedButton[], given: readonly OutTemplateButton[], partial: boolean, notes: Notes): OutTemplateButton[] {
  const pairs = paired(defined, given);
  if (pairs.some((from, index) => from !== null && from !== index) || (!partial && (given.length !== defined.length || pairs.includes(null)))) notes.change('buttons');
  return defined.flatMap((button, index) => {
    const from = pairs[index];
    return fitButton(button, from === null ? null : given[from], notes);
  });
}

function fitCard(defined: DefinedCard, card: OutCard, number: number, named: boolean, partial: boolean, notes: Notes): OutCard {
  if (defined.media && defined.media !== (card.video ? 'video' : 'image')) notes.problem('cardMedia', { number, what: `msg:botflow.what.${defined.media === 'video' ? 'video' : 'image'}` });
  const found = matched(defined.body, named, { values: card.values.map((value, index) => ({ name: card.names?.[index] ?? String(index + 1), value })), named: Boolean(card.names) });
  if (!found) {
    notes.problem('card', { number, needs: defined.body.places.length, given: card.values.length });
    return card;
  }
  const values = valuesOf(defined.body, found);
  const replies = card.options.map((option): OutTemplateButton => ({ type: 'reply', label: option.label, id: option.id }));
  const given = card.buttons ?? (card.link ? [...replies, { type: 'link' as const, ...card.link, name: card.link.name ?? '' }] : replies);
  return { ...card, text: fillPlaces(defined.body.text, found), values: values.map((item) => item.value), names: named ? values.map((item) => item.name) : undefined, buttons: fitButtons(defined.buttons, given, partial, notes) };
}

function fitCards(definition: TemplateDefinition, out: OutTemplate, notes: Notes): OutCard[] {
  if (out.cards.length < definition.cards.length) {
    notes.problem('cards', { needs: definition.cards.length, given: out.cards.length });
    return out.cards;
  }
  if (out.cards.length > definition.cards.length) notes.change('cards');
  return definition.cards.map((defined, index) => fitCard(defined, out.cards[index], index + 1, definition.named, Boolean(out.partial), notes));
}

function fitOffer(definition: TemplateDefinition, out: OutTemplate, notes: Notes): OutTemplate['offer'] {
  if (!definition.offer) {
    if (out.offer) notes.change('offer');
    return null;
  }
  if (definition.offer.expires && !out.offer?.until) notes.problem('offer');
  return { text: definition.offer.text, until: definition.offer.expires ? (out.offer?.until ?? null) : null };
}

function fitLogin(definition: TemplateDefinition, out: OutTemplate, notes: Notes): OutTemplate {
  const code = out.code ?? (out.values.length === 1 ? out.values[0].value : null);
  if (!code) notes.problem('code');
  else if (out.code === null) notes.change('code');
  return { ...out, category: definition.category, header: null, headerValues: [], place: null, product: null, values: [], buttons: [], cards: [], offer: null, code };
}

export interface PickedDefinition {
  definition: TemplateDefinition | null;
  problem: FitNote<FitProblem> | null;
}

export function pickDefinition(definitions: readonly TemplateDefinition[], name: string, language: string): PickedDefinition {
  const versions = definitions.filter((definition) => definition.name === name);
  if (!versions.length) return { definition: null, problem: { key: 'missing', params: { name } } };
  const wanted = languageCode(language);
  const exact = versions.find((definition) => definition.language === wanted);
  if (exact) return { definition: exact, problem: sendable(exact) ? null : { key: 'status', params: { name, status: `msg:whatsapp.template.status.${exact.status}` } } };
  const near = versions.filter((definition) => sendable(definition) && definition.language.split('_')[0] === wanted.split('_')[0]);
  if (near.length === 1) return { definition: near[0], problem: null };
  return { definition: null, problem: { key: 'language', params: { name, language: wanted, languages: versions.filter(sendable).map((definition) => definition.language).join(', ') || '–' } } };
}

export function fitTemplate(definitions: readonly TemplateDefinition[], out: OutTemplate): TemplateFit {
  const changes: TemplateFit['changes'] = [];
  const problems: TemplateFit['problems'] = [];
  const notes: Notes = {
    change: (key, params = {}) => void (changes.some((note) => note.key === key && JSON.stringify(note.params) === JSON.stringify(params)) || changes.push({ key, params })),
    problem: (key, params = {}) => void problems.push({ key, params }),
  };
  const { definition, problem } = pickDefinition(definitions, out.name, out.language);
  if (problem) problems.push(problem);
  if (!definition) return { definition, out, changes, problems };
  if (languageCode(out.language) !== definition.language) notes.change('language', { from: out.language, to: definition.language });
  const base: OutTemplate = { ...out, language: definition.language };
  if (definition.category === 'authentication') return { definition, out: fitLogin(definition, base, notes), changes, problems };
  if (out.code !== null) {
    notes.problem('category', { category: `msg:botflow.category.${definition.category}` });
    return { definition, out: base, changes, problems };
  }
  const head = fitHeader(definition, out, notes);
  const found = matched(definition.body, definition.named, { values: out.values, named: out.named, spots: out.spots, frame: out.frame });
  if (!found) lacking('msg:botflow.part.body', definition.body, out.values, notes);
  const values = found ? valuesOf(definition.body, found) : out.values;
  if (found && definition.named !== out.named) notes.change('names');
  else if (found && !sameValues(values, out.values, definition.named)) notes.change('values');
  if (out.frame !== undefined && !sameFrame(out.frame, definition.body.text)) notes.change('text');
  const fitted: OutTemplate = {
    ...base,
    category: definition.category,
    ...head,
    named: definition.named,
    text: found ? fillPlaces(definition.body.text, found) : out.text,
    values,
    footer: definition.footer,
    buttons: fitButtons(definition.buttons, out.buttons, Boolean(out.partial), notes),
    cards: fitCards(definition, out, notes),
    offer: fitOffer(definition, out, notes),
  };
  delete fitted.gaps;
  delete fitted.partial;
  return { definition, out: fitted, changes, problems };
}
