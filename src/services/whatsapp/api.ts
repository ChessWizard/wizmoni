import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readCapped } from '@/services/ingest/body';

const BASE = 'https://graph.facebook.com/';
const TIMEOUT_MS = 15_000;
const FILE_TIMEOUT_MS = 30_000;

export interface MetaFailure {
  code: string;
  text: string;
  details: string;
}

const DETAIL_MAX = 700;

export class WhatsAppError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    readonly meta: MetaFailure | null = null,
  ) {
    super(message);
    this.name = 'WhatsAppError';
  }

  get reason(): string {
    return this.meta?.code || this.code;
  }

  get detail(): string {
    const failure = this.meta ?? (/^\d+$/.test(this.code) ? { code: this.code, text: this.message, details: '' } : null);
    if (!failure?.code) return this.message;
    const said = metaDetail(failure);
    return failure.code === this.code ? said : `${this.message} (${said})`;
  }
}

export function metaDetail({ code, text, details }: MetaFailure): string {
  const prefix = `(#${code})`;
  const head = `#${code} ${text.startsWith(prefix) ? text.slice(prefix.length).trim() : text}`.trim();
  return (details && !head.includes(details) ? `${head}: ${details}` : head).slice(0, DETAIL_MAX);
}

interface GraphError {
  message?: string;
  code?: number | string;
  error_subcode?: number | string;
  error_user_title?: string;
  error_user_msg?: string;
  error_data?: { details?: string } | string;
}

interface GraphFailure {
  error?: GraphError;
}

export function metaFailure(error: GraphError | null | undefined): MetaFailure | null {
  if (!error || typeof error !== 'object' || error.code === undefined) return null;
  const data = typeof error.error_data === 'object' && error.error_data ? error.error_data.details : undefined;
  const details = typeof data === 'string' ? data : [error.error_user_title, error.error_user_msg].filter((part) => typeof part === 'string' && part).join(': ');
  return { code: String(error.code), text: typeof error.message === 'string' ? error.message.slice(0, 300) : '', details: details.slice(0, 400) };
}

export async function graphCall<T>(token: string, version: string, path: string, init: { method?: 'GET' | 'POST'; body?: object } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${version}/${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    throw new WhatsAppError(timeout ? 'timeout' : 'unreachable', 0, timeout ? 'graph.facebook.com did not answer in time' : 'graph.facebook.com is unreachable');
  }
  const json = (await response.json().catch(() => null)) as (T & GraphFailure) | null;
  if (!response.ok || !json || json.error) {
    const failure = metaFailure(json?.error);
    throw new WhatsAppError(failure?.code ?? `http_${response.status}`, response.status, failure?.text || json?.error?.message?.slice(0, 300) || `HTTP ${response.status}`, failure);
  }
  return json;
}

export async function downloadFile(url: string, token: string, limit: number, from: string): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    throw new WhatsAppError(timeout ? 'timeout' : 'unreachable', 0, timeout ? `${from} did not send the file in time` : `${from} is unreachable`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new WhatsAppError(`http_${response.status}`, response.status, `${from} did not send the file: HTTP ${response.status}`);
  }
  const data = await readCapped(response, limit);
  if (!data) throw new WhatsAppError('too_large', response.status, 'The file is too large');
  return data;
}

export interface WhatsAppMedia {
  id: string;
  number: string;
  limit: number;
}

export interface WhatsAppNumber {
  displayPhone: string;
  verifiedName: string;
}

export interface WhatsAppRecipient {
  to: string | null;
  userId: string | null;
}

export interface SentMessage {
  id: string;
  held: boolean;
}

interface SendAnswer {
  messages?: { id?: string; message_status?: string }[];
}

export function sentMessage(answer: SendAnswer | null | undefined): SentMessage {
  const [message] = answer?.messages ?? [];
  return { id: message?.id ?? '', held: message?.message_status === 'held_for_quality_assessment' || message?.message_status === 'paused' };
}

export interface TemplateAccess {
  channelId: string;
  token: string;
  version: string;
  wabaId: string;
  phoneNumberId: string;
  phone: string;
}

export interface WhatsAppClient {
  sendText(input: { to: string | null; userId: string | null; text: string }): Promise<string>;
  send(recipient: WhatsAppRecipient, payload: { type: string } & Record<string, unknown>): Promise<SentMessage>;
  markRead(messageId: string, typing: boolean): Promise<void>;
  media(file: WhatsAppMedia): Promise<Buffer>;
  templates?: TemplateAccess | null;
}

export interface GraphClient extends WhatsAppClient {
  phoneNumber(): Promise<WhatsAppNumber>;
}

const FULL_NUMBER = /^[1-9]\d{6,14}$/;

export function messageBody({ to, userId }: WhatsAppRecipient, payload: { type: string } & Record<string, unknown>): object {
  return { messaging_product: 'whatsapp', recipient_type: 'individual', ...(to ? { to: FULL_NUMBER.test(to) ? `+${to}` : to } : { recipient: userId }), ...payload };
}

export function whatsappClient(input: { token: string; version: string; phoneNumberId: string }): GraphClient {
  const path = encodeURIComponent(input.phoneNumberId);
  const send = async (recipient: WhatsAppRecipient, payload: { type: string } & Record<string, unknown>) =>
    sentMessage(await graphCall<SendAnswer>(input.token, input.version, `${path}/messages`, { method: 'POST', body: messageBody(recipient, payload) }));
  return {
    async sendText({ to, userId, text }) {
      return (await send({ to, userId }, { type: 'text', text: { body: text, preview_url: false } })).id;
    },
    send,
    async markRead(messageId, typing) {
      await graphCall(input.token, input.version, `${path}/messages`, {
        method: 'POST',
        body: { messaging_product: 'whatsapp', status: 'read', message_id: messageId, ...(typing ? { typing_indicator: { type: 'text' } } : {}) },
      });
    },
    async media({ id, limit }) {
      const found = await graphCall<{ url?: string; file_size?: number | string }>(input.token, input.version, `${encodeURIComponent(id)}?phone_number_id=${path}`);
      if (!found.url?.startsWith('https://')) throw new WhatsAppError('no_url', 200, 'graph.facebook.com gave no address for the file');
      if (Number(found.file_size) > limit) throw new WhatsAppError('too_large', 200, 'The file is too large');
      return downloadFile(found.url, input.token, limit, 'WhatsApp');
    },
    async phoneNumber() {
      const result = await graphCall<{ display_phone_number?: string; verified_name?: string }>(input.token, input.version, `${path}?fields=display_phone_number,verified_name`);
      return { displayPhone: result.display_phone_number ?? '', verifiedName: result.verified_name ?? '' };
    },
  };
}

export function validSignature(raw: Buffer, header: string | null, appSecret: string): boolean {
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header?.trim() ?? '');
  if (!match) return false;
  const expected = createHmac('sha256', appSecret).update(raw).digest();
  return timingSafeEqual(Buffer.from(match[1], 'hex'), expected);
}

export function sameToken(expected: string, given: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(given);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function newVerifyToken(): string {
  return randomBytes(24).toString('base64url');
}
