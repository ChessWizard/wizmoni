import { WA } from './model';
import { clip, oneLine, urlTail } from './text';

export interface OutHeader {
  kind: 'text' | 'image' | 'video' | 'document';
  text: string;
  url: string;
  filename: string;
}

export interface OutOption {
  id: string;
  label: string;
}

export interface OutRow extends OutOption {
  text: string;
}

export interface OutCard {
  title: string;
  video: boolean;
  url: string;
  text: string;
  values: string[];
  names?: string[];
  options: OutOption[];
  link: { label: string; url: string; value: string | null; before?: string; name?: string } | null;
  buttons?: OutTemplateButton[];
}

export interface OutAddress {
  url: string;
  value: string | null;
  before: string;
  name: string;
}

export interface OutValue {
  name: string;
  value: string;
}

export type OutTemplateButton =
  | { type: 'reply'; label: string; id: string }
  | { type: 'link'; label: string; url: string; name: string; value: string | null; before?: string; own?: OutAddress }
  | { type: 'copy'; label: string; value: string }
  | { type: 'phone'; label: string; phone: string }
  | { type: 'form'; label: string; token: string }
  | { type: 'catalog'; label: string; item: string }
  | { type: 'products'; label: string; item: string; sections: { title: string; items: string[] }[] }
  | { type: 'contact' | 'call' | 'other'; label: string };

export const TEMPLATE_GAPS = ['header', 'body', 'link', 'copy', 'card', 'media', 'cardMedia', 'code', 'place', 'product', 'products'] as const;
export type TemplateGapPart = (typeof TEMPLATE_GAPS)[number];

export interface TemplateGap {
  part: TemplateGapPart;
  name: string;
}

export interface OutTemplate {
  type: 'template';
  name: string;
  language: string;
  category: 'utility' | 'marketing' | 'authentication';
  header: OutHeader | null;
  headerValues: OutValue[];
  place?: { lat: string; lng: string; name: string; address: string } | null;
  product?: { catalog: string; item: string } | null;
  text: string;
  values: OutValue[];
  spots?: number[];
  frame?: string;
  gaps?: TemplateGap[];
  partial?: boolean;
  named: boolean;
  footer: string;
  buttons: OutTemplateButton[];
  cards: OutCard[];
  offer: { text: string; until: number | null } | null;
  code: string | null;
}

export type OutMessage =
  | { type: 'text'; text: string }
  | { type: 'media'; media: 'image' | 'video' | 'document' | 'audio'; url: string; text: string; filename: string }
  | { type: 'buttons'; header: OutHeader | null; text: string; footer: string; options: OutOption[] }
  | { type: 'list'; header: string; text: string; footer: string; button: string; sections: { title: string; rows: OutRow[] }[] }
  | { type: 'link'; header: OutHeader | null; text: string; footer: string; label: string; url: string }
  | { type: 'cards'; text: string; cards: OutCard[] }
  | { type: 'location'; text: string }
  | { type: 'form'; header: OutHeader | null; text: string; footer: string; button: string; formId: string; draft: boolean; screen: string; token: string }
  | { type: 'products'; view: 'one' | 'list' | 'catalog'; header: string; text: string; footer: string; catalog: string; sections: { title: string; items: string[] }[] }
  | OutTemplate;

export type OutType = OutMessage['type'];

export type Payload = { type: string } & Record<string, unknown>;

function mediaObject(kind: 'image' | 'video' | 'document', url: string, filename: string): Record<string, unknown> {
  return { type: kind, [kind]: { link: url, ...(kind === 'document' && filename ? { filename } : {}) } };
}

function headerObject(header: OutHeader | null): { header?: Record<string, unknown> } {
  if (!header) return {};
  if (header.kind === 'text') return header.text ? { header: { type: 'text', text: clip(header.text, WA.header) } } : {};
  return { header: mediaObject(header.kind, header.url, header.filename) };
}

function footerObject(footer: string): { footer?: { text: string } } {
  return footer ? { footer: { text: clip(footer, WA.footer) } } : {};
}

function reply(option: OutOption, max: number = WA.button) {
  return { id: option.id, title: clip(option.label, max) };
}

function parameter(value: string): string {
  return oneLine(value) || '-';
}

function nameOf(name: string, named: boolean): { parameter_name?: string } {
  return named && name && !/^\d+$/.test(name) ? { parameter_name: name } : {};
}

function textParameters(values: readonly OutValue[], named: boolean) {
  return values.map((item) => ({ type: 'text', ...nameOf(item.name, named), text: parameter(item.value) }));
}

function urlParameter(value: string, before = ''): string {
  return urlTail(value, before) || '-';
}

export function cardButtons(card: OutCard): OutTemplateButton[] {
  if (card.buttons) return card.buttons;
  const replies = card.options.map((option): OutTemplateButton => ({ type: 'reply', label: option.label, id: option.id }));
  return card.link ? [...replies, { type: 'link', label: card.link.label, url: card.link.url, name: card.link.name ?? '', value: card.link.value, before: card.link.before }] : replies;
}

function productSections(sections: readonly { title: string; items: readonly string[] }[]) {
  return sections.map((section) => ({ ...(section.title ? { title: clip(section.title, WA.sectionTitle) } : {}), product_items: section.items.map((item) => ({ product_retailer_id: item })) }));
}

function placeNumberOf(value: string): number | string {
  const number = Number(value.trim().replace(',', '.'));
  return value.trim() && Number.isFinite(number) ? number : value.trim();
}

function headerComponents(out: OutTemplate): object[] {
  if (out.place) return [{ type: 'header', parameters: [{ type: 'location', location: { latitude: placeNumberOf(out.place.lat), longitude: placeNumberOf(out.place.lng), ...(out.place.name ? { name: out.place.name } : {}), ...(out.place.address ? { address: out.place.address } : {}) } }] }];
  if (out.product) return [{ type: 'header', parameters: [{ type: 'product', product: { product_retailer_id: out.product.item, catalog_id: out.product.catalog } }] }];
  if (!out.header) return [];
  if (out.header.kind !== 'text') return [{ type: 'header', parameters: [mediaObject(out.header.kind, out.header.url, out.header.filename)] }];
  return out.headerValues.length ? [{ type: 'header', parameters: textParameters(out.headerValues, out.named) }] : [];
}

function buttonComponent(button: OutTemplateButton, index: string, named: boolean, offer: boolean): object[] {
  const made = (sub_type: string, parameter: object) => [{ type: 'button', sub_type, index, parameters: [parameter] }];
  switch (button.type) {
    case 'reply':
      return button.id ? made('quick_reply', { type: 'payload', payload: button.id }) : [];
    case 'link':
      return button.value === null ? [] : made('url', { type: 'text', ...nameOf(button.name, named), text: urlParameter(button.value, button.before) });
    case 'copy':
      return made('copy_code', { type: 'coupon_code', coupon_code: parameter(button.value).slice(0, offer ? WA.offerCode : WA.copyCode) });
    case 'form':
      return made('flow', { type: 'action', action: { flow_token: button.token || 'unused' } });
    case 'catalog':
      return button.item ? made('CATALOG', { type: 'action', action: { thumbnail_product_retailer_id: button.item } }) : [];
    case 'products':
      return made('mpm', { type: 'action', action: { thumbnail_product_retailer_id: button.item || (button.sections[0]?.items[0] ?? ''), sections: productSections(button.sections) } });
    default:
      return [];
  }
}

function templateComponents(out: OutTemplate): object[] {
  const components: object[] = [...headerComponents(out)];
  if (out.offer?.until) components.push({ type: 'limited_time_offer', parameters: [{ type: 'limited_time_offer', limited_time_offer: { expiration_time_ms: out.offer.until } }] });
  if (out.code !== null) {
    const code = parameter(out.code).slice(0, WA.loginCode);
    components.push({ type: 'body', parameters: [{ type: 'text', text: code }] });
    components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] });
    return components;
  }
  if (out.values.length) components.push({ type: 'body', parameters: textParameters(out.values, out.named) });
  out.buttons.forEach((button, at) => components.push(...buttonComponent(button, String(at), out.named, Boolean(out.offer))));
  if (out.cards.length)
    components.push({
      type: 'carousel',
      cards: out.cards.map((card, at) => ({
        card_index: at,
        components: [
          { type: 'header', parameters: [mediaObject(card.video ? 'video' : 'image', card.url, '')] },
          ...(card.values.length ? [{ type: 'body', parameters: textParameters(card.values.map((value, index) => ({ name: card.names?.[index] ?? '', value })), Boolean(card.names)) }] : []),
          ...cardButtons(card).flatMap((button, index) => buttonComponent(button, String(index), Boolean(card.names), false)),
        ],
      })),
    });
  return components;
}

export function payloadOf(out: OutMessage): Payload {
  if (out.type === 'text') return { type: 'text', text: { body: out.text, preview_url: false } };
  if (out.type === 'media') {
    const caption = out.text && out.media !== 'audio' ? { caption: clip(out.text, WA.caption) } : {};
    return { type: out.media, [out.media]: { link: out.url, ...caption, ...(out.media === 'document' && out.filename ? { filename: out.filename } : {}) } };
  }
  if (out.type === 'template') {
    const components = templateComponents(out);
    return { type: 'template', template: { name: out.name, language: { code: out.language }, ...(components.length ? { components } : {}) } };
  }
  const interactive = (): Record<string, unknown> => {
    switch (out.type) {
      case 'buttons':
        return {
          type: 'button',
          ...headerObject(out.header),
          body: { text: clip(out.text, WA.body) },
          ...footerObject(out.footer),
          action: { buttons: out.options.slice(0, WA.buttons).map((option) => ({ type: 'reply', reply: reply(option) })) },
        };
      case 'list':
        return {
          type: 'list',
          ...(out.header ? { header: { type: 'text', text: clip(out.header, WA.header) } } : {}),
          body: { text: clip(out.text, WA.text) },
          ...footerObject(out.footer),
          action: {
            button: clip(out.button, WA.button),
            sections: out.sections.map((section) => ({
              ...(section.title ? { title: clip(section.title, WA.sectionTitle) } : {}),
              rows: section.rows.map((row) => ({ ...reply(row, WA.rowTitle), ...(row.text ? { description: clip(row.text, WA.rowText) } : {}) })),
            })),
          },
        };
      case 'link':
        return {
          type: 'cta_url',
          ...headerObject(out.header),
          body: { text: clip(out.text, WA.body) },
          ...footerObject(out.footer),
          action: { name: 'cta_url', parameters: { display_text: clip(out.label, WA.button), url: out.url } },
        };
      case 'cards':
        return {
          type: 'carousel',
          body: { text: clip(out.text, WA.body) },
          action: {
            cards: out.cards.map((card, index) => ({
              card_index: index,
              type: 'cta_url',
              header: mediaObject(card.video ? 'video' : 'image', card.url, ''),
              ...(card.text ? { body: { text: clip(card.text, WA.cardText) } } : {}),
              action: card.link
                ? { name: 'cta_url', parameters: { display_text: clip(card.link.label, WA.button), url: card.link.url } }
                : { buttons: card.options.map((option) => ({ type: 'quick_reply', quick_reply: reply(option) })) },
            })),
          },
        };
      case 'location':
        return { type: 'location_request_message', body: { text: clip(out.text, WA.body) }, action: { name: 'send_location' } };
      case 'form':
        return {
          type: 'flow',
          ...headerObject(out.header),
          body: { text: clip(out.text, WA.body) },
          ...footerObject(out.footer),
          action: {
            name: 'flow',
            parameters: {
              flow_message_version: '3',
              flow_id: out.formId,
              flow_cta: clip(out.button, WA.formButton),
              flow_token: out.token,
              ...(out.draft ? { mode: 'draft' } : {}),
              flow_action: 'navigate',
              ...(out.screen ? { flow_action_payload: { screen: out.screen } } : {}),
            },
          },
        };
      default: {
        const body = out.text ? { body: { text: clip(out.text, WA.body) } } : {};
        const first = out.sections[0]?.items[0] ?? '';
        if (out.view === 'one') return { type: 'product', ...body, ...footerObject(out.footer), action: { catalog_id: out.catalog, product_retailer_id: first } };
        if (out.view === 'catalog') return { type: 'catalog_message', ...body, ...footerObject(out.footer), action: { name: 'catalog_message', ...(first ? { parameters: { thumbnail_product_retailer_id: first } } : {}) } };
        return {
          type: 'product_list',
          header: { type: 'text', text: clip(out.header, WA.header) },
          ...body,
          ...footerObject(out.footer),
          action: {
            catalog_id: out.catalog,
            sections: productSections(out.sections),
          },
        };
      }
    }
  };
  return { type: 'interactive', interactive: interactive() };
}

export function transcriptOf(out: OutMessage): string {
  if (out.type === 'text') return out.text;
  if (out.type === 'media') return out.text || `[${out.media}]`;
  if (out.type === 'template') {
    const header = out.header?.kind === 'text' ? out.header.text : '';
    return [header ? `*${header}*` : '', out.offer?.text ?? '', out.text].filter(Boolean).join('\n') || `[${out.name}]`;
  }
  if (out.type === 'link') return [out.text, out.url].filter(Boolean).join('\n');
  if (out.type === 'products') return out.text || '[products]';
  return out.text;
}

export function simplerOf(out: OutMessage): OutMessage | null {
  switch (out.type) {
    case 'buttons':
      if (out.header && out.header.kind !== 'text') return { ...out, header: null };
      return null;
    case 'link':
      return { type: 'text', text: [out.text, `${out.label}: ${out.url}`].filter(Boolean).join('\n\n') };
    case 'cards': {
      if (out.cards.some((card) => card.link)) return { type: 'text', text: [out.text, ...out.cards.map((card) => [card.title || card.text, card.link ? `${card.link.label}: ${card.link.url}` : ''].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n') };
      const rows = out.cards.flatMap((card) => card.options.map((option) => ({ id: option.id, label: card.options.length > 1 ? option.label : card.title || option.label, text: card.options.length > 1 ? card.title : oneLine(card.text) })));
      if (!rows.length || rows.length > WA.rows) return null;
      const button = out.cards[0]?.options[0]?.label ?? '';
      return { type: 'list', header: '', text: out.text, footer: '', button, sections: [{ title: '', rows }] };
    }
    case 'location':
    case 'products':
      return out.text ? { type: 'text', text: out.text } : null;
    case 'media':
      return out.media === 'audio' || !out.url ? null : { type: 'text', text: [out.text, out.url].filter(Boolean).join('\n') };
    default:
      return null;
  }
}

export interface OutSummary {
  type: OutType;
  header?: { kind: string; url?: string; text?: string };
  footer?: string;
  button?: string;
  options?: string[];
  cards?: { title: string; text: string; url: string; options: string[] }[];
  template?: string;
}

export function summaryOf(out: OutMessage): OutSummary {
  const header = 'header' in out && out.header && typeof out.header === 'object' ? { header: { kind: out.header.kind, ...(out.header.url ? { url: out.header.url } : {}), ...(out.header.text ? { text: out.header.text } : {}) } } : {};
  const footer = 'footer' in out && out.footer ? { footer: out.footer } : {};
  if (out.type === 'media') return { type: out.type, header: { kind: out.media, url: out.url } };
  if (out.type === 'buttons') return { type: out.type, ...header, ...footer, options: out.options.map((option) => option.label) };
  if (out.type === 'list') return { type: out.type, ...footer, button: out.button, options: out.sections.flatMap((section) => section.rows.map((row) => row.label)) };
  if (out.type === 'link') return { type: out.type, ...header, ...footer, button: out.label };
  if (out.type === 'form') return { type: out.type, ...header, ...footer, button: out.button };
  if (out.type === 'cards') return { type: out.type, cards: out.cards.map((card) => ({ title: card.title, text: card.text, url: card.url, options: card.link ? [card.link.label] : card.options.map((option) => option.label) })) };
  if (out.type === 'template')
    return {
      type: out.type,
      template: out.name,
      ...header,
      ...footer,
      options: out.buttons.map((button) => button.label),
      ...(out.cards.length ? { cards: out.cards.map((card) => ({ title: card.title, text: card.text, url: card.url, options: [...card.options.map((option) => option.label), ...(card.link ? [card.link.label] : [])] })) } : {}),
    };
  return { type: out.type, ...footer };
}
