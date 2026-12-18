import type { MailMessage } from './smtp';

export const BREVO_API = 'https://api.brevo.com/v3';
export const BREVO_KEY = /^xkeysib-[A-Za-z0-9-]{20,200}$/;
const TIMEOUT_MS = 20_000;

export interface BrevoConfig {
  apiKey: string;
  from: string;
  fromName?: string | null;
}

export interface BrevoAccount {
  email: string;
  companyName: string;
}

type Fetcher = typeof fetch;

export class BrevoError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(`Brevo answered ${status}${code ? ` (${code})` : ''}: ${message}`);
    this.name = 'BrevoError';
    this.status = status;
    this.code = code;
  }
}

export function brevoPayload(config: Pick<BrevoConfig, 'from' | 'fromName'>, message: MailMessage): Record<string, unknown> {
  return {
    sender: { email: config.from, ...(config.fromName ? { name: config.fromName.slice(0, 70) } : {}) },
    to: message.to.map((email) => ({ email })),
    subject: message.subject,
    ...(message.html ? { htmlContent: message.html } : {}),
    textContent: message.text,
  };
}

async function brevoCall(apiKey: string, path: string, init: { method: 'GET' | 'POST'; body?: unknown }, fetcher: Fetcher): Promise<unknown> {
  const response = await fetcher(`${BREVO_API}${path}`, {
    method: init.method,
    headers: { 'api-key': apiKey, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const detail = body && typeof body === 'object' ? (body as { code?: unknown; message?: unknown }) : {};
    throw new BrevoError(response.status, typeof detail.code === 'string' ? detail.code : '', typeof detail.message === 'string' ? detail.message : text.slice(0, 300) || response.statusText);
  }
  return body;
}

export async function sendBrevo(config: BrevoConfig, message: MailMessage, fetcher: Fetcher = fetch): Promise<string | null> {
  if (!message.to.length) throw new Error('The mail has no recipients.');
  const body = (await brevoCall(config.apiKey, '/smtp/email', { method: 'POST', body: brevoPayload(config, message) }, fetcher)) as { messageId?: unknown } | null;
  return typeof body?.messageId === 'string' ? body.messageId : null;
}

export async function brevoAccount(apiKey: string, fetcher: Fetcher = fetch): Promise<BrevoAccount> {
  const body = (await brevoCall(apiKey, '/account', { method: 'GET' }, fetcher)) as { email?: unknown; companyName?: unknown } | null;
  return { email: typeof body?.email === 'string' ? body.email : '', companyName: typeof body?.companyName === 'string' ? body.companyName : '' };
}
