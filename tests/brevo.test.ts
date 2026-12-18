import { describe, expect, it } from 'vitest';
import { BREVO_KEY, BrevoError, brevoAccount, brevoPayload, sendBrevo } from '@/services/mail/brevo';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(status: number, body: unknown, calls: Call[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(body === null ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const KEY = 'xkeysib-0123456789abcdef0123456789abcdef-AbCdEf123456';

describe('Brevo mail', () => {
  it('builds the transactional email body Brevo expects', () => {
    expect(brevoPayload({ from: 'alerts@example.test', fromName: 'wizmoni' }, { to: ['a@example.test', 'b@example.test'], subject: 'Down', text: 'plain', html: '<p>html</p>' })).toEqual({
      sender: { email: 'alerts@example.test', name: 'wizmoni' },
      to: [{ email: 'a@example.test' }, { email: 'b@example.test' }],
      subject: 'Down',
      htmlContent: '<p>html</p>',
      textContent: 'plain',
    });
    expect(brevoPayload({ from: 'alerts@example.test', fromName: null }, { to: ['a@example.test'], subject: 'S', text: 'only text' })).toEqual({ sender: { email: 'alerts@example.test' }, to: [{ email: 'a@example.test' }], subject: 'S', textContent: 'only text' });
  });

  it('sends with the api-key header and returns the message id', async () => {
    const calls: Call[] = [];
    const id = await sendBrevo({ apiKey: KEY, from: 'alerts@example.test' }, { to: ['a@example.test'], subject: 'S', text: 'T' }, fakeFetch(201, { messageId: '<1@relay.example>' }, calls));
    expect(id).toBe('<1@relay.example>');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://api.brevo.com/v3/smtp/email', method: 'POST', headers: { 'api-key': KEY, 'content-type': 'application/json' } });
  });

  it('turns a Brevo error into a readable error with its code', async () => {
    const calls: Call[] = [];
    const failing = sendBrevo({ apiKey: KEY, from: 'nope@example.test' }, { to: ['a@example.test'], subject: 'S', text: 'T' }, fakeFetch(400, { code: 'invalid_parameter', message: 'sender is not valid' }, calls));
    await expect(failing).rejects.toBeInstanceOf(BrevoError);
    await expect(sendBrevo({ apiKey: KEY, from: 'x@example.test' }, { to: ['a@example.test'], subject: 'S', text: 'T' }, fakeFetch(401, { code: 'unauthorized', message: 'Key not found' }, calls))).rejects.toThrow('Brevo answered 401 (unauthorized): Key not found');
    await expect(sendBrevo({ apiKey: KEY, from: 'x@example.test' }, { to: [], subject: 'S', text: 'T' }, fakeFetch(201, {}, calls))).rejects.toThrow('no recipients');
  });

  it('reads the account a key belongs to and recognizes v3 keys', async () => {
    const calls: Call[] = [];
    expect(await brevoAccount(KEY, fakeFetch(200, { email: 'owner@example.test', companyName: 'Example', plan: [] }, calls))).toEqual({ email: 'owner@example.test', companyName: 'Example' });
    expect(calls[0]).toMatchObject({ url: 'https://api.brevo.com/v3/account', method: 'GET' });
    expect(BREVO_KEY.test(KEY)).toBe(true);
    expect(BREVO_KEY.test('xsmtpsib-0123456789abcdef0123456789abcdef')).toBe(false);
  });
});
