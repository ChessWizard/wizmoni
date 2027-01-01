import { z } from 'zod';
import type { TemplateCategory } from '../botflow/model';
import type { TemplateQuality, TemplateStatus } from './templates';
import { TEMPLATE_QUALITIES, TEMPLATE_STATUSES, languageCode } from './templates';

export type IncomingKind = 'text' | 'media';

export type WhatsAppReply =
  | { type: 'choice'; id: string; label: string }
  | { type: 'form'; token: string; values: Record<string, unknown> }
  | { type: 'location'; lat: number; lng: number; address: string }
  | { type: 'contact'; name: string; phone: string }
  | { type: 'order'; items: string; total: string; note?: string }
  | { type: 'media'; media: string; id: string; caption: string; name: string; mediaType: string };

export interface AskedProduct {
  id: string;
  title: string;
  price: string;
}

export interface AdOrigin {
  headline: string;
  text: string;
  url: string;
}

export interface WhatsAppIncoming {
  id: string;
  type: string;
  kind: IncomingKind;
  text: string;
  from: string | null;
  waId: string | null;
  userId: string | null;
  name: string;
  username: string | null;
  at: number;
  group: boolean;
  number: string;
  reply?: WhatsAppReply | null;
  quoted?: string;
  product?: AskedProduct;
  ad?: AdOrigin;
}

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'order', 'unsupported']);

function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([name, item]) => (item === null ? [] : [[name, withoutNulls(item)]])));
}

function each<S extends z.ZodType>(schema: S) {
  return z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((items) =>
      items.flatMap((item) => {
        const read = schema.safeParse(item);
        return read.success ? [read.data] : [];
      }),
    );
}

const contactSchema = z.object({
  profile: z.object({ name: z.string().optional(), username: z.string().optional() }).optional(),
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
});

const fileSchema = z.object({ id: z.string().optional(), caption: z.string().optional(), filename: z.string().optional(), mime_type: z.string().optional() });

const messageSchema = z.object({
  id: z.string().min(1),
  type: z.string(),
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  timestamp: z.string().optional(),
  group_id: z.string().optional(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string().optional(), payload: z.string().optional() }).optional(),
  interactive: z
    .object({
      button_reply: z.object({ id: z.string().optional(), title: z.string() }).optional(),
      list_reply: z.object({ id: z.string().optional(), title: z.string() }).optional(),
      nfm_reply: z.object({ name: z.string().optional(), body: z.string().optional(), response_json: z.union([z.string(), z.record(z.string(), z.unknown())]).optional() }).optional(),
      product: z.object({ retailer_id: z.string().optional(), title: z.string().optional(), currency_code: z.string().optional(), price_amount: z.coerce.number().optional(), sale_price_amount: z.coerce.number().optional() }).optional().catch(undefined),
    })
    .optional(),
  location: z.object({ latitude: z.number(), longitude: z.number(), name: z.string().optional(), address: z.string().optional() }).optional().catch(undefined),
  contacts: z
    .array(z.object({ name: z.object({ formatted_name: z.string().optional() }).optional(), phones: z.array(z.object({ phone: z.string().optional(), wa_id: z.string().optional() })).optional() }))
    .optional()
    .catch(undefined),
  order: z
    .object({ text: z.string().optional(), product_items: z.array(z.object({ product_retailer_id: z.string(), quantity: z.coerce.number().optional(), item_price: z.coerce.number().optional(), currency: z.string().optional() })).default([]) })
    .optional()
    .catch(undefined),
  context: z.object({ id: z.string().optional(), referred_product: z.object({ product_retailer_id: z.string().optional() }).optional().catch(undefined) }).optional().catch(undefined),
  referral: z.object({ source_url: z.string().optional(), headline: z.string().optional(), body: z.string().optional() }).optional().catch(undefined),
  image: fileSchema.optional().catch(undefined),
  video: fileSchema.optional().catch(undefined),
  audio: fileSchema.optional().catch(undefined),
  document: fileSchema.optional().catch(undefined),
  sticker: fileSchema.optional().catch(undefined),
  reaction: z.object({ message_id: z.string(), emoji: z.string().optional() }).optional().catch(undefined),
  edit: z.object({ original_message_id: z.string(), message: z.record(z.string(), z.unknown()).default({}) }).optional().catch(undefined),
  revoke: z.object({ original_message_id: z.string() }).optional().catch(undefined),
  system: z.object({ type: z.string().optional(), wa_id: z.string().optional(), user_id: z.string().optional(), previous_user_id: z.string().optional() }).optional().catch(undefined),
});

type ParsedMessage = z.infer<typeof messageSchema>;

const errorSchema = z.object({ code: z.union([z.number(), z.string()]).optional(), title: z.string().optional(), message: z.string().optional(), error_data: z.object({ details: z.string().optional() }).optional().catch(undefined) });

const statusSchema = z.object({ id: z.string().min(1), status: z.string(), timestamp: z.coerce.string().optional(), errors: each(errorSchema) });

const preferenceSchema = z.object({ wa_id: z.string().optional(), user_id: z.string().optional(), category: z.string().optional(), value: z.string(), timestamp: z.coerce.number().optional() });

const valueSchema = z.object({
  metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }),
  contacts: each(contactSchema),
  messages: each(messageSchema),
  statuses: each(statusSchema),
  user_preferences: each(preferenceSchema),
  errors: each(errorSchema),
});
type ParsedValue = z.infer<typeof valueSchema>;

export interface NumberMatch {
  via: 'meta' | 'gateway';
  phoneNumberId: string;
  phone: string;
}

export const DELIVERY_STATES = ['sent', 'delivered', 'read', 'failed'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export interface WhatsAppDelivery {
  id: string;
  state: DeliveryState;
  at: number;
  error: string | null;
}

const DELIVERY_RANK: Record<DeliveryState, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

export function isDeliveryState(value: unknown): value is DeliveryState {
  return typeof value === 'string' && (DELIVERY_STATES as readonly string[]).includes(value);
}

export function deliveryAdvances(current: unknown, next: DeliveryState): boolean {
  return !isDeliveryState(current) || DELIVERY_RANK[next] > DELIVERY_RANK[current];
}

function matches(metadata: { phone_number_id: string; display_phone_number?: string }, number: string | NumberMatch): boolean {
  if (typeof number === 'string') return metadata.phone_number_id === number;
  if (number.via === 'gateway') return Boolean(number.phone) && (metadata.display_phone_number ?? '').replace(/\D/g, '') === number.phone;
  return metadata.phone_number_id === number.phoneNumberId;
}

interface Change {
  account: string;
  field: string;
  value: unknown;
}

function changesOf(payload: unknown): Change[] {
  const parsed = payloadSchema.safeParse(withoutNulls(payload));
  if (!parsed.success || parsed.data.object !== 'whatsapp_business_account') return [];
  return parsed.data.entry.flatMap((entry) => entry.changes.map((change) => ({ account: entry.id, field: change.field, value: change.value })));
}

const NUMBER_FIELDS = new Set(['messages', 'user_preferences']);

function changesFor(payload: unknown, number: string | NumberMatch): (ParsedValue & { account: string })[] {
  return changesOf(payload).flatMap(({ account, field, value }) => {
    if (!NUMBER_FIELDS.has(field)) return [];
    const read = valueSchema.safeParse(value);
    return read.success && matches(read.data.metadata, number) ? [{ ...read.data, account }] : [];
  });
}

function failureOf(errors: readonly z.infer<typeof errorSchema>[]): string | null {
  const [error] = errors;
  if (!error) return null;
  const head = [error.code !== undefined ? `#${error.code}` : '', error.title ?? error.message ?? ''].filter(Boolean).join(' ');
  const details = error.error_data?.details;
  return (details && details !== head ? `${head}: ${details}` : head).slice(0, 400) || null;
}

export function deliveryUpdates(payload: unknown, number: string | NumberMatch): WhatsAppDelivery[] {
  const out: WhatsAppDelivery[] = [];
  for (const value of changesFor(payload, number)) {
    for (const status of value.statuses) {
      if (isDeliveryState(status.status)) out.push({ id: status.id, state: status.status, at: timeOf(status.timestamp), error: status.status === 'failed' ? failureOf(status.errors) : null });
    }
  }
  return out;
}

const payloadSchema = z.object({
  object: z.string(),
  entry: each(z.object({ id: z.coerce.string().default(''), changes: each(z.object({ field: z.string(), value: z.unknown() })) })),
});

function timeOf(value: unknown): number {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
}

function textOf(message: z.infer<typeof messageSchema>): string {
  if (message.type === 'text') return message.text?.body ?? '';
  if (message.type === 'button') return message.button?.text ?? message.button?.payload ?? '';
  if (message.type === 'interactive') return message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ?? '';
  return '';
}

function formReply(value: { response_json?: string | Record<string, unknown> }): WhatsAppReply | null {
  let values: unknown = value.response_json;
  if (typeof values === 'string') {
    try {
      values = JSON.parse(values);
    } catch {
      return null;
    }
  }
  if (!values || typeof values !== 'object' || Array.isArray(values)) return null;
  const answers = values as Record<string, unknown>;
  return { type: 'form', token: typeof answers.flow_token === 'string' ? answers.flow_token : '', values: answers };
}

function replyOf(message: ParsedMessage): WhatsAppReply | null {
  if (message.type === 'button' && message.button) {
    const label = message.button.text ?? message.button.payload ?? '';
    return { type: 'choice', id: message.button.payload ?? '', label };
  }
  if (message.type === 'interactive' && message.interactive) {
    const { button_reply: button, list_reply: row, nfm_reply: form } = message.interactive;
    if (form) return formReply(form);
    const picked = button ?? row;
    return picked ? { type: 'choice', id: picked.id ?? '', label: picked.title } : null;
  }
  if (message.type === 'location' && message.location) {
    const { latitude, longitude, name, address } = message.location;
    return { type: 'location', lat: latitude, lng: longitude, address: [name, address].filter(Boolean).join(', ') };
  }
  if (message.type === 'contacts' && message.contacts?.length) {
    const [contact] = message.contacts;
    const phone = contact.phones?.[0];
    return { type: 'contact', name: contact.name?.formatted_name?.trim() ?? '', phone: phone?.phone?.trim() || (phone?.wa_id ? `+${phone.wa_id}` : '') };
  }
  if (message.type === 'order' && message.order) {
    const items = message.order.product_items;
    const currencies = new Set(items.map((item) => item.currency ?? ''));
    const sum = items.reduce((total, item) => total + (item.item_price ?? 0) * (item.quantity ?? 1), 0);
    return { type: 'order', items: items.map((item) => `${item.quantity ?? 1} × ${item.product_retailer_id}`).join(', '), total: currencies.size === 1 && sum > 0 ? `${Math.round(sum * 100) / 100} ${[...currencies][0]}`.trim() : '', ...(message.order.text?.trim() ? { note: message.order.text.trim() } : {}) };
  }
  const file = message.type === 'image' || message.type === 'video' || message.type === 'audio' || message.type === 'document' || message.type === 'sticker' ? message[message.type] : undefined;
  return file ? { type: 'media', media: message.type, id: file.id ?? '', caption: file.caption?.trim() ?? '', name: file.filename?.trim() ?? '', mediaType: file.mime_type?.trim() ?? '' } : null;
}

const PRODUCT_PRICE_UNIT = 1_000;

function productOf(message: ParsedMessage): AskedProduct | null {
  const shown = message.interactive?.product;
  if (shown) {
    const amount = shown.sale_price_amount ?? shown.price_amount;
    return { id: shown.retailer_id ?? '', title: shown.title?.trim() ?? '', price: amount === undefined ? '' : `${amount / PRODUCT_PRICE_UNIT} ${shown.currency_code ?? ''}`.trim() };
  }
  const id = message.context?.referred_product?.product_retailer_id;
  return id ? { id, title: '', price: '' } : null;
}

function adOf({ referral }: ParsedMessage): AdOrigin | null {
  const ad = { headline: referral?.headline?.trim() ?? '', text: referral?.body?.trim() ?? '', url: referral?.source_url?.trim() ?? '' };
  return ad.headline || ad.text || ad.url ? ad : null;
}

export function incomingMessages(payload: unknown, number: string | NumberMatch): WhatsAppIncoming[] {
  const out: WhatsAppIncoming[] = [];
  for (const value of changesFor(payload, number)) {
    const { contacts } = value;
    for (const message of value.messages) {
      const text = textOf(message).trim();
      const reply = replyOf(message);
      const product = productOf(message);
      const ad = adOf(message);
      const kind: IncomingKind | null = text ? 'text' : MEDIA_TYPES.has(message.type) || reply?.type === 'form' || (message.type === 'interactive' && product) ? 'media' : null;
      if (!kind) continue;
      const contact = contacts.find((item) => (message.from_user_id && item.user_id === message.from_user_id) || (message.from && item.wa_id === message.from)) ?? (contacts.length === 1 ? contacts[0] : null);
      out.push({
        id: message.id,
        type: message.type,
        kind,
        text,
        from: message.from ?? null,
        waId: contact?.wa_id ?? null,
        userId: message.from_user_id ?? contact?.user_id ?? null,
        name: contact?.profile?.name?.trim() ?? '',
        username: contact?.profile?.username?.trim() || null,
        at: timeOf(message.timestamp),
        group: Boolean(message.group_id),
        number: value.metadata.phone_number_id,
        ...(reply ? { reply } : {}),
        ...(message.context?.id ? { quoted: message.context.id } : {}),
        ...(product ? { product } : {}),
        ...(ad ? { ad } : {}),
      });
    }
  }
  return out;
}

export interface MessageReaction {
  id: string;
  emoji: string;
}

export interface MessageChange {
  id: string;
  text: string | null;
}

export interface ContactMove {
  from: string[];
  phone: string | null;
  userId: string | null;
  at: number;
}

export interface MarketingChoice {
  keys: string[];
  stopped: boolean;
  at: number;
}

export interface TemplateNews {
  account: string;
  name: string;
  language: string;
  status?: TemplateStatus;
  quality?: TemplateQuality;
  category?: TemplateCategory;
  reason?: string;
}

export interface WhatsAppNews {
  account: string;
  reactions: MessageReaction[];
  changes: MessageChange[];
  moves: ContactMove[];
  choices: MarketingChoice[];
  templates: TemplateNews[];
  errors: { code: string; text: string }[];
}

const templateSchema = z.object({
  event: z.string().optional(),
  message_template_name: z.string().min(1),
  message_template_language: z.string().min(1),
  reason: z.string().optional(),
  new_quality_score: z.string().optional(),
  new_category: z.string().optional(),
});

function templateNews({ account, field, value }: Change): TemplateNews[] {
  const read = templateSchema.safeParse(value);
  if (!read.success) return [];
  const { event = '', message_template_name: name, message_template_language: language, reason = '', new_quality_score: score = '', new_category: category = '' } = read.data;
  const news: TemplateNews = { account, name, language: languageCode(language) };
  if (field === 'message_template_status_update') {
    const status = event.toUpperCase() === 'REINSTATED' ? 'APPROVED' : event.toUpperCase();
    return [{ ...news, ...((TEMPLATE_STATUSES as readonly string[]).includes(status) ? { status: status as TemplateStatus, reason: reason === 'NONE' ? '' : reason } : {}) }];
  }
  if (field === 'message_template_quality_update') {
    const quality = score.toLowerCase();
    return [{ ...news, quality: (TEMPLATE_QUALITIES as readonly string[]).includes(quality) ? (quality as TemplateQuality) : 'unknown' }];
  }
  if (field !== 'template_category_update') return [];
  const wanted = category.toLowerCase();
  return [{ ...news, ...(wanted === 'utility' || wanted === 'marketing' || wanted === 'authentication' ? { category: wanted } : {}) }];
}

function editedText(message: Record<string, unknown>): string | null {
  const type = typeof message.type === 'string' ? message.type : '';
  const part = message[type];
  if (!part || typeof part !== 'object') return null;
  const { body, caption } = part as { body?: unknown; caption?: unknown };
  const text = type === 'text' ? body : caption;
  return typeof text === 'string' ? text.trim() : type === 'text' ? null : '';
}

export function whatsappNews(payload: unknown, number: string | NumberMatch): WhatsAppNews {
  const news: WhatsAppNews = { account: '', reactions: [], changes: [], moves: [], choices: [], templates: changesOf(payload).flatMap(templateNews), errors: [] };
  for (const value of changesFor(payload, number)) {
    news.account ||= value.account;
    for (const message of value.messages) {
      if (message.type === 'reaction' && message.reaction) news.reactions.push({ id: message.reaction.message_id, emoji: message.reaction.emoji ?? '' });
      if (message.type === 'revoke' && message.revoke) news.changes.push({ id: message.revoke.original_message_id, text: null });
      if (message.type === 'edit' && message.edit) {
        const text = editedText(message.edit.message);
        if (text !== null) news.changes.push({ id: message.edit.original_message_id, text });
      }
      if (message.type === 'system' && message.system && (message.system.wa_id || message.system.user_id)) {
        const from = [message.system.previous_user_id, message.from].filter((key): key is string => Boolean(key));
        if (from.length) news.moves.push({ from, phone: message.system.wa_id ?? null, userId: message.system.user_id ?? null, at: timeOf(message.timestamp) });
      }
    }
    for (const choice of value.user_preferences) {
      const keys = [choice.user_id, choice.wa_id].filter((key): key is string => Boolean(key));
      if (choice.category === 'marketing_messages' && keys.length && (choice.value === 'stop' || choice.value === 'resume')) news.choices.push({ keys, stopped: choice.value === 'stop', at: timeOf(choice.timestamp) });
    }
    for (const error of value.errors) news.errors.push({ code: String(error.code ?? ''), text: failureOf([error]) ?? '' });
  }
  return news;
}

export function contactKeyOf(message: Pick<WhatsAppIncoming, 'userId' | 'from' | 'waId'>): string {
  return message.userId ?? message.from ?? message.waId ?? '';
}

export function contactLabel(message: Pick<WhatsAppIncoming, 'name' | 'username' | 'from' | 'waId' | 'userId'>): string {
  if (message.name) return message.name;
  if (message.username) return `@${message.username}`;
  const phone = message.from ?? message.waId;
  return phone ? `+${phone.replace(/\D/g, '')}` : (message.userId ?? '');
}
