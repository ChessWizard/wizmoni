import type { WhatsAppContent } from '../api/contract';
import type { OutCard, OutHeader, OutMessage, OutTemplate, OutTemplateButton, OutValue } from '../botflow/message';

export const SERVICE_WINDOW_MS = 24 * 3_600_000;

type Header = Extract<WhatsAppContent, { type: 'buttons' }>['header'];
type Template = Extract<WhatsAppContent, { type: 'template' }>;
type Card = NonNullable<Template['cards']>[number];

function headerOf(header: Header): OutHeader | null {
  if (!header) return null;
  return header.type === 'text' ? { kind: 'text', text: header.text, url: '', filename: '' } : { kind: header.type, text: '', url: header.url, filename: header.filename ?? '' };
}

function valuesOf(values: Template['values']): { values: OutValue[]; named: boolean } {
  if (Array.isArray(values)) return { values: values.map((value, index) => ({ name: String(index + 1), value })), named: false };
  return { values: Object.entries(values).map(([name, value]) => ({ name, value })), named: true };
}

function buttonOf(button: Template['buttons'][number]): OutTemplateButton {
  switch (button.type) {
    case 'reply':
      return { type: 'reply', label: '', id: button.value };
    case 'copy':
      return { type: 'copy', label: '', value: button.value };
    case 'form':
      return { type: 'form', label: '', token: button.value };
    case 'catalog':
      return { type: 'catalog', label: '', item: button.value };
    case 'products':
      return { type: 'products', label: '', item: button.value, sections: button.sections ?? [] };
    default:
      return { type: 'link', label: '', url: '', name: button.name ?? String(button.index + 1), value: button.value };
  }
}

function buttonsOf(buttons: Template['buttons']): OutTemplateButton[] {
  const last = Math.max(-1, ...buttons.map((button) => button.index));
  return Array.from({ length: last + 1 }, (_, index): OutTemplateButton => {
    const button = buttons.find((item) => item.index === index);
    return button ? buttonOf(button) : { type: 'other', label: '' };
  });
}

function cardOf(card: Card): OutCard {
  const { values, named } = valuesOf(card.values);
  return { title: '', video: card.type === 'video', url: card.url, text: '', values: values.map((item) => item.value), ...(named ? { names: values.map((item) => item.name) } : {}), options: [], link: null, buttons: buttonsOf(card.buttons) };
}

function headOf(header: Template['header']): Pick<OutTemplate, 'header' | 'headerValues' | 'place' | 'product'> {
  const none = { header: null, headerValues: [], place: null, product: null };
  switch (header?.type) {
    case undefined:
      return none;
    case 'text':
      return { ...none, header: headerOf(header), headerValues: [{ name: header.name ?? '1', value: header.text }] };
    case 'location':
      return { ...none, place: { lat: String(header.latitude), lng: String(header.longitude), name: header.name ?? '', address: header.address ?? '' } };
    case 'product':
      return { ...none, product: { catalog: header.catalogId, item: header.productId } };
    default:
      return { ...none, header: headerOf(header) };
  }
}

function templateOf(content: Template): OutTemplate {
  const { values, named } = valuesOf(content.values);
  const cards = (content.cards ?? []).map(cardOf);
  return {
    type: 'template',
    name: content.name,
    language: content.language,
    category: content.code ? 'authentication' : 'utility',
    ...headOf(content.header),
    text: content.preview,
    values,
    named: named || Boolean(content.header?.type === 'text' && content.header.name) || content.buttons.some((button) => button.name) || cards.some((card) => card.names),
    footer: '',
    buttons: buttonsOf(content.buttons),
    cards,
    offer: content.offerEndsAt ? { text: '', until: Date.parse(content.offerEndsAt) } : null,
    code: content.code ?? null,
    partial: true,
  };
}

/** What was asked for through the API, in the shape every WhatsApp message of a bot has. */
export function outgoing(content: WhatsAppContent): OutMessage {
  switch (content.type) {
    case 'text':
      return { type: 'text', text: content.text };
    case 'media':
      return { type: 'media', media: content.media, url: content.url, text: content.caption ?? '', filename: content.filename ?? '' };
    case 'buttons':
      return { type: 'buttons', header: headerOf(content.header), text: content.text, footer: content.footer ?? '', options: content.buttons };
    case 'list':
      return { type: 'list', header: content.header ?? '', text: content.text, footer: content.footer ?? '', button: content.button, sections: content.sections.map((section) => ({ title: section.title, rows: section.rows.map((row) => ({ id: row.id, label: row.label, text: row.description })) })) };
    case 'link':
      return { type: 'link', header: headerOf(content.header), text: content.text, footer: content.footer ?? '', label: content.label, url: content.url };
    case 'location':
      return { type: 'location', text: content.text };
    default:
      return templateOf(content);
  }
}

const twice = (buttons: readonly { index: number }[]) => new Set(buttons.map((button) => button.index)).size !== buttons.length;

export function contentProblem(content: WhatsAppContent, now = Date.now()): string | null {
  if (content.type === 'buttons' && new Set(content.buttons.map((button) => button.id)).size !== content.buttons.length) return 'Every button needs its own id.';
  if (content.type === 'list') {
    const rows = content.sections.flatMap((section) => section.rows);
    if (rows.length > 10) return 'A list holds at most 10 rows in all its sections together.';
    if (new Set(rows.map((row) => row.id)).size !== rows.length) return 'Every row needs its own id.';
    if (content.sections.length > 1 && content.sections.some((section) => !section.title)) return 'Every section needs a title when there is more than one.';
  }
  if (content.type !== 'template') return null;
  if (twice(content.buttons) || content.cards?.some((card) => twice(card.buttons))) return 'Give each button of the template once.';
  for (const button of content.buttons) {
    if (button.type !== 'products') continue;
    if (!button.sections?.length) return 'A products button needs its sections.';
    if (button.sections.length > 1 && button.sections.some((section) => !section.title)) return 'Every section needs a title when there is more than one.';
    if (button.sections.flatMap((section) => section.items).length > 30) return 'A products button holds at most 30 products.';
  }
  if (content.offerEndsAt && Date.parse(content.offerEndsAt) <= now) return 'offerEndsAt is in the past.';
  return null;
}

export function windowClosesAt(lastInbound: Date | null): Date | null {
  return lastInbound ? new Date(lastInbound.getTime() + SERVICE_WINDOW_MS) : null;
}
