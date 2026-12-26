import { z } from 'zod';

export type IncomingKind = 'text' | 'media';

export type WhatsAppReply =
  | { type: 'choice'; id: string; label: string }
  | { type: 'form'; token: string; values: Record<string, unknown> }
  | { type: 'location'; lat: number; lng: number; address: string }
  | { type: 'contact'; name: string; phone: string }
  | { type: 'order'; items: string; total: string }
  | { type: 'media'; media: string; id: string; caption: string; name: string; mediaType: string };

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
}

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'order', 'unsupported']);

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
    })
    .optional(),
  location: z.object({ latitude: z.number(), longitude: z.number(), name: z.string().optional(), address: z.string().optional() }).optional().catch(undefined),
  contacts: z
    .array(z.object({ name: z.object({ formatted_name: z.string().optional() }).optional(), phones: z.array(z.object({ phone: z.string().optional(), wa_id: z.string().optional() })).optional() }))
    .optional()
    .catch(undefined),
  order: z
    .object({ product_items: z.array(z.object({ product_retailer_id: z.string(), quantity: z.coerce.number().optional(), item_price: z.coerce.number().optional(), currency: z.string().optional() })).default([]) })
    .optional()
    .catch(undefined),
  image: fileSchema.optional().catch(undefined),
  video: fileSchema.optional().catch(undefined),
  audio: fileSchema.optional().catch(undefined),
  document: fileSchema.optional().catch(undefined),
  sticker: fileSchema.optional().catch(undefined),
});

type ParsedMessage = z.infer<typeof messageSchema>;

const statusSchema = z.object({
  id: z.string().min(1),
  status: z.string(),
  timestamp: z.string().optional(),
  recipient_id: z.string().optional(),
  errors: z.array(z.object({ code: z.union([z.number(), z.string()]).optional(), title: z.string().optional(), message: z.string().optional(), error_data: z.object({ details: z.string().optional() }).optional() })).optional(),
});

const valueSchema = z.object({
  metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }),
  contacts: z.array(contactSchema).optional(),
  messages: z.array(messageSchema).optional(),
  statuses: z.array(statusSchema).optional(),
});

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

function changesFor(payload: unknown, number: string | NumberMatch): z.infer<typeof valueSchema>[] {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.object !== 'whatsapp_business_account') return [];
  const out: z.infer<typeof valueSchema>[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const value = valueSchema.safeParse(change.value);
      if (value.success && matches(value.data.metadata, number)) out.push(value.data);
    }
  }
  return out;
}

function failureOf(status: z.infer<typeof statusSchema>): string | null {
  const error = status.errors?.[0];
  if (!error) return null;
  const head = [error.code !== undefined ? `#${error.code}` : '', error.title ?? error.message ?? ''].filter(Boolean).join(' ');
  const details = error.error_data?.details;
  return (details && details !== head ? `${head}: ${details}` : head).slice(0, 400) || null;
}

export function deliveryUpdates(payload: unknown, number: string | NumberMatch): WhatsAppDelivery[] {
  const out: WhatsAppDelivery[] = [];
  for (const value of changesFor(payload, number)) {
    for (const status of value.statuses ?? []) {
      if (!isDeliveryState(status.status)) continue;
      const seconds = Number(status.timestamp);
      out.push({ id: status.id, state: status.status, at: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now(), error: status.status === 'failed' ? failureOf(status) : null });
    }
  }
  return out;
}

const payloadSchema = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.unknown() })).default([]) })).default([]),
});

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
    return { type: 'order', items: items.map((item) => `${item.quantity ?? 1} × ${item.product_retailer_id}`).join(', '), total: currencies.size === 1 && sum > 0 ? `${Math.round(sum * 100) / 100} ${[...currencies][0]}`.trim() : '' };
  }
  const file = message.type === 'image' || message.type === 'video' || message.type === 'audio' || message.type === 'document' || message.type === 'sticker' ? message[message.type] : undefined;
  return file ? { type: 'media', media: message.type, id: file.id ?? '', caption: file.caption?.trim() ?? '', name: file.filename?.trim() ?? '', mediaType: file.mime_type?.trim() ?? '' } : null;
}

export function incomingMessages(payload: unknown, number: string | NumberMatch): WhatsAppIncoming[] {
  const out: WhatsAppIncoming[] = [];
  for (const value of changesFor(payload, number)) {
    const contacts = value.contacts ?? [];
    for (const message of value.messages ?? []) {
      const text = textOf(message).trim();
      const reply = replyOf(message);
      const kind: IncomingKind | null = text ? 'text' : MEDIA_TYPES.has(message.type) || reply?.type === 'form' ? 'media' : null;
      if (!kind) continue;
      const contact = contacts.find((item) => (message.from_user_id && item.user_id === message.from_user_id) || (message.from && item.wa_id === message.from)) ?? (contacts.length === 1 ? contacts[0] : null);
      const seconds = Number(message.timestamp);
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
        at: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now(),
        group: Boolean(message.group_id),
        number: value.metadata.phone_number_id,
        ...(reply ? { reply } : {}),
      });
    }
  }
  return out;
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
