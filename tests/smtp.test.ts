import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMessage, sendMail } from '@/services/mail/smtp';
import type { SmtpConfig } from '@/services/mail/smtp';

interface FakeOptions {
  auth: 'PLAIN LOGIN' | 'LOGIN';
  starttls?: boolean;
  rejectAuth?: boolean;
  rejectRecipient?: string;
}

interface Fake {
  port: number;
  lines: string[];
  data: () => string;
  close: () => Promise<void>;
}

async function fakeSmtp(options: FakeOptions): Promise<Fake> {
  const lines: string[] = [];
  let data = '';
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding('utf8');
    let buffer = '';
    let inData = false;
    let login = 0;
    const answer = (line: string) => {
      if (login === 1) {
        login = 2;
        socket.write('334 UGFzc3dvcmQ6\r\n');
        return;
      }
      if (login === 2) {
        login = 0;
        socket.write(options.rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Accepted\r\n');
        return;
      }
      const verb = line.split(' ')[0].toUpperCase();
      if (verb === 'EHLO') socket.write(`250-fake.example.com\r\n${options.starttls ? '250-STARTTLS\r\n' : ''}250-AUTH ${options.auth}\r\n250 8BITMIME\r\n`);
      else if (verb === 'AUTH' && line.toUpperCase().startsWith('AUTH LOGIN')) {
        login = 1;
        socket.write('334 VXNlcm5hbWU6\r\n');
      } else if (verb === 'AUTH') socket.write(options.rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Accepted\r\n');
      else if (verb === 'MAIL') socket.write('250 2.1.0 OK\r\n');
      else if (verb === 'RCPT') socket.write(options.rejectRecipient && line.includes(options.rejectRecipient) ? '550 5.1.1 No such user\r\n' : '250 2.1.5 OK\r\n');
      else if (verb === 'DATA') {
        inData = true;
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (verb === 'QUIT') {
        socket.write('221 2.0.0 Bye\r\n');
        socket.end();
      } else socket.write('502 5.5.2 Unknown\r\n');
    };
    const pump = () => {
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          socket.write('250 2.0.0 Queued\r\n');
          continue;
        }
        const index = buffer.indexOf('\r\n');
        if (index === -1) return;
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        lines.push(line);
        answer(line);
      }
    };
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      pump();
    });
    socket.on('close', () => sockets.delete(socket));
    socket.write('220 fake.example.com ESMTP\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return {
    port: (server.address() as AddressInfo).port,
    lines,
    data: () => data,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function decodeParts(raw: string): string[] {
  return [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)].map((match) => Buffer.from(match[1].replace(/\r\n/g, ''), 'base64').toString('utf8'));
}

describe('sending mail over SMTP', () => {
  let fake: Fake | null = null;
  const config = (port: number, extra: Partial<SmtpConfig> = {}): SmtpConfig => ({ host: '127.0.0.1', port, security: 'none', user: 'wizmoni', password: 'p4ss-wörd', from: 'alerts@example.com', fromName: 'wizmoni', ...extra });

  afterEach(async () => {
    await fake?.close();
    fake = null;
  });

  it('logs in with PLAIN and delivers a two-part message to every recipient', async () => {
    fake = await fakeSmtp({ auth: 'PLAIN LOGIN' });
    await sendMail(config(fake.port), { to: ['ayse@example.com', 'burak@example.com'], subject: 'Olay #7 açıldı', text: 'Redis belleği doldu.\n.\nSatır', html: '<p>Redis</p>' });
    expect(fake.lines).toContain(`AUTH PLAIN ${Buffer.from('\0wizmoni\0p4ss-wörd', 'utf8').toString('base64')}`);
    expect(fake.lines).toContain('MAIL FROM:<alerts@example.com>');
    expect(fake.lines.filter((line) => line.startsWith('RCPT TO:'))).toEqual(['RCPT TO:<ayse@example.com>', 'RCPT TO:<burak@example.com>']);
    expect(fake.lines.at(-1)).toBe('QUIT');
    const raw = fake.data();
    expect(raw).toContain(`Subject: =?UTF-8?B?${Buffer.from('Olay #7 açıldı', 'utf8').toString('base64')}?=`);
    expect(raw).toContain('To: <ayse@example.com>, <burak@example.com>');
    expect(raw).toContain('Auto-Submitted: auto-generated');
    expect(decodeParts(raw)).toEqual(['Redis belleği doldu.\n.\nSatır', '<p>Redis</p>']);
  });

  it('falls back to LOGIN when the server offers only that', async () => {
    fake = await fakeSmtp({ auth: 'LOGIN' });
    await sendMail(config(fake.port), { to: ['ayse@example.com'], subject: 'Test', text: 'Hello' });
    const at = fake.lines.indexOf('AUTH LOGIN');
    expect(at).toBeGreaterThan(-1);
    expect(fake.lines.slice(at + 1, at + 3)).toEqual([Buffer.from('wizmoni').toString('base64'), Buffer.from('p4ss-wörd', 'utf8').toString('base64')]);
  });

  it('says which recipient was refused', async () => {
    fake = await fakeSmtp({ auth: 'PLAIN LOGIN', rejectRecipient: 'nobody@example.com' });
    await expect(sendMail(config(fake.port), { to: ['ayse@example.com', 'nobody@example.com'], subject: 'Test', text: 'Hello' })).rejects.toThrow('RCPT TO:<nobody@example.com> → 550 5.1.1 No such user');
  });

  it('never puts the credentials into the error of a failed login', async () => {
    for (const auth of ['PLAIN LOGIN', 'LOGIN'] as const) {
      fake = await fakeSmtp({ auth, rejectAuth: true });
      const error = await sendMail(config(fake.port), { to: ['ayse@example.com'], subject: 'Test', text: 'Hello' }).then(
        () => null,
        (failure: Error) => failure,
      );
      expect(error?.message).toMatch(/^AUTH → 535/);
      expect(error?.message).not.toContain(Buffer.from('p4ss-wörd', 'utf8').toString('base64'));
      expect(error?.message).not.toContain(Buffer.from('wizmoni').toString('base64'));
      await fake.close();
      fake = null;
    }
  });

  it('refuses to send in the clear when STARTTLS was asked for but is not offered', async () => {
    fake = await fakeSmtp({ auth: 'PLAIN LOGIN' });
    await expect(sendMail(config(fake.port, { security: 'starttls' }), { to: ['ayse@example.com'], subject: 'Test', text: 'Hello' })).rejects.toThrow('does not offer STARTTLS');
    expect(fake.lines.some((line) => line.startsWith('AUTH'))).toBe(false);
  });

  it('needs at least one recipient', async () => {
    await expect(sendMail(config(1), { to: [], subject: 'Test', text: 'Hello' })).rejects.toThrow('no recipients');
  });

  it('encodes a sender name that is not plain ASCII', () => {
    const raw = buildMessage({ from: 'alerts@example.com', fromName: 'İzleme "Ekibi"' }, { to: ['a@example.com'], subject: 'Plain subject', text: 'x' }, new Date(Date.UTC(2026, 11, 13, 3)));
    expect(raw).toContain(`From: =?UTF-8?B?${Buffer.from('İzleme Ekibi', 'utf8').toString('base64')}?= <alerts@example.com>`);
    expect(raw).toContain('Subject: Plain subject');
    expect(raw).toContain('Date: Sun, 13 Dec 2026 03:00:00 +0000');
    expect(raw).toMatch(/Message-ID: <[0-9a-f]{32}@example\.com>/);
  });
});
