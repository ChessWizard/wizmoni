import type { SentMessage, WhatsAppClient } from './api';
import { WhatsAppError, downloadFile, messageBody, metaFailure, sameToken, sentMessage } from './api';

const DEFAULT_API_URL = 'https://api.gateway.connexease.com';
const DEFAULT_API_VERSION = 'v1';
const URL_PATTERN = /^https?:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/;
const VERSION_PATTERN = /^v\d+(?:\.\d+)*$/;
const TIMEOUT_MS = 15_000;

export function gatewayApiBase(): string {
  const url = (process.env.WIZMONI_GATEWAY_API_URL ?? '').trim().replace(/\/+$/, '') || DEFAULT_API_URL;
  const version = (process.env.WIZMONI_GATEWAY_API_VERSION ?? '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_API_VERSION;
  if (!URL_PATTERN.test(url)) throw new WhatsAppError('config', 0, 'WIZMONI_GATEWAY_API_URL is not a valid http(s) address');
  if (!VERSION_PATTERN.test(version)) throw new WhatsAppError('config', 0, 'WIZMONI_GATEWAY_API_VERSION must look like v1 or v2.1');
  return `${url}/${version}`;
}

interface GatewayFailure {
  code?: string;
  group?: string;
  description?: string;
  provider?: { httpStatus?: number; error?: Parameters<typeof metaFailure>[0] } | null;
}

interface GatewayAnswer {
  isSuccess?: boolean;
  data?: Parameters<typeof sentMessage>[0];
  errors?: GatewayFailure | GatewayFailure[];
}

function failureOf(answer: GatewayAnswer | null): GatewayFailure | null {
  const errors = answer?.errors;
  if (!errors) return null;
  return Array.isArray(errors) ? (errors[0] ?? null) : errors;
}

export async function gatewaySend(apiKey: string, body: object, sandbox = false): Promise<SentMessage> {
  const base = gatewayApiBase();
  let response: Response;
  try {
    response = await fetch(`${base}/wa/message${sandbox ? '?is_fake=true' : ''}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    throw new WhatsAppError(timeout ? 'timeout' : 'unreachable', 0, timeout ? 'Gateway did not answer in time' : 'Gateway is unreachable');
  }
  const answer = (await response.json().catch(() => null)) as GatewayAnswer | null;
  if (!response.ok || !answer || answer.isSuccess === false) {
    const failure = failureOf(answer);
    const code = failure?.code?.trim() || `http_${response.status}`;
    const meta = metaFailure(failure?.provider?.error);
    const status = meta && typeof failure?.provider?.httpStatus === 'number' ? failure.provider.httpStatus : response.status;
    throw new WhatsAppError(code, status, `${failure?.code ? `${failure.code} ` : ''}${failure?.description?.slice(0, 300) || `HTTP ${response.status}`}`, meta);
  }
  return sentMessage(answer.data);
}

export function gatewayClient(input: { apiKey: string }): WhatsAppClient {
  return {
    async sendText({ to, userId, text }) {
      return (await gatewaySend(input.apiKey, messageBody({ to, userId }, { type: 'text', text: { body: text, preview_url: false } }))).id;
    },
    async send(recipient, payload) {
      return gatewaySend(input.apiKey, messageBody(recipient, payload));
    },
    async markRead() {},
    async media({ id, number, limit }) {
      return downloadFile(`${gatewayApiBase()}/wa/media/${encodeURIComponent(id)}?phone_number_id=${encodeURIComponent(number)}`, input.apiKey, limit, 'Gateway');
    },
  };
}

export async function checkGatewayKey(apiKey: string, phone: string): Promise<void> {
  await gatewaySend(apiKey, messageBody({ to: phone, userId: null }, { type: 'text', text: { body: 'wizmoni connection check', preview_url: false } }), true);
}

export function gatewayAuthError(error: unknown): boolean {
  return error instanceof WhatsAppError && !error.meta && (error.status === 401 || error.status === 403 || error.code.startsWith('AUTH_'));
}

export function validBearer(header: string | null, secret: string): boolean {
  const value = header?.trim() ?? '';
  if (!value) return false;
  const token = /^bearer\s+/i.test(value) ? value.replace(/^bearer\s+/i, '') : value;
  return sameToken(secret, token);
}
