import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const KEY = 'xkeysib-0123456789abcdef0123456789abcdef-AbCdEf123456';

describe.skipIf(!url)('mail providers on PostgreSQL', () => {
  let prisma: typeof Client;
  let previous: unknown = undefined;
  const secret = process.env.AUTH_SECRET;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = secret ?? 'test-secret-that-is-long-enough-for-wizmoni';
    ({ prisma } = await import('@/services/db/client'));
    previous = (await prisma.setting.findUnique({ where: { key: 'mail' } }))?.value;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    process.env.AUTH_SECRET = secret;
    if (!prisma) return;
    if (previous === undefined) await prisma.setting.deleteMany({ where: { key: 'mail' } });
    else await prisma.setting.update({ where: { key: 'mail' }, data: { value: previous as object } });
    await prisma.$disconnect();
  });

  it('sends through Brevo when it is the chosen provider and keeps the key encrypted', async () => {
    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body ?? '{}')) });
        return new Response(JSON.stringify({ messageId: '<m@relay>' }), { status: 201 });
      }),
    );
    const { mailConfigured, mailView, saveMailSettings, sendConsoleMail, smtpConfig } = await import('@/services/mail/settings');
    const base = { host: 'smtp.example.test', port: 587, security: 'starttls' as const, user: '', password: null, from: 'alerts@example.test', fromName: 'wizmoni', rejectUnauthorized: true };

    await saveMailSettings({ ...base, provider: 'brevo', apiKey: KEY });
    const stored = (await prisma.setting.findUnique({ where: { key: 'mail' } }))?.value as { apiKey: string };
    expect(stored.apiKey).not.toContain('xkeysib');
    expect(await mailConfigured()).toBe(true);
    expect(await mailView()).toMatchObject({ provider: 'brevo', hasApiKey: true, apiKeyHint: '…3456' });
    expect(await smtpConfig()).toBeNull();

    await sendConsoleMail({ to: ['oncall@example.test'], subject: 'Down', text: 'plain', html: '<p>x</p>' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://api.brevo.com/v3/smtp/email', headers: { 'api-key': KEY }, body: { sender: { email: 'alerts@example.test', name: 'wizmoni' }, to: [{ email: 'oncall@example.test' }], subject: 'Down' } });

    await saveMailSettings({ ...base, provider: 'smtp', apiKey: null });
    expect(await mailView()).toMatchObject({ provider: 'smtp', hasApiKey: true });
    expect(await smtpConfig()).toMatchObject({ host: 'smtp.example.test', from: 'alerts@example.test' });

    await saveMailSettings({ ...base, host: '', provider: 'brevo', apiKey: '' });
    expect(await mailConfigured()).toBe(false);
    await expect(sendConsoleMail({ to: ['oncall@example.test'], subject: 'S', text: 'T' })).rejects.toThrow('No mail server');
    expect(calls).toHaveLength(1);
  });
});
