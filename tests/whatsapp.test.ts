import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inOrder, queuedKeys } from '@/core/bots/queue';
import { contactKeyOf, contactLabel, deliveryAdvances, deliveryUpdates, incomingMessages } from '@/core/whatsapp/events';
import { toWhatsApp, whatsappParts } from '@/core/whatsapp/format';
import { contactAllowed, contactId, contactLocale, gatewaySecretSchema, numberKey, numberLabel, webhookAddress, whatsappSecretSchema, whatsappSettingsProblem, whatsappSettingsSchema } from '@/core/whatsapp/model';
import { WhatsAppError, newVerifyToken, sameToken, validSignature, whatsappClient } from '@/services/whatsapp/api';
import { checkGatewayKey, gatewayApiBase, gatewayAuthError, gatewayClient, gatewaySend, validBearer } from '@/services/whatsapp/gateway';

const NUMBER = '106540352242922';
const SHEENA = { profile: { name: 'Sheena Nelson' }, wa_id: '16505551234', user_id: 'US.13491208655302741918' };

function payload(messages: object[], contacts: object[] = [SHEENA], phone = NUMBER) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: '102290129340398', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550783881', phone_number_id: phone }, contacts, messages } }] }],
  };
}

const text = (id: string, body: string, over: object = {}) => ({ from: '16505551234', from_user_id: 'US.13491208655302741918', id, timestamp: '1739321024', type: 'text', text: { body }, ...over });

describe('whatsapp webhooks', () => {
  it('reads text, buttons and list replies, marks media and skips the rest', () => {
    const items = incomingMessages(
      payload([
        text('wamid.A', '  Is it up?  '),
        { from: '16505551234', id: 'wamid.B', timestamp: '1739321025', type: 'button', button: { text: 'Yes', payload: 'yes' } },
        { from: '16505551234', id: 'wamid.C', timestamp: '1739321026', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'o2', title: 'Option 2' } } },
        { from: '16505551234', id: 'wamid.D', timestamp: '1739321027', type: 'image', image: { id: 'm1', mime_type: 'image/jpeg' } },
        { from: '16505551234', id: 'wamid.E', timestamp: '1739321028', type: 'reaction', reaction: { message_id: 'wamid.X', emoji: '👍' } },
        text('wamid.F', 'hello group', { group_id: 'G1' }),
      ]),
      NUMBER,
    );
    expect(items.map((item) => [item.id, item.kind, item.text])).toEqual([
      ['wamid.A', 'text', 'Is it up?'],
      ['wamid.B', 'text', 'Yes'],
      ['wamid.C', 'text', 'Option 2'],
      ['wamid.D', 'media', ''],
      ['wamid.F', 'text', 'hello group'],
    ]);
    expect(items[0]).toMatchObject({ from: '16505551234', waId: '16505551234', userId: 'US.13491208655302741918', name: 'Sheena Nelson', username: null, at: 1_739_321_024_000, group: false, type: 'text' });
    expect(items[3].type).toBe('image');
    expect(items[4].group).toBe(true);
    expect(incomingMessages(payload([text('wamid.A', 'hi')], [SHEENA], '999'), NUMBER)).toEqual([]);
    expect(incomingMessages({ ...payload([text('wamid.A', 'hi')]), object: 'page' }, NUMBER)).toEqual([]);
    expect(incomingMessages({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: NUMBER }, statuses: [{ id: 'wamid.S', status: 'delivered' }] } }] }] }, NUMBER)).toEqual([]);
    expect(incomingMessages('not json', NUMBER)).toEqual([]);
  });

  it('identifies people who hide their number behind a username', () => {
    const [hidden] = incomingMessages(payload([{ from_user_id: 'TR.88812345', id: 'wamid.H', timestamp: '1739321024', type: 'text', text: { body: 'merhaba' } }], [{ profile: { name: '', username: 'ayse' }, user_id: 'TR.88812345' }]), NUMBER);
    expect(hidden).toMatchObject({ from: null, waId: null, userId: 'TR.88812345', username: 'ayse' });
    expect(contactKeyOf(hidden)).toBe('TR.88812345');
    expect(contactLabel(hidden)).toBe('@ayse');
    expect(contactLabel({ ...hidden, username: null })).toBe('TR.88812345');
    expect(contactLabel({ ...hidden, username: null, from: '905551112233' })).toBe('+905551112233');
    expect(contactKeyOf({ userId: null, from: '905551112233', waId: null })).toBe('905551112233');
  });
});

describe('whatsapp settings', () => {
  it('parses settings with defaults and rejects what Meta would not accept', () => {
    expect(whatsappSettingsSchema.parse({ phoneNumberId: NUMBER })).toEqual({ via: 'meta', phoneNumberId: NUMBER, phone: '', graphVersion: 'v24.0', wabaId: '', contacts: 'anyone', allowList: [], defaultProjectId: null, webhookBase: '' });
    const issue = (input: object) => whatsappSettingsSchema.safeParse(input).error?.issues[0]?.message;
    expect(issue({ phoneNumberId: '+90 555' })).toBe('whatsapp.error.phoneNumberId');
    expect(issue({ phoneNumberId: NUMBER, graphVersion: '24' })).toBe('whatsapp.error.version');
    expect(issue({ phoneNumberId: NUMBER, allowList: ['+90 555 111 22 33'] })).toBe('whatsapp.error.allowList');
    expect(whatsappSettingsSchema.safeParse({ phoneNumberId: NUMBER, contacts: 'list', allowList: ['905551112233', 'US.13491208655302741918', 'US.ENT.11815799212886844830'] }).success).toBe(true);
    expect(contactId(' +90 (555) 111-22-33 ')).toBe('905551112233');
    expect(contactId('tr.88812345')).toBe('TR.88812345');
    expect(whatsappSecretSchema.safeParse({ accessToken: 'short', appSecret: 'a'.repeat(32), verifyToken: newVerifyToken() }).error?.issues[0]?.message).toBe('whatsapp.error.accessToken');
    expect(whatsappSecretSchema.safeParse({ accessToken: `EAA${'x'.repeat(40)}`, appSecret: 'has space inside it', verifyToken: newVerifyToken() }).error?.issues[0]?.message).toBe('whatsapp.error.appSecret');
    expect(whatsappSecretSchema.safeParse({ accessToken: `EAA${'x'.repeat(40)}`, appSecret: 'a'.repeat(32), verifyToken: newVerifyToken() }).success).toBe(true);
  });

  it('keeps internal bots to a list and the default project to the grants', () => {
    const base = { via: 'meta' as const, phoneNumberId: NUMBER, phone: '', contacts: 'anyone' as const, allowList: [], defaultProjectId: null };
    const granted = new Set(['p1']);
    expect(whatsappSettingsProblem(base, 'external', granted)).toBeNull();
    expect(whatsappSettingsProblem(base, 'internal', granted)).toBe('whatsapp.error.internalOpen');
    expect(whatsappSettingsProblem({ ...base, contacts: 'list' }, 'internal', granted)).toBe('whatsapp.error.emptyList');
    expect(whatsappSettingsProblem({ ...base, contacts: 'list', allowList: ['905551112233'] }, 'internal', granted)).toBeNull();
    expect(whatsappSettingsProblem({ ...base, defaultProjectId: 'p2' }, 'external', granted)).toBe('bots.error.channelProjects');
  });

  it('decides who may write and which language system replies use', () => {
    const ayse = { from: '905551112233', waId: '905551112233', userId: 'TR.88812345' };
    const hidden = { from: null, waId: null, userId: 'TR.88812345' };
    const list = { contacts: 'list' as const, allowList: ['905551112233'] };
    expect(contactAllowed({ contacts: 'anyone', allowList: [] }, 'external', ayse)).toBe(true);
    expect(contactAllowed({ contacts: 'anyone', allowList: [] }, 'internal', ayse)).toBe(false);
    expect(contactAllowed(list, 'internal', ayse)).toBe(true);
    expect(contactAllowed(list, 'internal', hidden)).toBe(false);
    expect(contactAllowed({ contacts: 'list', allowList: ['tr.88812345'] }, 'internal', hidden)).toBe(true);
    expect(contactAllowed(list, 'external', { from: '15550001111', waId: null, userId: 'US.1' })).toBe(false);
    expect(contactLocale('en', ayse)).toBe('en');
    expect(contactLocale('auto', ayse)).toBe('tr');
    expect(contactLocale('auto', hidden)).toBe('tr');
    expect(contactLocale('auto', { from: '16505551234', waId: null, userId: 'US.1' })).toBe('en');
  });
});

describe('whatsapp formatting', () => {
  it('turns Markdown into WhatsApp formatting', () => {
    const out = toWhatsApp(
      ['## Status', '**orders-api** is *slow* and ~~down~~ `p95`', '- one', '* two', '| a | b |', '| --- | --- |', '| 1 | 2 |', 'See [the page](https://status.example.test) or [panel](/p/shop)', '```ts', 'const a = 1;', '```', '---'].join('\n'),
      null,
    );
    expect(out.split('\n')).toEqual(['*Status*', '*orders-api* is _slow_ and ~down~ `p95`', '- one', '- two', 'a · b', '1 · 2', 'See the page (https://status.example.test) or panel', '```', 'const a = 1;', '```']);
    expect(toWhatsApp('[panel](/p/shop)', 'https://wizmoni.example.test/')).toBe('panel (https://wizmoni.example.test/p/shop)');
  });

  it('splits long answers under the WhatsApp limit', () => {
    const parts = whatsappParts(Array.from({ length: 30 }, (_, index) => `Paragraph ${index} ${'word '.repeat(60)}`).join('\n\n'));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 4000)).toBe(true);
  });
});

describe('whatsapp transport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('checks webhook signatures and verify tokens in constant time', () => {
    const body = Buffer.from(JSON.stringify(payload([text('wamid.A', 'çay?')])));
    const header = `sha256=${createHmac('sha256', 'app-secret-123456').update(body).digest('hex')}`;
    expect(validSignature(body, header, 'app-secret-123456')).toBe(true);
    expect(validSignature(body, header.toUpperCase().replace('SHA256=', 'sha256='), 'app-secret-123456')).toBe(true);
    expect(validSignature(Buffer.concat([body, Buffer.from(' ')]), header, 'app-secret-123456')).toBe(false);
    expect(validSignature(body, header, 'another-secret-12')).toBe(false);
    expect(validSignature(body, null, 'app-secret-123456')).toBe(false);
    expect(validSignature(body, 'sha256=abc', 'app-secret-123456')).toBe(false);
    expect(sameToken('verify-token', 'verify-token')).toBe(true);
    expect(sameToken('verify-token', 'verify-tokeN')).toBe(false);
    expect(sameToken('verify-token', '')).toBe(false);
    expect(newVerifyToken()).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('sends text, read receipts and number checks to the Graph API', async () => {
    const calls: { url: string; method: string; auth: string | null; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, method: init.method ?? 'GET', auth: new Headers(init.headers).get('authorization'), body: init.body ? JSON.parse(String(init.body)) : null });
        if (String(url).includes('fields=')) return Response.json({ display_phone_number: '+90 555 000 00 00', verified_name: 'Shop', id: NUMBER });
        if ((calls.at(-1)?.body as { status?: string } | null)?.status === 'read') return Response.json({ success: true });
        return Response.json({ messaging_product: 'whatsapp', contacts: [{ input: '905551112233', wa_id: '905551112233' }], messages: [{ id: 'wamid.OUT' }] });
      }),
    );
    const client = whatsappClient({ token: 'EAA-token', version: 'v24.0', phoneNumberId: NUMBER });
    expect(await client.sendText({ to: '905551112233', userId: 'TR.1', text: 'Merhaba' })).toBe('wamid.OUT');
    await client.sendText({ to: null, userId: 'TR.88812345', text: 'Hidden' });
    await client.markRead('wamid.IN', true);
    expect(await client.phoneNumber()).toEqual({ displayPhone: '+90 555 000 00 00', verifiedName: 'Shop' });
    expect(calls[0]).toEqual({
      url: `https://graph.facebook.com/v24.0/${NUMBER}/messages`,
      method: 'POST',
      auth: 'Bearer EAA-token',
      body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '+905551112233', type: 'text', text: { body: 'Merhaba', preview_url: false } },
    });
    expect(calls[1].body).toMatchObject({ recipient: 'TR.88812345', text: { body: 'Hidden' } });
    expect(calls[1].body).not.toHaveProperty('to');
    expect(calls[2].body).toEqual({ messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.IN', typing_indicator: { type: 'text' } });
    expect(calls[3]).toMatchObject({ url: `https://graph.facebook.com/v24.0/${NUMBER}?fields=display_phone_number,verified_name`, method: 'GET' });
  });

  it('reports Graph errors with their code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { message: 'Re-engagement message', type: 'OAuthException', code: 131047, fbtrace_id: 'x' } }, { status: 400 })));
    const failed = await whatsappClient({ token: 't', version: 'v24.0', phoneNumberId: NUMBER })
      .sendText({ to: '905551112233', userId: null, text: 'late' })
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(WhatsAppError);
    expect((failed as WhatsAppError).code).toBe('131047');
    expect((failed as WhatsAppError).detail).toBe('#131047 Re-engagement message');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const down = await whatsappClient({ token: 't', version: 'v24.0', phoneNumberId: NUMBER })
      .phoneNumber()
      .catch((error: unknown) => error);
    expect((down as WhatsAppError).code).toBe('unreachable');
  });

  it('handles one person at a time without blocking others', async () => {
    const order: string[] = [];
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const first = inOrder('a', async () => {
      await wait(20);
      order.push('a1');
    });
    const failing = inOrder('a', async () => {
      order.push('a2');
      throw new Error('boom');
    });
    const third = inOrder('a', async () => {
      order.push('a3');
    });
    const other = inOrder('b', async () => {
      order.push('b1');
    });
    await Promise.all([first, failing.catch(() => undefined), third, other]);
    expect(order).toEqual(['b1', 'a1', 'a2', 'a3']);
    await wait(0);
    expect(queuedKeys()).toBe(0);
  });
});

describe('whatsapp through gateway', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the business number and keeps Gateway numbers apart from Meta ones', () => {
    const parsed = whatsappSettingsSchema.parse({ via: 'gateway', phone: '+90 (555) 123 45 67' });
    expect(parsed).toMatchObject({ via: 'gateway', phone: '905551234567', phoneNumberId: '' });
    expect(whatsappSettingsSchema.parse({ via: 'gateway', phone: '0090 555 123 45 67' }).phone).toBe('905551234567');
    expect(whatsappSettingsSchema.safeParse({ via: 'gateway', phone: '0555 123 45 67' }).error?.issues[0]?.message).toBe('whatsapp.error.phone');
    expect(whatsappSettingsProblem({ ...parsed, phone: '' }, 'external', new Set())).toBe('whatsapp.error.phone');
    expect(whatsappSettingsProblem({ ...parsed, via: 'meta' }, 'external', new Set())).toBe('whatsapp.error.phoneNumberId');
    expect(whatsappSettingsProblem(parsed, 'external', new Set())).toBeNull();
    expect(numberKey(parsed)).toBe('gw905551234567');
    expect(numberKey({ via: 'meta', phoneNumberId: NUMBER, phone: '' })).toBe(NUMBER);
    expect(numberLabel({ via: 'gateway', phone: '905551234567', displayPhone: '' })).toBe('+905551234567');
    expect(numberLabel({ via: 'meta', phone: '', displayPhone: '+90 555 000 00 00' })).toBe('+90 555 000 00 00');
    expect(gatewaySecretSchema.safeParse({ apiKey: 'sk_short', webhookSecret: newVerifyToken() }).error?.issues[0]?.message).toBe('whatsapp.error.apiKey');
    expect(gatewaySecretSchema.safeParse({ apiKey: `sk_test_${'k'.repeat(24)}`, webhookSecret: newVerifyToken() }).success).toBe(true);
  });

  it('takes Gateway events only for the business number', () => {
    const gateway = { via: 'gateway' as const, phoneNumberId: '', phone: '15550783881' };
    expect(incomingMessages(payload([text('wamid.G', 'selam')]), gateway).map((item) => item.id)).toEqual(['wamid.G']);
    expect(incomingMessages(payload([text('wamid.G', 'selam')]), { ...gateway, phone: '905551234567' })).toEqual([]);
    expect(incomingMessages(payload([text('wamid.G', 'selam')]), { ...gateway, phone: '' })).toEqual([]);
    expect(incomingMessages(payload([text('wamid.M', 'selam')]), { via: 'meta', phoneNumberId: NUMBER, phone: '' })).toHaveLength(1);
  });

  it('reads delivery statuses and moves them only forward', () => {
    const statuses = (list: object[]) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { display_phone_number: '15550783881', phone_number_id: NUMBER }, statuses: list } }] }] });
    const updates = deliveryUpdates(
      statuses([
        { id: 'wamid.1', status: 'delivered', timestamp: '1739321024', recipient_id: '905551112233' },
        { id: 'wamid.2', status: 'failed', timestamp: '1739321025', errors: [{ code: 131047, title: 'Re-engagement message', error_data: { details: 'More than 24 hours have passed' } }] },
        { id: 'wamid.3', status: 'deleted' },
      ]),
      NUMBER,
    );
    expect(updates).toEqual([
      { id: 'wamid.1', state: 'delivered', at: 1739321024000, error: null },
      { id: 'wamid.2', state: 'failed', at: 1739321025000, error: '#131047 Re-engagement message: More than 24 hours have passed' },
    ]);
    expect(deliveryUpdates(statuses([{ id: 'wamid.1', status: 'read' }]), 'another')).toEqual([]);
    expect(deliveryUpdates(statuses([{ id: 'wamid.1', status: 'read' }]), { via: 'gateway', phoneNumberId: '', phone: '15550783881' })).toHaveLength(1);
    expect(deliveryAdvances(undefined, 'sent')).toBe(true);
    expect(deliveryAdvances('delivered', 'read')).toBe(true);
    expect(deliveryAdvances('read', 'delivered')).toBe(false);
    expect(deliveryAdvances('read', 'failed')).toBe(true);
    expect(deliveryAdvances('failed', 'read')).toBe(false);
  });

  it('sends with the app key and checks keys in sandbox mode', async () => {
    const calls: { url: string; auth: string | null; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) });
        return Response.json({ isSuccess: true, data: { messaging_product: 'whatsapp', contacts: [{ input: '905551112233', wa_id: '905551112233' }], messages: [{ id: 'wamid.GW' }] } });
      }),
    );
    const client = gatewayClient({ apiKey: 'sk_test_key' });
    expect(await client.sendText({ to: '905551112233', userId: null, text: 'Merhaba' })).toBe('wamid.GW');
    await client.sendText({ to: null, userId: 'TR.88812345', text: 'Hidden' });
    await client.markRead('wamid.IN', true);
    await checkGatewayKey('sk_test_key', '905551234567');
    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual({ url: `${gatewayApiBase()}/wa/message`, auth: 'Bearer sk_test_key', body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '+905551112233', type: 'text', text: { body: 'Merhaba', preview_url: false } } });
    expect(calls[1].body).toMatchObject({ recipient: 'TR.88812345' });
    expect(calls[1].body).not.toHaveProperty('to');
    expect(calls[2]).toMatchObject({ url: `${gatewayApiBase()}/wa/message?is_fake=true`, body: { to: '+905551234567', type: 'text' } });
  });

  it('reports Gateway errors and tells key problems apart', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ isSuccess: false, errors: { code: 'AUTH_001', group: 'UNAUTHORIZED', description: 'Invalid API key', params: {} } }, { status: 401 })));
    const denied = await gatewaySend('sk_wrong', {}).catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(WhatsAppError);
    expect((denied as WhatsAppError).code).toBe('AUTH_001');
    expect((denied as WhatsAppError).detail).toBe('AUTH_001 Invalid API key');
    expect(gatewayAuthError(denied)).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ isSuccess: false, errors: [{ code: 'BILL_001', group: 'PAYMENT_REQUIRED', description: 'Insufficient balance' }] }, { status: 402 })));
    const broke = await gatewaySend('sk_test', {}).catch((error: unknown) => error);
    expect((broke as WhatsAppError).detail).toBe('BILL_001 Insufficient balance');
    expect(gatewayAuthError(broke)).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    expect(((await gatewaySend('sk_test', {}).catch((error: unknown) => error)) as WhatsAppError).code).toBe('unreachable');
  });

  it('accepts only the webhook secret as the bearer token', () => {
    const secret = newVerifyToken();
    expect(validBearer(`Bearer ${secret}`, secret)).toBe(true);
    expect(validBearer(`bearer  ${secret}`, secret)).toBe(true);
    expect(validBearer(secret, secret)).toBe(true);
    expect(validBearer(`Bearer ${secret}x`, secret)).toBe(false);
    expect(validBearer('Bearer ', secret)).toBe(false);
    expect(validBearer(null, secret)).toBe(false);
  });
});

describe('Gateway address from the environment', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('uses the public address and v1 when nothing is set', () => {
    vi.stubEnv('WIZMONI_GATEWAY_API_URL', '');
    vi.stubEnv('WIZMONI_GATEWAY_API_VERSION', '');
    expect(gatewayApiBase()).toBe('https://api.gateway.connexease.com/v1');
  });

  it('takes the address and version from the environment', async () => {
    vi.stubEnv('WIZMONI_GATEWAY_API_URL', 'https://gateway.example.com/api/ ');
    vi.stubEnv('WIZMONI_GATEWAY_API_VERSION', '/v2.1/');
    expect(gatewayApiBase()).toBe('https://gateway.example.com/api/v2.1');
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ isSuccess: true, data: { messages: [{ id: 'wamid.X' }] } }), { status: 200 });
    });
    await expect(gatewaySend('sk_test_key_long_enough', { to: '905551112233' })).resolves.toEqual({ id: 'wamid.X', held: false });
    expect(urls).toEqual(['https://gateway.example.com/api/v2.1/wa/message']);
  });

  it('refuses a broken address or version before calling out', async () => {
    let called = false;
    vi.stubGlobal('fetch', async () => {
      called = true;
      return new Response('{}');
    });
    vi.stubEnv('WIZMONI_GATEWAY_API_URL', 'gateway.example.com');
    await expect(gatewaySend('sk_test_key_long_enough', {})).rejects.toMatchObject({ code: 'config' });
    vi.stubEnv('WIZMONI_GATEWAY_API_URL', 'https://gateway.example.com');
    vi.stubEnv('WIZMONI_GATEWAY_API_VERSION', 'latest');
    await expect(gatewaySend('sk_test_key_long_enough', {})).rejects.toMatchObject({ code: 'config' });
    expect(called).toBe(false);
  });
});

describe('webhook address domain', () => {
  it('accepts an https origin with an optional path and drops trailing slashes', () => {
    expect(whatsappSettingsSchema.parse({ phoneNumberId: '106540352242922', webhookBase: ' https://hooks.example.com/ ' }).webhookBase).toBe('https://hooks.example.com');
    expect(whatsappSettingsSchema.parse({ phoneNumberId: '106540352242922', webhookBase: 'https://example.com:8443/wizmoni' }).webhookBase).toBe('https://example.com:8443/wizmoni');
    expect(whatsappSettingsSchema.parse({ phoneNumberId: '106540352242922' }).webhookBase).toBe('');
  });

  it('refuses plain http, queries and fragments', () => {
    for (const webhookBase of ['http://hooks.example.com', 'https://hooks.example.com/?a=1', 'https://hooks.example.com/#x', 'hooks.example.com', 'https://a b.com']) {
      expect(whatsappSettingsSchema.safeParse({ phoneNumberId: '106540352242922', webhookBase }).success).toBe(false);
    }
  });

  it('builds the address from the domain or leaves it to WIZMONI_URL', () => {
    expect(webhookAddress('https://hooks.example.com', '/api/bots/whatsapp/abc')).toBe('https://hooks.example.com/api/bots/whatsapp/abc');
    expect(webhookAddress('', '/api/bots/whatsapp/abc')).toBeNull();
  });
});
