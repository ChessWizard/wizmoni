import type { FormField } from '../botflow/model';
import { clip, plainValue } from '../botflow/text';
import type { WhatsAppIncoming } from './events';

export const SAID_KEYS = ['location', 'contact', 'order', 'orderTotal', 'form', 'product', 'unsupported', 'yes', 'no'] as const;
export type SaidKey = (typeof SAID_KEYS)[number];
export type Say = (key: SaidKey, params?: Record<string, string>) => string;
export type AnsweredField = Pick<FormField, 'id' | 'label' | 'type' | 'options'>;

const SAID_MAX = 4_000;
const QUOTE_MAX = 600;

function answerText(value: unknown, field: AnsweredField | undefined, say: Say): string {
  if (field?.type === 'consent' || typeof value === 'boolean') return say(value === true || value === 'true' ? 'yes' : 'no');
  const labelOf = (item: unknown) => field?.options.find((option) => option.id === plainValue(item))?.label ?? plainValue(item);
  return Array.isArray(value) ? value.map(labelOf).join(', ') : labelOf(value);
}

function formLines(values: Record<string, unknown>, fields: readonly AnsweredField[], say: Say): string[] {
  return Object.entries(values).flatMap(([name, value]) => {
    if (name === 'flow_token') return [];
    const field = fields.find((item) => item.id === name);
    const text = answerText(value, field, say).trim();
    return text ? [`${field?.label.trim() || name}: ${text}`] : [];
  });
}

export function saidText(message: Pick<WhatsAppIncoming, 'reply' | 'product' | 'type'>, say: Say, fields: readonly AnsweredField[] = []): string | null {
  const { reply, product } = message;
  if (reply?.type === 'location') return say('location', { place: [reply.address, `(${reply.lat}, ${reply.lng})`].filter(Boolean).join(' ') });
  if (reply?.type === 'contact') return say('contact', { person: [reply.name, reply.phone].filter(Boolean).join(', ') || '—' });
  if (reply?.type === 'order') return clip([say('order', { items: reply.items || '—' }), reply.total ? say('orderTotal', { total: reply.total }) : '', reply.note ?? ''].filter(Boolean).join('\n'), SAID_MAX);
  if (reply?.type === 'form') return clip([say('form'), ...formLines(reply.values, fields, say).map((line) => `- ${line}`)].join('\n'), SAID_MAX);
  if (message.type === 'interactive' && product) return say('product', { product: [product.title || product.id, product.price].filter(Boolean).join(', ') });
  return null;
}

export interface Quoted {
  role: string;
  text: string;
}

export function aboutLines(message: Pick<WhatsAppIncoming, 'type' | 'product' | 'ad'>, quoted: Quoted | null): string[] {
  const { product, ad } = message;
  const quote = (text: string) => `"${clip(text.replace(/\s+/g, ' ').trim(), QUOTE_MAX)}"`;
  const lines: string[] = [];
  if (quoted?.text.trim()) lines.push(`The person is replying to this earlier message of ${quoted.role === 'user' ? 'their own' : 'yours'}: ${quote(quoted.text)}`);
  if (product && message.type !== 'interactive') lines.push(`The person is asking about this product of the catalog: ${quote([product.title, product.id].filter(Boolean).join(', '))}`);
  if (ad) lines.push(`The person came here from this ad: ${quote([ad.headline, ad.text].filter(Boolean).join(': ') || ad.url)}`);
  return lines;
}
