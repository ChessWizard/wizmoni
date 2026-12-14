import { randomBytes } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';

export type SmtpSecurity = 'tls' | 'starttls' | 'none';

export interface SmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  user?: string | null;
  password?: string | null;
  from: string;
  fromName?: string | null;
  rejectUnauthorized?: boolean;
}

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
  html?: string;
}

const TIMEOUT_MS = 20_000;

class SmtpConnection {
  private socket: net.Socket | tls.TLSSocket;
  private buffer = '';
  private waiting: ((line: { code: number; text: string } | Error) => void) | null = null;
  private lines: string[] = [];
  private failure: Error | null = null;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: net.Socket | tls.TLSSocket) {
    socket.setEncoding('utf8');
    socket.setTimeout(TIMEOUT_MS, () => this.fail(new Error('The mail server did not answer in time.')));
    socket.on('data', (chunk: string) => this.read(chunk));
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new Error('The mail server closed the connection.')));
  }

  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    const waiter = this.waiting;
    this.waiting = null;
    waiter?.(error);
  }

  private read(chunk: string) {
    this.buffer += chunk;
    let index = this.buffer.indexOf('\r\n');
    while (index !== -1) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 2);
      this.lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const text = this.lines.map((item) => item.slice(4)).join('\n');
        const code = Number(line.slice(0, 3));
        this.lines = [];
        const waiter = this.waiting;
        this.waiting = null;
        waiter?.({ code, text });
      }
      index = this.buffer.indexOf('\r\n');
    }
  }

  reply(): Promise<{ code: number; text: string }> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiting = (value) => (value instanceof Error ? reject(value) : resolve(value));
    });
  }

  async command(line: string, expect: number[], secret = false): Promise<{ code: number; text: string }> {
    const answer = this.reply();
    this.socket.write(`${line}\r\n`);
    const result = await answer;
    if (!expect.includes(result.code)) throw new Error(`${secret ? 'AUTH' : line.split(' ').slice(0, 2).join(' ')} → ${result.code} ${result.text}`.slice(0, 400));
    return result;
  }

  async upgrade(host: string, rejectUnauthorized: boolean): Promise<void> {
    const plain = this.socket as net.Socket;
    plain.removeAllListeners('data');
    plain.removeAllListeners('error');
    plain.removeAllListeners('close');
    plain.setTimeout(0);
    const secured = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const socket = tls.connect({ socket: plain, servername: host, rejectUnauthorized }, () => resolve(socket));
      socket.once('error', reject);
    });
    this.socket = secured;
    this.attach(secured);
  }

  write(data: string) {
    this.socket.write(data);
  }

  close() {
    this.socket.end();
    this.socket.destroy();
  }
}

function connect(config: SmtpConfig): Promise<net.Socket | tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Could not reach the mail server in time.')), TIMEOUT_MS);
    const done = (socket: net.Socket | tls.TLSSocket) => {
      clearTimeout(timer);
      resolve(socket);
    };
    if (config.security === 'tls') {
      const socket = tls.connect({ host: config.host, port: config.port, servername: config.host, rejectUnauthorized: config.rejectUnauthorized !== false }, () => done(socket));
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    } else {
      const socket = net.connect({ host: config.host, port: config.port }, () => done(socket));
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    }
  });
}

function encodeWord(text: string): string {
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function wrapBase64(text: string): string {
  return (
    Buffer.from(text, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') ?? ''
  );
}

function address(email: string, name?: string | null): string {
  return name ? `${encodeWord(name.replace(/["\r\n]/g, ''))} <${email}>` : `<${email}>`;
}

export function buildMessage(config: Pick<SmtpConfig, 'from' | 'fromName'>, message: MailMessage, now = new Date()): string {
  const boundary = `wizmoni-${randomBytes(12).toString('hex')}`;
  const domain = config.from.split('@')[1] ?? 'wizmoni.local';
  const headers = [
    `From: ${address(config.from, config.fromName)}`,
    `To: ${message.to.map((item) => `<${item}>`).join(', ')}`,
    `Subject: ${encodeWord(message.subject.replace(/[\r\n]+/g, ' '))}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomBytes(16).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
  ];
  const parts = [`--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrapBase64(message.text)}`];
  if (message.html) parts.push(`--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrapBase64(message.html)}`);
  return `${headers.join('\r\n')}\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--\r\n`;
}

function dotStuff(data: string): string {
  return data.replace(/\r\n\./g, '\r\n..');
}

export async function sendMail(config: SmtpConfig, message: MailMessage): Promise<void> {
  if (!message.to.length) throw new Error('The message has no recipients.');
  const connection = new SmtpConnection(await connect(config));
  const hello = `EHLO ${os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'wizmoni'}`;
  try {
    const greeting = await connection.reply();
    if (greeting.code !== 220) throw new Error(`The mail server greeted with ${greeting.code} ${greeting.text}`);
    let capabilities = (await connection.command(hello, [250])).text;
    if (config.security === 'starttls') {
      if (!/STARTTLS/i.test(capabilities)) throw new Error('The mail server does not offer STARTTLS.');
      await connection.command('STARTTLS', [220]);
      await connection.upgrade(config.host, config.rejectUnauthorized !== false);
      capabilities = (await connection.command(hello, [250])).text;
    }
    if (config.user) {
      const plain = Buffer.from(`\0${config.user}\0${config.password ?? ''}`, 'utf8').toString('base64');
      if (/AUTH[ =][^\n]*PLAIN/i.test(capabilities) || !/AUTH[ =][^\n]*LOGIN/i.test(capabilities)) {
        await connection.command(`AUTH PLAIN ${plain}`, [235], true);
      } else {
        await connection.command('AUTH LOGIN', [334]);
        await connection.command(Buffer.from(config.user, 'utf8').toString('base64'), [334], true);
        await connection.command(Buffer.from(config.password ?? '', 'utf8').toString('base64'), [235], true);
      }
    }
    await connection.command(`MAIL FROM:<${config.from}>`, [250]);
    for (const recipient of message.to) await connection.command(`RCPT TO:<${recipient}>`, [250, 251]);
    await connection.command('DATA', [354]);
    const answer = connection.reply();
    connection.write(`${dotStuff(buildMessage(config, message))}\r\n.\r\n`);
    const accepted = await answer;
    if (accepted.code !== 250) throw new Error(`The mail server refused the message: ${accepted.code} ${accepted.text}`);
    await connection.command('QUIT', [221]).catch(() => undefined);
  } finally {
    connection.close();
  }
}
