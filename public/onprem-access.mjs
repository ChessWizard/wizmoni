#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Duplex, Readable } from 'node:stream';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';

export const VERSION = '1.2.0';
export const PROTOCOL = 1;
export const FRAME = { open: 1, accept: 2, data: 3, credit: 4, end: 5, reset: 6, state: 7 };
export const WINDOW = 1024 * 1024;
export const GRANTS = ['observe', 'logs', 'config', 'data', 'export', 'operate', 'settings', 'commands', 'assistant'];
export const READER_ROLE = 'onprem_access';
export const DATA_ROLE = 'onprem_access_data';

const CHUNK = 64 * 1024;
const RECORD_LIMIT = 256 * 1024;
const PUSH_LIMIT = 700 * 1024;
const QUEUE_LIMIT = 4 * 1024 * 1024;
const PULL_TIMEOUT_MS = 45_000;
const DEAD_AFTER_MS = 60_000;
const MAX_CHANNELS = 96;
const RENEW_AFTER_MS = 12 * 3_600_000;
const RENEW_LATEST_MS = 24 * 3_600_000;
const LOG_LIMIT = 5 * 1024 * 1024;
const LOG_FILES = 19;
const LOG_DAY = 20 * 1024 * 1024;
const ASKED_LIMIT = 40;
const ASKED_TEXT = 8_000;
const LOG_ANSWER = 2 * 1024 * 1024;
const DAY_MS = 86_400_000;
const CONSOLE_OUTPUT = 1024 * 1024;
const NOISE_NAME = 'Noise_KK_25519_AESGCM_SHA256';
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const MASK = '••••••';
const PLUMBING = /^(BEGIN\b[^;]*|START TRANSACTION\b[^;]*|SET LOCAL \w+ = [^;]*|COMMIT|ROLLBACK|FETCH FORWARD \d+ FROM \w+|CLOSE \w+)$/i;
const CURSOR = /^DECLARE \w+ (?:NO SCROLL )?CURSOR FOR /i;
const NFS = 0x6969;
const ZFS = 0x2fc12fc1;
const MEMBER = /^(project|stack|container|unit):([A-Za-z0-9*_][A-Za-z0-9*@:._-]{0,199})$/;
const BUILT_IN = ['agent', 'docker'];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest();
const hmac = (key, ...parts) => parts.reduce((hash, part) => hash.update(part), createHmac('sha256', key)).digest();
const b64 = (buffer) => Buffer.from(buffer).toString('base64');
const unb64 = (text) => Buffer.from(String(text ?? ''), 'base64');
const plainText = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const shown = (value, max) => {
  const text = plainText(value, Infinity);
  return text.length > max ? `${text.slice(0, max)}… (+${text.length - max})` : text;
};
const ascii = (value, max = 60) => plainText(value, 200).normalize('NFKD').replace(/[^\x20-\x7e]/g, '').slice(0, max);

export class Refused extends Error {}

export function newPair() {
  const pair = generateKeyPairSync('x25519');
  return {
    publicKey: Buffer.from(pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)),
    privateKey: Buffer.from(pair.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32)),
  };
}

export function publicOf(privateKey) {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8, privateKey]), format: 'der', type: 'pkcs8' });
  return Buffer.from(createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32));
}

function agree(privateKey, publicKey) {
  return diffieHellman({
    privateKey: createPrivateKey({ key: Buffer.concat([PKCS8, privateKey]), format: 'der', type: 'pkcs8' }),
    publicKey: createPublicKey({ key: Buffer.concat([SPKI, publicKey]), format: 'der', type: 'spki' }),
  });
}

function derive(chain, input) {
  const key = hmac(chain, input);
  const first = hmac(key, Buffer.from([1]));
  return [first, hmac(key, first, Buffer.from([2]))];
}

function nonceOf(counter) {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(counter), 4);
  return nonce;
}

export function seal(key, counter, plain, extra = Buffer.alloc(0)) {
  const cipher = createCipheriv('aes-256-gcm', key, nonceOf(counter)).setAAD(extra);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(key, counter, sealed, extra = Buffer.alloc(0)) {
  if (sealed.length < 16) throw new Error('A message is too short.');
  const cipher = createDecipheriv('aes-256-gcm', key, nonceOf(counter)).setAAD(extra).setAuthTag(sealed.subarray(-16));
  return Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
}

class Handshake {
  constructor(prologue, initiator, responder) {
    this.hash = Buffer.alloc(32);
    this.hash.write(NOISE_NAME, 'latin1');
    this.chain = Buffer.from(this.hash);
    this.key = null;
    this.counter = 0;
    this.mixHash(prologue);
    this.mixHash(initiator);
    this.mixHash(responder);
  }

  mixHash(data) {
    this.hash = sha256(this.hash, data);
  }

  mixKey(input) {
    [this.chain, this.key] = derive(this.chain, input);
    this.counter = 0;
  }

  seal(plain) {
    const out = seal(this.key, this.counter++, plain, this.hash);
    this.mixHash(out);
    return out;
  }

  unseal(sealed) {
    const out = unseal(this.key, this.counter++, sealed, this.hash);
    this.mixHash(sealed);
    return out;
  }

  split() {
    const [up, down] = derive(this.chain, Buffer.alloc(0));
    return { up, down };
  }
}

export function startHandshake(self, peer, prologue, payload) {
  const state = new Handshake(Buffer.from(prologue), self.publicKey, peer);
  const once = newPair();
  state.mixHash(once.publicKey);
  state.mixKey(agree(once.privateKey, peer));
  state.mixKey(agree(self.privateKey, peer));
  const message = Buffer.concat([once.publicKey, state.seal(Buffer.from(payload))]);
  return {
    message,
    finish(reply) {
      const theirs = reply.subarray(0, 32);
      state.mixHash(theirs);
      state.mixKey(agree(once.privateKey, theirs));
      state.mixKey(agree(self.privateKey, theirs));
      const answer = state.unseal(reply.subarray(32));
      return { answer, ...state.split() };
    },
  };
}

export function checkCode(agentKey, bridgeKey) {
  const alphabet = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
  const digest = sha256(Buffer.from('onprem-access-code|'), agentKey, bridgeKey);
  let value = BigInt(`0x${digest.toString('hex')}`);
  let out = '';
  for (let index = 0; index < 16; index += 1) {
    out += alphabet[Number(value % 30n)];
    value /= 30n;
  }
  return out.replace(/(.{4})(?=.)/g, '$1-');
}

export function encodeFrame(type, stream, payload = Buffer.alloc(0)) {
  const head = Buffer.alloc(9);
  head.writeUInt8(type, 0);
  head.writeUInt32BE(stream, 1);
  head.writeUInt32BE(payload.length, 5);
  return Buffer.concat([head, payload]);
}

export function decodeFrames(buffer) {
  const out = [];
  let at = 0;
  while (at < buffer.length) {
    if (buffer.length - at < 9) throw new Error('A frame is cut short.');
    const length = buffer.readUInt32BE(at + 5);
    if (buffer.length - at - 9 < length) throw new Error('A frame is cut short.');
    out.push({ type: buffer.readUInt8(at), stream: buffer.readUInt32BE(at + 1), payload: buffer.subarray(at + 9, at + 9 + length) });
    at += 9 + length;
  }
  return out;
}

export function encodeRecord(counter, sealed) {
  const head = Buffer.alloc(12);
  head.writeUInt32BE(sealed.length, 0);
  head.writeBigUInt64BE(BigInt(counter), 4);
  return Buffer.concat([head, sealed]);
}

export function decodeRecords(buffer) {
  const out = [];
  let at = 0;
  while (at < buffer.length) {
    if (buffer.length - at < 12) throw new Error('A record is cut short.');
    const length = buffer.readUInt32BE(at);
    if (buffer.length - at - 12 < length) throw new Error('A record is cut short.');
    out.push({ counter: Number(buffer.readBigUInt64BE(at + 4)), sealed: buffer.subarray(at + 12, at + 12 + length) });
    at += 12 + length;
  }
  return out;
}

function u32(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value, 0);
  return out;
}

export class Channel extends Duplex {
  constructor(link, id) {
    super({ allowHalfOpen: true });
    this.link = link;
    this.id = id;
    this.credit = WINDOW;
    this.received = 0;
    this.returned = 0;
    this.sent = 0;
    this.waiting = null;
    this.over = false;
    this.heard = false;
  }

  accept() {
    this.link.send(FRAME.accept, this.id);
  }

  wake() {
    const next = this.waiting;
    this.waiting = null;
    next?.();
  }

  pump(chunk, done) {
    let rest = chunk;
    while (rest.length) {
      if (this.over) return done();
      if (!this.credit || this.link.full()) {
        this.waiting = () => this.pump(rest, done);
        return undefined;
      }
      const part = rest.subarray(0, Math.min(CHUNK, this.credit));
      this.credit -= part.length;
      this.sent += part.length;
      this.link.send(FRAME.data, this.id, part);
      rest = rest.subarray(part.length);
    }
    return done();
  }

  _write(chunk, _encoding, done) {
    this.pump(chunk, done);
  }

  _final(done) {
    if (!this.over) this.link.send(FRAME.end, this.id);
    done();
  }

  _read() {
    const used = this.received - this.readableLength - this.returned;
    if (used < WINDOW / 4 || this.over) return;
    this.returned += used;
    this.link.send(FRAME.credit, this.id, u32(used));
  }

  _destroy(error, done) {
    if (!this.over) {
      this.over = true;
      if (!this.readableEnded || !this.writableFinished || error) this.link.send(FRAME.reset, this.id, Buffer.from(plainText(error?.message, 500)));
    }
    this.wake();
    this.link.forget(this);
    done(error);
  }

  destroySoon() {
    if (this.writable) this.end();
    if (this.writableFinished) this.destroy();
    else this.once('finish', () => this.destroy());
  }

  finish() {
    this.heard = true;
    this.push(null);
  }

  take(data) {
    this.received += data.length;
    if (this.received - this.returned > WINDOW * 2) this.destroy(new Error('The other side sent more than it may.'));
    else this.push(data);
  }

  cut(message) {
    this.over = true;
    if (this.heard && !message) {
      this.wake();
      this.end();
    } else this.destroy(message ? new Error(message) : undefined);
  }
}

export class Transport {
  constructor(address, proxy) {
    this.base = new URL(address.endsWith('/') ? address : `${address}/`);
    this.secure = this.base.protocol === 'https:';
    this.agent = new (this.secure ? https : http).Agent({ keepAlive: true, maxSockets: 4 });
    if (proxy) this.agent.createConnection = (options, done) => this.throughProxy(new URL(proxy), options, done);
  }

  throughProxy(proxy, options, done) {
    const port = this.base.port || (this.secure ? 443 : 80);
    const request = http.request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: 'CONNECT',
      path: `${this.base.hostname}:${port}`,
      headers: { host: `${this.base.hostname}:${port}`, ...(proxy.username ? { 'proxy-authorization': `Basic ${b64(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`)}` } : {}) },
      timeout: 15_000,
    });
    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        done(new Error(`The proxy answered ${response.statusCode}.`));
        return;
      }
      done(null, this.secure ? tls.connect({ socket, servername: this.base.hostname, ca: options.ca }) : socket);
    });
    request.once('timeout', () => request.destroy(new Error('The proxy did not answer.')));
    request.once('error', (error) => done(error));
    request.end();
  }

  post(path, body, { headers = {}, timeoutMs = 30_000, signal } = {}) {
    return new Promise((resolve, reject) => {
      const request = (this.secure ? https : http).request(new URL(`api/onprem/access/${path}`, this.base), {
        method: 'POST',
        agent: this.agent,
        signal,
        headers: { 'content-type': 'application/octet-stream', 'content-length': body.length, 'user-agent': `onprem-access/${VERSION}`, ...headers },
      });
      request.setTimeout(timeoutMs, () => request.destroy(new Error('The server did not answer in time.')));
      request.once('error', reject);
      request.once('response', (response) => {
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) request.destroy(new Error('The answer is too large.'));
          else chunks.push(chunk);
        });
        response.once('error', reject);
        response.once('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }));
      });
      request.end(body);
    });
  }

  async json(path, value, options) {
    const { status, body } = await this.post(path, Buffer.from(JSON.stringify(value)), { ...options, headers: { 'content-type': 'application/json' } });
    let parsed = {};
    try {
      parsed = JSON.parse(body.toString('utf8'));
    } catch {
      parsed = {};
    }
    if (status !== 200) throw Object.assign(new Error(plainText(parsed.error, 300) || `The server answered ${status}.`), { status, code: parsed.code ?? '' });
    return parsed;
  }

  close() {
    this.agent.destroy();
  }
}

export class Link {
  constructor({ transport, id, identity, peer, onOpen, speed }) {
    Object.assign(this, { transport, id, identity, peer, onOpen, speed });
    this.channels = new Map();
    this.queue = [];
    this.queued = 0;
    this.unacked = [];
    this.nextOut = 0;
    this.received = 0;
    this.pushing = false;
    this.closed = null;
    this.stop = new AbortController();
    this.done = new Promise((resolve) => (this.settle = resolve));
  }

  async start(state) {
    const shake = startHandshake(this.identity, this.peer, `onprem-access/${PROTOCOL}|${this.id}`, JSON.stringify(state));
    const reply = await this.transport.json('hello', { protocol: PROTOCOL, link: this.id, message: b64(shake.message) });
    const { answer, up, down } = shake.finish(unb64(reply.message));
    this.session = JSON.parse(answer.toString('utf8')).session;
    this.up = up;
    this.down = down;
    this.aliveAt = Date.now();
    this.startedAt = Date.now();
    this.send(FRAME.credit, 0, u32(0));
    void this.pull();
    return this;
  }

  full() {
    return this.queued > QUEUE_LIMIT;
  }

  send(type, stream, payload) {
    if (this.closed) return;
    const frame = encodeFrame(type, stream, payload);
    this.queue.push(frame);
    this.queued += frame.length;
    if (this.pushing) return;
    this.pushing = true;
    setImmediate(() => void this.push());
  }

  record() {
    const parts = [];
    let size = 0;
    while (this.queue.length && (size === 0 || size + this.queue[0].length <= RECORD_LIMIT)) {
      const frame = this.queue.shift();
      parts.push(frame);
      size += frame.length;
    }
    this.queued -= size;
    const counter = this.nextOut++;
    this.unacked.push({ counter, bytes: encodeRecord(counter, seal(this.up, counter, Buffer.concat(parts))) });
  }

  async push() {
    let failures = 0;
    while (!this.closed && (this.queue.length || this.unacked.length)) {
      let size = this.unacked.reduce((total, item) => total + item.bytes.length, 0);
      while (this.queue.length && size < PUSH_LIMIT) {
        this.record();
        size += this.unacked.at(-1).bytes.length;
      }
      if (!this.full()) for (const channel of [...this.channels.values()]) if (channel.credit) channel.wake();
      const body = Buffer.concat(this.unacked.map((item) => item.bytes));
      const started = Date.now();
      try {
        const { status, body: answer } = await this.transport.post('push', body, { headers: { 'x-session': this.session }, timeoutMs: 30_000, signal: this.stop.signal });
        if (status === 404 || status === 410) return this.close('The session is over.');
        if (status !== 200) throw new Error(`The server answered ${status}.`);
        const { next } = JSON.parse(answer.toString('utf8'));
        this.unacked = this.unacked.filter((item) => item.counter >= next);
        this.aliveAt = Date.now();
        failures = 0;
        const bits = this.speed?.() ?? 0;
        if (bits > 0) await wait(Math.max(0, (body.length * 8) / (bits * 1000) - (Date.now() - started)));
      } catch (error) {
        if (this.closed) return undefined;
        failures += 1;
        if (Date.now() - this.aliveAt > DEAD_AFTER_MS) return this.close(error.message);
        await wait(Math.min(5_000, 200 * 2 ** failures));
      }
    }
    this.pushing = false;
    return undefined;
  }

  async pull() {
    let failures = 0;
    while (!this.closed) {
      try {
        const { status, body } = await this.transport.post('pull', Buffer.from(JSON.stringify({ after: this.received })), { headers: { 'x-session': this.session, 'content-type': 'application/json' }, timeoutMs: PULL_TIMEOUT_MS, signal: this.stop.signal });
        if (status === 404 || status === 410) return this.close('The session is over.');
        if (status !== 200 && status !== 204) throw new Error(`The server answered ${status}.`);
        this.aliveAt = Date.now();
        failures = 0;
        for (const { counter, sealed } of decodeRecords(body)) {
          if (counter < this.received) continue;
          if (counter > this.received) break;
          const plain = unseal(this.down, counter, sealed);
          this.received += 1;
          for (const frame of decodeFrames(plain)) this.dispatch(frame);
        }
      } catch (error) {
        if (this.closed) return undefined;
        failures += 1;
        if (Date.now() - this.aliveAt > DEAD_AFTER_MS) return this.close(error.message);
        await wait(Math.min(5_000, 250 * 2 ** failures));
      }
    }
    return undefined;
  }

  dispatch({ type, stream, payload }) {
    if (type === FRAME.open) {
      const channel = new Channel(this, stream);
      channel.on('error', () => undefined);
      if (this.channels.has(stream) || this.channels.size >= MAX_CHANNELS) {
        channel.destroy(new Error('Too many connections are open.'));
        return;
      }
      this.channels.set(stream, channel);
      let request = null;
      try {
        request = JSON.parse(payload.toString('utf8'));
      } catch {
        request = null;
      }
      if (!request || typeof request !== 'object') channel.destroy(new Error('The request cannot be read.'));
      else this.onOpen(channel, request);
      return;
    }
    const channel = this.channels.get(stream);
    if (!channel) return;
    if (type === FRAME.data) channel.take(Buffer.from(payload));
    else if (type === FRAME.credit) {
      channel.credit += payload.readUInt32BE(0);
      channel.wake();
    } else if (type === FRAME.end) channel.finish();
    else if (type === FRAME.reset) channel.cut();
  }

  forget(channel) {
    if (this.channels.get(channel.id) === channel) this.channels.delete(channel.id);
  }

  cutAll(message) {
    for (const channel of [...this.channels.values()]) channel.destroy(new Error(message));
  }

  async leave(state) {
    if (this.closed) return;
    this.cutAll('The access was closed on the server.');
    this.send(FRAME.state, 0, Buffer.from(JSON.stringify(state)));
    const started = Date.now();
    while (!this.closed && (this.queue.length || this.unacked.length) && Date.now() - started < 5_000) await wait(50);
    await this.transport.post('leave', Buffer.from('{}'), { headers: { 'x-session': this.session }, timeoutMs: 5_000 }).catch(() => undefined);
    this.close('left');
  }

  close(reason) {
    if (this.closed) return;
    this.closed = reason || 'closed';
    this.stop.abort();
    for (const channel of [...this.channels.values()]) channel.cut('The connection to the server was lost.');
    this.settle(this.closed);
  }
}

class Reader {
  constructor(stream) {
    this.stream = stream;
    this.buffer = Buffer.alloc(0);
    this.ended = false;
    this.error = null;
    this.waiter = null;
    const wake = () => {
      const next = this.waiter;
      this.waiter = null;
      next?.();
    };
    stream.on('data', (chunk) => {
      this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
      if (this.buffer.length > WINDOW) stream.pause();
      wake();
    });
    stream.once('end', () => {
      this.ended = true;
      wake();
    });
    stream.once('close', () => {
      this.ended = true;
      wake();
    });
    stream.once('error', (error) => {
      this.error = error;
      this.ended = true;
      wake();
    });
  }

  async more() {
    if (this.ended) return false;
    this.stream.resume();
    await new Promise((resolve) => (this.waiter = resolve));
    return true;
  }

  async take(size) {
    while (this.buffer.length < size) {
      if (!(await this.more())) {
        if (!this.buffer.length) return null;
        throw this.error ?? new Error('The connection ended in the middle of a message.');
      }
    }
    const out = this.buffer.subarray(0, size);
    this.buffer = this.buffer.subarray(size);
    return out;
  }

  async line(max = 1024 * 1024) {
    let from = 0;
    for (;;) {
      const at = this.buffer.indexOf('\r\n', Math.max(0, from - 1));
      if (at !== -1) {
        const out = this.buffer.subarray(0, at);
        this.buffer = this.buffer.subarray(at + 2);
        return out.toString('utf8');
      }
      from = this.buffer.length;
      if (from > max) throw new Error('A line is too long.');
      if (!(await this.more())) return null;
    }
  }

  rest() {
    const out = this.buffer;
    this.buffer = Buffer.alloc(0);
    this.stream.removeAllListeners('data');
    return out;
  }
}

function writeAll(stream, data) {
  if (stream.destroyed) return Promise.resolve();
  if (stream.write(data)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      stream.off('drain', done);
      stream.off('close', done);
      resolve();
    };
    stream.once('drain', done);
    stream.once('close', done);
  });
}

function pass(socket, channel) {
  socket.pipe(channel);
  socket.resume();
  socket.once('close', () => {
    if (!socket.readableEnded) channel.destroy(new Error('The service closed the connection.'));
  });
}

function connectTo(host, port, timeoutMs = 8_000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error(`No answer from ${host}:${port}.`)), timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.off('error', reject);
      socket.on('error', () => undefined);
      socket.setNoDelay(true);
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

const strictText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function textOf(bytes) {
  try {
    return strictText.decode(bytes);
  } catch {
    throw new Refused('The statement is not valid UTF-8.');
  }
}

const PG_WORD = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
const PG_QUOTE = /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y;
const CH_WORD = /[A-Za-z_]\w*/y;
const NUMBER = /\d[\w.]*/y;
const LINE_END = /[\r\n]/g;

function matchAt(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

export function sqlTokens(sql, dialect) {
  const pg = dialect === 'postgres';
  const out = [];
  let at = 0;
  const fail = (why) => {
    throw new Refused(why);
  };
  const add = (type, value, end, escapes = false) => {
    out.push({ type, value, end, escapes });
    at = end;
  };
  while (at < sql.length) {
    const char = sql[at];
    if (' \t\n\r\f\v'.includes(char)) at += 1;
    else if (sql.startsWith('--', at) || (!pg && char === '#')) {
      LINE_END.lastIndex = at;
      const end = LINE_END.exec(sql)?.index ?? sql.length;
      if (sql[end] === '\r' && sql[end + 1] !== '\n') fail('The comment in the statement cannot be read safely.');
      at = end;
    } else if (sql.startsWith('/*', at)) {
      const end = sql.indexOf('*/', at + 2);
      if (end === -1 || sql.slice(at + 2, end + 1).includes('/*')) fail('The comment in the statement cannot be read safely.');
      at = end + 2;
    } else if (char === '$') {
      if (!pg) fail('A $ outside of a quoted text cannot be read safely.');
      const tag = matchAt(PG_QUOTE, sql, at);
      const end = tag ? sql.indexOf(tag, at + tag.length) : -1;
      if (tag && end === -1) fail('A quoted text does not end.');
      if (tag) add('string', sql.slice(at + tag.length, end), end + tag.length);
      else add('op', char, at + 1);
    } else if (char === "'" || char === '"' || (char === '`' && !pg)) {
      const before = out.at(-1);
      const touching = before?.end === at;
      const escapes = !pg || (char === "'" && touching && before.type === 'word' && /^e$/i.test(before.value));
      if (pg && ((char === "'" && before?.escapes) || (touching && (before.type === 'number' || before.value === '&')))) fail('This way of quoting a text cannot be read safely.');
      let end = at + 1;
      let value = '';
      for (;;) {
        if (end >= sql.length) fail('A quoted text does not end.');
        if (escapes && sql[end] === '\\') {
          value += sql.slice(end, end + 2);
          end += 2;
        } else if (sql[end] === char) {
          if (sql[end + 1] !== char) break;
          value += char;
          end += 2;
        } else {
          value += sql[end];
          end += 1;
        }
      }
      if (!pg && char !== "'" && value.includes('\\')) fail('A quoted name with a backslash cannot be read safely.');
      add(char === "'" ? 'string' : 'quoted', value, end + 1, pg && escapes);
    } else {
      const word = matchAt(pg ? PG_WORD : CH_WORD, sql, at);
      const number = word ? undefined : matchAt(NUMBER, sql, at);
      if (word) add('word', word, at + word.length);
      else if (number) add('number', number, at + number.length);
      else if (char === '\0' || char > '~') fail('A character outside of a quoted text cannot be read safely.');
      else add('op', char, at + 1);
    }
  }
  return out;
}

const PG_READS = new Set(['SELECT', 'WITH', 'TABLE', 'VALUES']);
const PG_FIRST = new Set([...PG_READS, 'SHOW', 'EXPLAIN', 'BEGIN', 'START', 'COMMIT', 'ROLLBACK', 'END', 'ABORT', 'DECLARE', 'FETCH', 'MOVE', 'CLOSE', 'SET', 'RESET', 'DEALLOCATE']);
const PG_EXPORT = new Set(['COPY', 'LOCK', 'PREPARE', 'EXECUTE', 'SAVEPOINT', 'RELEASE']);
const PG_CALLS = /^(query_to_xml\w*|cursor_to_xml\w*|table_to_xml\w*|schema_to_xml\w*|database_to_xml\w*|ts_stat|ts_rewrite|crosstab\w*|connectby|dblink\w*|lo_\w+|loread|lowrite|pg_read_\w+|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_create_\w+|pg_drop_\w+|pg_replication_\w+|pg_logical_\w+|pg_advisory_\w+|pg_try_advisory_\w+|pg_notify|pg_sleep\w*|pg_promote|pg_backup_\w+|pg_start_backup|pg_stop_backup|pg_stat_reset\w*|pg_stat_statements_reset|nextval|setval)$/i;
const PG_SESSION = /^(default_)?transaction_read_only$|^session_authorization$|^standard_conforming_strings$|^role$/i;
const PG_ENCODING = /^(client_encoding|names)$/i;
const PG_SECRETS = /^(pg_authid|pg_shadow|pg_user_mapping|pg_subscription|subconninfo)$/i;
const PG_CHANGES = new Set(['INSERT', 'UPDATE', 'DELETE', 'MERGE']);
const PG_BEFORE_NAMES = new Set(['SELECT', 'AS', 'DISTINCT', 'ALL', 'BY', 'AND', 'OR', 'NOT', 'ON', 'WHERE', 'HAVING', 'WHEN', 'THEN', 'ELSE', 'CASE']);
const PG_DUMP_ASKS = new Set([
  "select set_config(name, 'view, foreign-table', false) from pg_settings where name = 'restrict_nonsystem_relation_kind'",
  'select count(*) from pg_subscription where subdbid = (select oid from pg_database where datname = current_database())',
]);

const isOp = (token, value) => token?.type === 'op' && token.value === value;
const wordOf = (token) => (token?.type === 'word' ? token.value.toUpperCase() : '');

function explainedAt(tokens, index) {
  let at = index + 1;
  if (isOp(tokens[at], '(') && !isOp(tokens[at + 1], '(') && !PG_READS.has(wordOf(tokens[at + 1]))) {
    let depth = 0;
    for (; at < tokens.length; at += 1) {
      if (isOp(tokens[at], '(')) depth += 1;
      else if (isOp(tokens[at], ')')) depth -= 1;
      if (!depth) break;
    }
    return at + 1;
  }
  while (['ANALYZE', 'ANALYSE', 'VERBOSE'].includes(wordOf(tokens[at]))) at += 1;
  return at;
}

export function checkPostgres(sql, exporting = false) {
  if (exporting && PG_DUMP_ASKS.has(sql.replace(/\s+/g, ' ').trim().replace(/;$/, '').toLowerCase())) return;
  const tokens = sqlTokens(sql, 'postgres');
  const onlyReading = (what) => new Refused(`${what || 'This statement'} is not allowed: only reading is.`);
  const reads = (token) => isOp(token, '(') || PG_READS.has(wordOf(token));
  let first = true;
  let depth = 0;
  let gathers = false;
  for (const [index, token] of tokens.entries()) {
    const next = tokens[index + 1];
    const before = tokens[index - 1];
    const named = token.type === 'word' || token.type === 'quoted';
    const upper = wordOf(token);
    if (named && PG_SECRETS.test(token.value)) throw new Refused(`${token.value} holds passwords and cannot be read.`);
    if (isOp(token, '(') && PG_CHANGES.has(wordOf(next)) && ['word', 'quoted'].includes(tokens[index + 2]?.type)) throw onlyReading(wordOf(next));
    if (isOp(token, ';')) {
      first = true;
      depth = 0;
      continue;
    }
    if (isOp(token, '(')) depth += 1;
    else if (isOp(token, ')')) depth -= 1;
    if (first) {
      if (isOp(token, '(')) continue;
      first = false;
      if (!PG_FIRST.has(upper) && !(exporting && PG_EXPORT.has(upper))) throw onlyReading(upper);
      const explained = upper === 'EXPLAIN' ? tokens[explainedAt(tokens, index)] : undefined;
      if (explained && !reads(explained)) throw onlyReading(wordOf(explained));
      gathers = upper === 'WITH' || wordOf(explained) === 'WITH';
      if (upper === 'COPY' && !tokens.some((item, at) => wordOf(item) === 'TO' && /^stdout$/i.test(tokens[at + 1]?.value ?? ''))) throw new Refused('COPY is allowed only to standard output.');
      if (upper === 'PREPARE' && !reads(tokens[tokens.findIndex((item, at) => at > index && wordOf(item) === 'AS') + 1])) throw onlyReading('PREPARE');
      if (upper === 'SET' || upper === 'RESET') {
        const end = tokens.findIndex((item, at) => at > index && isOp(item, ';'));
        const rest = tokens.slice(index + 1, end === -1 ? undefined : end).filter((item) => item.type !== 'op');
        const names = rest.slice(0, 3).map((item) => item.value);
        if (names.some((name) => PG_SESSION.test(name) || /^authorization$/i.test(name)) || (upper === 'RESET' && /^all$/i.test(names[0] ?? ''))) throw new Refused('This setting cannot be changed.');
        if (names.some((name) => PG_ENCODING.test(name)) && !/^utf-?8$/i.test(rest.at(-1).value)) throw new Refused('This setting cannot be changed.');
      }
    } else if (gathers && depth === 0 && PG_CHANGES.has(upper) && (isOp(before, ')') || (before?.type !== 'op' && !PG_BEFORE_NAMES.has(wordOf(before))))) throw onlyReading(upper);
    if (upper === 'INTO' && wordOf(before) !== 'AS') throw onlyReading('INTO');
    if (upper === 'READ' && /^write$/i.test(next?.value ?? '')) throw new Refused('Only reading is allowed.');
    if (named && /^set_config$/i.test(token.value) && !(isOp(next, '(') && tokens[index + 2]?.type === 'string' && tokens[index + 2].value === 'search_path' && isOp(tokens[index + 3], ','))) throw new Refused('This setting cannot be changed.');
    if (named && isOp(next, '(') && PG_CALLS.test(token.value) && !(exporting && /^lo/i.test(token.value))) throw onlyReading(token.value);
    if ((token.type === 'string' || token.type === 'quoted') && PG_SESSION.test(token.value) && token.value.toLowerCase() !== 'role') throw new Refused('This setting cannot be changed.');
  }
}

const CH_FIRST = new Set(['SELECT', 'WITH', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'EXISTS', 'FROM']);
const CH_HIDDEN = /^(users|roles|role_grants|grants|row_policies|quotas|quota_usage|settings_profiles|settings_profile_elements|user_directories|named_collections|zookeeper.*|certificates|crash_log|session_log|backup_log|query_views_log|blob_storage_log|aggregated_zookeeper_log)$/i;
const CH_ENDS = new Set(['WHERE', 'PREWHERE', 'GROUP', 'ORDER', 'LIMIT', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT', 'SETTINGS', 'FORMAT', 'WINDOW', 'QUALIFY', 'OFFSET']);
const CH_SETS = new Set(['UNION', 'INTERSECT', 'EXCEPT']);
const CH_BEFORE_NAMES = new Set(['AS', 'ON', 'USING', 'AND', 'OR', 'NOT', 'XOR', 'IN', 'LIKE', 'ILIKE', 'BETWEEN', 'IS', 'JOIN', 'FROM', 'SELECT', 'DISTINCT', 'BY', 'CASE', 'WHEN', 'THEN', 'ELSE', 'INTERVAL', 'WHERE', 'PREWHERE', 'HAVING', 'QUALIFY', 'SAMPLE']);
const CH_AFTER_TABLES = new Set(['JOIN', 'LEFT', 'RIGHT', 'INNER', 'FULL', 'CROSS', 'GLOBAL', 'ANY', 'ALL', 'ASOF', 'SEMI', 'ANTI', 'PASTE', 'ARRAY', 'FINAL', 'SAMPLE', 'ON', 'USING', 'AS']);
const CH_READS = /^(dict\w*|joinget\w*|file(cluster)?|url(cluster)?|remote\w*|cluster\w*|s3\w*|gcs\w*|azure\w*|hdfs\w*|mysql\w*|postgresql\w*|mongodb\w*|redis\w*|sqlite\w*|odbc\w*|jdbc\w*|executable\w*|input|merge|view\w*|loop|catboost\w*|evalml\w*|model\w*|hascolumn\w*|generaterandom\w*|generateserial\w*|iceberg\w*|deltalake\w*|hudi\w*|paimon\w*|ytsaurus\w*|prometheus\w*|timeseries\w*|ai[a-z]\w*|(global)?(not)?(null)?in(ignoreset)?)$/i;
const CH_OUTSIDE = /^(url(cluster)?|file(cluster)?|remote\w*|cluster\w*|s3\w*|gcs\w*|azure\w*|hdfs\w*|mysql\w*|postgresql\w*|mongodb\w*|redis\w*|sqlite\w*|odbc\w*|jdbc\w*|executable\w*|input|merge|loop|iceberg\w*|deltalake\w*|hudi\w*|paimon\w*|ytsaurus\w*|prometheus\w*|arrowflight\w*|catboost\w*|generateserial\w*|ai[a-z]\w*|sleep\w*)$/i;
const CH_TABLES = new Set(['NUMBERS', 'NUMBERS_MT', 'ZEROS', 'ZEROS_MT', 'GENERATESERIES', 'GENERATE_SERIES', 'GENERATERANDOM', 'VALUES', 'NULL', 'VIEW', 'FORMAT', 'DICTIONARY', 'MERGETREEINDEX', 'MERGETREEPROJECTION']);
const CH_AFTER_NAMES = new Set(['AS', 'IN', 'NOT', 'LIKE', 'ILIKE', 'IS', 'AND', 'OR', 'BETWEEN']);
const CH_SECRETS = /^(named_collections|user_directories|certificates|zookeeper\w*)$/i;
const CH_PEOPLE = /^(access|users?|roles?|grants|policy|policies|quotas?|profiles?)$/i;

function checkState(tokens, allowed) {
  const refuse = () => {
    throw new Refused('Reading the data is not allowed, only the state of the server.');
  };
  const table = (index) => {
    const token = tokens[index];
    if (isOp(token, '(')) {
      if (wordOf(tokens[index + 1]) !== 'SELECT') refuse();
      return;
    }
    if (token?.type !== 'word' || token.value !== 'system' || !isOp(tokens[index + 1], '.')) refuse();
    const name = tokens[index + 2];
    if (name?.type !== 'word' || CH_HIDDEN.test(name.value) || isOp(tokens[index + 3], '(')) refuse();
    if (/^text_log$/i.test(name.value) && !allowed.has('logs')) throw new Refused('Reading the logs is not allowed.');
  };
  const endsTables = (index) => {
    const upper = wordOf(tokens[index]);
    if (!CH_ENDS.has(upper)) return false;
    const before = tokens[index - 1];
    const next = tokens[index + 1];
    if ((before.type === 'op' && ![')', ']', '*'].includes(before.value)) || CH_BEFORE_NAMES.has(wordOf(before))) refuse();
    if (!next || (next.type === 'op' && !['(', '[', '{', '-', '*'].includes(next.value))) refuse();
    if (CH_SETS.has(upper) ? !isOp(next, '(') && !['ALL', 'DISTINCT', 'SELECT'].includes(wordOf(next)) : CH_AFTER_TABLES.has(wordOf(next))) refuse();
    return true;
  };
  const sources = (start) => {
    let depth = 0;
    table(start);
    for (let at = start; at < tokens.length; at += 1) {
      if (isOp(tokens[at], '(')) depth += 1;
      else if (isOp(tokens[at], ')')) {
        depth -= 1;
        if (depth < 0) return;
      } else if (depth === 0 && isOp(tokens[at], ',')) table(at + 1);
      else if (depth === 0 && at > start && !isOp(tokens[at - 1], '.') && endsTables(at)) return;
    }
  };
  const list = (index) => {
    let at = index + 1;
    if (!isOp(tokens[at], '(') && !isOp(tokens[at], '[')) refuse();
    while (isOp(tokens[at], '(')) at += 1;
    if (wordOf(tokens[at]) === 'SELECT') return;
    let depth = at - index - 1;
    do {
      const token = tokens[at];
      if (!token || token.type === 'quoted' || (token.type === 'word' && !/^(null|true|false|inf|nan)$/i.test(token.value))) refuse();
      if (token.type === 'op') {
        if (!'()[],-'.includes(token.value)) refuse();
        if (token.value === '(' || token.value === '[') depth += 1;
        else if (token.value === ')' || token.value === ']') depth -= 1;
      }
      at += 1;
    } while (depth > 0);
  };
  if (wordOf(tokens.find((token) => !isOp(token, '('))) !== 'SELECT') refuse();
  for (const [index, token] of tokens.entries()) {
    const called = isOp(tokens[index + 1], '(');
    if (token.type === 'quoted' && called) refuse();
    const upper = wordOf(token);
    if (upper === 'FROM') sources(index + 1);
    else if (upper === 'JOIN') table(index + 1);
    else if (upper === 'IN') list(index);
    else if (upper === 'WITH' || upper === 'INTO' || (called && CH_READS.test(token.value))) refuse();
    else if (upper === 'TABLE' && isOp(tokens[index - 1], '(') && ['word', 'quoted'].includes(tokens[index + 1]?.type) && !CH_AFTER_NAMES.has(wordOf(tokens[index + 1]))) refuse();
  }
}

export function checkClickhouse(sql, allowed, database = '') {
  const tokens = sqlTokens(sql.replace(/;\s*$/, ''), 'clickhouse');
  if (tokens.some((token) => isOp(token, ';'))) throw new Refused('Only one statement at a time.');
  if (!allowed.has('data')) return checkState(tokens, allowed);
  const first = wordOf(tokens.find((token) => !isOp(token, '(')));
  if (!CH_FIRST.has(first)) throw new Refused(`${first || 'This statement'} is not allowed: only reading is.`);
  if (first === 'SHOW' && (/^access$/i.test(tokens[1]?.value ?? '') || (wordOf(tokens[1]) === 'CREATE' && CH_PEOPLE.test(tokens[2]?.value ?? '')))) throw new Refused('Who may sign in to the database cannot be read.');
  const inSystem = /^system$/i.test(database);
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'word' && token.type !== 'quoted') continue;
    const called = isOp(tokens[index + 1], '(');
    const before = wordOf(tokens[index - 1]);
    if (called && (CH_OUTSIDE.test(token.value) || ((before === 'FROM' || before === 'JOIN') && !CH_TABLES.has(token.value.toUpperCase())))) throw new Refused(`${token.value} is not allowed: only reading the tables is.`);
    if (/^system$/i.test(token.value) && isOp(tokens[index + 1], '.') && CH_SECRETS.test(tokens[index + 2]?.value ?? '')) throw new Refused(`system.${tokens[index + 2].value} cannot be read.`);
    if (inSystem && CH_SECRETS.test(token.value)) throw new Refused(`system.${token.value} cannot be read.`);
  }
  return undefined;
}

const REDIS_OBSERVE = new Set(['PING', 'INFO', 'DBSIZE', 'TIME', 'ECHO', 'QUIT', 'ROLE', 'LASTSAVE', 'SLOWLOG LEN', 'LATENCY LATEST', 'LATENCY DOCTOR', 'MEMORY STATS', 'MEMORY DOCTOR', 'CLIENT LIST', 'CLIENT ID', 'CLIENT INFO', 'CLIENT SETNAME', 'COMMAND COUNT', 'CLUSTER INFO', 'CLUSTER NODES', 'CLUSTER MYID']);
const REDIS_DATA = new Set(['SELECT', 'SCAN', 'TYPE', 'TTL', 'PTTL', 'EXISTS', 'RANDOMKEY', 'MEMORY USAGE', 'OBJECT ENCODING', 'OBJECT IDLETIME', 'OBJECT FREQ', 'SLOWLOG GET', 'GET', 'STRLEN', 'GETRANGE', 'LLEN', 'LRANGE', 'LINDEX', 'SCARD', 'SSCAN', 'SISMEMBER', 'ZCARD', 'ZRANGE', 'ZSCAN', 'ZSCORE', 'ZCOUNT', 'HLEN', 'HSCAN', 'HGET', 'HEXISTS', 'XLEN', 'XRANGE', 'XREVRANGE', 'XINFO STREAM', 'XINFO GROUPS', 'XINFO CONSUMERS', 'PFCOUNT', 'BITCOUNT']);
const REDIS_EXPORT = new Set(['SYNC', 'REPLCONF RDB-ONLY']);
const REDIS_CONFIG_HIDDEN = /pass|auth|secret|key(?!space)|user|acl|\*|\?|\[/i;

export function redisGrant(args) {
  const name = String(args[0] ?? '').toUpperCase();
  const pair = `${name} ${String(args[1] ?? '').toUpperCase()}`;
  if (pair === 'CONFIG GET') return args.length === 3 && !REDIS_CONFIG_HIDDEN.test(String(args[2])) ? 'observe' : null;
  if (name === 'REPLCONF' && args.length !== 3) return null;
  if (REDIS_OBSERVE.has(name) || REDIS_OBSERVE.has(pair)) return 'observe';
  if (REDIS_DATA.has(name) || REDIS_DATA.has(pair)) return 'data';
  if (REDIS_EXPORT.has(name) || REDIS_EXPORT.has(pair)) return 'export';
  return null;
}

const INBOX = /^_INBOX\.[A-Za-z0-9]{8,}(\.[A-Za-z0-9*>]+)*$/;
const NATS_OBSERVE = /^\$JS\.API\.(INFO|STREAM\.(LIST|NAMES|INFO\.[^.\s]+)|CONSUMER\.(LIST|NAMES)\.[^.\s]+|CONSUMER\.INFO\.[^.\s]+\.[^\s]+)$/;
const NATS_DATA = /^\$JS\.API\.(STREAM\.MSG\.GET\.[^.\s]+|DIRECT\.GET\.[^\s]+)$/;
const NATS_EXPORT = /^(\$JS\.API\.STREAM\.SNAPSHOT\.[^.\s]+|\$JS\.SNAPSHOT\.ACK\.[^\s]+)$/;

export function natsGrant(subject) {
  if (/[*>\s]/.test(subject)) return null;
  if (NATS_OBSERVE.test(subject)) return 'observe';
  if (NATS_DATA.test(subject)) return 'data';
  if (NATS_EXPORT.test(subject)) return 'export';
  return null;
}

export function snapshotRequest(body) {
  try {
    const { deliver_subject, no_consumers, chunk_size, window_size, jsck } = JSON.parse(body.toString('utf8'));
    if (typeof deliver_subject !== 'string' || !INBOX.test(deliver_subject)) return null;
    return Buffer.from(JSON.stringify({ deliver_subject, no_consumers: Boolean(no_consumers), chunk_size: Number(chunk_size) || undefined, window_size: Number(window_size) || undefined, jsck: Boolean(jsck) }));
  } catch {
    return null;
  }
}

export function maskCommand(parts) {
  const all = (Array.isArray(parts) ? parts : [parts]).map((item) => String(item ?? '')).filter(Boolean);
  if (!all.length) return all;
  const [program, ...rest] = all[0].trim().split(/\s+/);
  return rest.length || all.length > 1 ? [program, MASK] : [program];
}

const maskPairs = (pairs) => (pairs ?? []).map((line) => `${String(line).split('=')[0]}=${MASK}`);
const maskValues = (values, shown) => values && Object.fromEntries(Object.entries(values).map(([name, value]) => [name, shown.test(name) ? value : MASK]));
const maskLabels = (labels) => maskValues(labels, /^(com\.docker\.compose\.|org\.opencontainers\.image\.)/);

const IMAGE_TYPES = [
  ['postgres', /(^|\/)(postgres|postgis|pgvector|timescaledb[\w-]*|supabase-postgres)([:@]|$)/i],
  ['redis', /(^|\/)(redis|redis-stack[\w-]*|valkey|keydb|dragonfly)([:@]|$)/i],
  ['clickhouse', /(^|\/)clickhouse[\w-]*([:@]|$)/i],
  ['nats', /(^|\/)nats([:@]|$)/i],
  ['zitadel', /(^|\/)zitadel([:@]|$)/i],
];
const UNIT_TYPES = [
  ['postgres', /^postgres(ql)?([@.-]|$)/i],
  ['redis', /^(redis|valkey|keydb)([@.-]|$)/i],
  ['clickhouse', /^clickhouse([@.-]|$)/i],
  ['nats', /^nats([@.-]|$)/i],
  ['zitadel', /^zitadel([@.]|$)/i],
];
const typeOf = (types, text) => types.find(([, pattern]) => pattern.test(text))?.[0] ?? 'app';
const TYPE_PORTS = {
  postgres: [{ port: 5432, guard: 'postgres' }],
  redis: [{ port: 6379, guard: 'redis' }],
  clickhouse: [{ port: 8123, guard: 'clickhouse' }],
  nats: [
    { port: 8222, guard: 'nats-monitor' },
    { port: 4222, guard: 'nats' },
  ],
  zitadel: [{ port: 8080, guard: 'zitadel' }],
  app: [],
};
const TYPE_LOGIN = {
  postgres: { user: '${POSTGRES_USER:-postgres}', password: '${POSTGRES_PASSWORD:-}', database: '${POSTGRES_DB:-}' },
  redis: { user: '', password: '${REDIS_PASSWORD:-}' },
  clickhouse: { user: '${CLICKHOUSE_USER:-default}', password: '${CLICKHOUSE_PASSWORD:-}' },
  nats: { user: '${NATS_USER:-}', password: '${NATS_PASSWORD:-}', token: '${NATS_TOKEN:-}' },
};

export function fillIn(template, values) {
  return String(template ?? '').replace(/\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g, (_all, name, fallback) => (values[name] === undefined || values[name] === '' ? (fallback ?? '') : values[name]));
}

function argumentOf(args, ...names) {
  for (const [index, item] of (args ?? []).entries()) {
    for (const name of names) {
      if (item === name) return args[index + 1] ?? '';
      if (String(item).startsWith(`${name}=`)) return String(item).slice(name.length + 1);
    }
  }
  return '';
}

function envOf(inspect) {
  return Object.fromEntries((inspect.Config?.Env ?? []).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
}

function membersOf(list) {
  return (Array.isArray(list) ? list : []).flatMap((text) => {
    const [, kind, value] = MEMBER.exec(text) ?? [];
    if (!kind) return [];
    const pattern = new RegExp(`^${value.split('*').map((part) => part.replace(/[.]/g, '\\.')).join('.*')}$`);
    return [{ text, kind, value, fits: (name) => pattern.test(name) }];
  });
}

const fitting = (text) => text.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 80) || 'service';

function spanOf(ms) {
  const [size, word] = ms >= 172_800_000 ? [86_400_000, 'days'] : ms >= 7_200_000 ? [3_600_000, 'hours'] : ms >= 120_000 ? [60_000, 'minutes'] : [1_000, 'seconds'];
  return `${Math.max(1, Math.floor(ms / size))} ${word}`;
}

class Docker {
  constructor(socketPath) {
    this.socketPath = socketPath;
    this.renewed = new Map();
  }

  async list() {
    if (!this.socketPath) return [];
    const seen = new Set();
    return (await this.json('/containers/json?all=true')).flatMap((raw) => {
      const labels = raw.Labels ?? {};
      const swarm = labels['com.docker.swarm.service.name'] ?? '';
      const project = labels['com.docker.compose.project'] ?? '';
      const stack = labels['com.docker.stack.namespace'] ?? '';
      const name = String(raw.Names?.[0] ?? '').replace(/^\//, '');
      const former = swarm && seen.has(swarm) && ['exited', 'dead'].includes(raw.State);
      if (swarm) seen.add(swarm);
      if (former || labels['access.spec'] || labels['com.docker.compose.oneoff'] === 'True') return [];
      const base = labels['com.docker.compose.service'] || (stack && swarm.startsWith(`${stack}_`) ? swarm.slice(stack.length + 1) : swarm) || name;
      const belongs = (member) => (member.kind === 'project' ? project === member.value : member.kind === 'stack' ? stack === member.value : member.kind === 'container' && member.fits(name));
      return [{ engine: this, id: raw.Id, name, base, place: project || stack, group: project ? `project:${project}` : stack ? `stack:${stack}` : 'container:', swarm, image: raw.Image, type: typeOf(IMAGE_TYPES, raw.Image ?? ''), state: raw.State, status: raw.Status, raw, belongs }];
    });
  }

  inspect(item) {
    return this.json(`/containers/${item.id}/json`);
  }

  stats(item, quick) {
    return this.json(`/containers/${item.id}/stats?stream=false${quick ? '&one-shot=1' : ''}`, { timeoutMs: quick ? 10_000 : 30_000 });
  }

  async files(item, path) {
    const response = await this.request(`/containers/${item.id}/archive?path=${encodeURIComponent(path)}`, { timeoutMs: 30_000 });
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > CONFIG_LIMIT) throw new Error('The configuration is too large to be read.');
      chunks.push(chunk);
    }
    return response.statusCode === 200 ? Buffer.concat(chunks) : null;
  }

  async top(item) {
    const value = await this.json(`/containers/${item.id}/top`);
    const at = (value.Titles ?? []).findIndex((title) => /^(cmd|command)$/i.test(title));
    return { ...value, Processes: (value.Processes ?? []).map((row) => row.map((cell, index) => (index === at ? String(cell).split(' ')[0] : cell))) };
  }

  async logs(item, query) {
    const upstream = await this.request(`/containers/${item.id}/logs?${query}`, { timeoutMs: 60_000 });
    return { status: upstream.statusCode ?? 502, type: upstream.headers['content-type'], stream: upstream };
  }

  async act(item, action) {
    if (!item.swarm) return this.json(`/containers/${item.id}/${action}${action === 'start' ? '' : '?t=30'}`, { method: 'POST', timeoutMs: 120_000 });
    if (action !== 'restart') throw new Refused(`${item.base} runs in a Swarm, which starts and stops it itself. It can be restarted from here.`);
    if (Date.now() - (this.renewed.get(item.swarm) ?? 0) < 30_000) return null;
    const { ID, Version, Spec } = await this.json(`/services/${encodeURIComponent(item.swarm)}`);
    this.renewed.set(item.swarm, Date.now());
    return this.json(`/services/${ID}/update?version=${Version.Index}`, { method: 'POST', body: { ...Spec, TaskTemplate: { ...Spec.TaskTemplate, ForceUpdate: (Spec.TaskTemplate?.ForceUpdate ?? 0) + 1 } }, timeoutMs: 60_000 });
  }

  async address(item, inspect) {
    const mode = inspect.HostConfig?.NetworkMode ?? '';
    if (mode === 'host') return '127.0.0.1';
    if (mode.startsWith('container:')) return this.address(item, await this.json(`/containers/${encodeURIComponent(mode.slice(10))}/json`));
    if (item.swarm) {
      const bridge = await this.json('/networks/docker_gwbridge').catch(() => null);
      const own = bridge?.Containers?.[inspect.Id]?.IPv4Address?.split('/')[0];
      if (own) return own;
    }
    return Object.values(inspect.NetworkSettings?.Networks ?? {}).map((network) => network.IPAddress || network.GlobalIPv6Address).find(Boolean) ?? null;
  }

  request(path, { method = 'GET', body, timeoutMs = 20_000, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const request = http.request({ socketPath: this.socketPath, path, method, headers: { host: 'docker', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers } }, resolve);
      request.setTimeout(timeoutMs, () => request.destroy(new Error('Docker did not answer in time.')));
      request.once('error', reject);
      request.end(data);
    });
  }

  async json(path, options) {
    const response = await this.request(path, options);
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    let value = null;
    try {
      value = text ? JSON.parse(text) : null;
    } catch {
      value = null;
    }
    if (response.statusCode >= 300 && response.statusCode !== 304) throw new Error(plainText(value?.message ?? text, 300) || `Docker answered ${response.statusCode}.`);
    return value;
  }
}

const toolEnv = () => ({ PATH: process.env.PATH, LC_ALL: 'C', SYSTEMD_COLORS: '0' });

function ask(program, args, timeoutMs = 20_000) {
  return new Promise((resolve, reject) => {
    execFile(program, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: toolEnv() }, (error, stdout, stderr) => (error ? reject(new Error(plainText(stderr, 300) || plainText(error.message, 300))) : resolve(stdout)));
  });
}

export function unitBlocks(text) {
  return text
    .split(/\n{2,}/)
    .map((block) => {
      const held = {};
      for (const line of block.split('\n')) {
        const at = line.indexOf('=');
        if (at < 1) continue;
        const key = line.slice(0, at);
        held[key] = key in held ? `${held[key]}\n${line.slice(at + 1)}` : line.slice(at + 1);
      }
      return held;
    })
    .filter((held) => held.Id);
}

export function unitWords(text) {
  return [...text.matchAll(/(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"']+))+/g)].map(([word]) => word.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (_all, double, single) => double?.replace(/\\(.)/g, '$1') ?? single));
}

export function envLines(text) {
  return text.replace(/\\\r?\n/g, '').split(/\r?\n/).flatMap((line) => {
    const [, name, value = ''] = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
    return name ? [`${name}=${/^"(.*)"$/.exec(value)?.[1].replace(/\\(.)/g, '$1') ?? /^'(.*)'$/.exec(value)?.[1] ?? value}`] : [];
  });
}

export function unitState(held) {
  const code = Number(held.ExecMainStatus) || 0;
  if (held.ActiveState === 'failed') return { state: 'dead', code: code || 1 };
  if (held.SubState === 'auto-restart') return { state: 'restarting', code };
  if (held.SubState === 'exited') return { state: 'exited', code: 0 };
  if (held.ActiveState === 'inactive') return { state: 'exited', code: held.Type === 'oneshot' || !held.UnitFileState?.startsWith('enabled') ? 0 : code || 143 };
  return { state: 'running', code: 0, starting: held.ActiveState === 'activating' && held.Type !== 'oneshot' };
}

export function journalFrames(line, since = 0, until = Infinity) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  const at = Number(entry.__REALTIME_TIMESTAMP);
  if (!(at / 1e6 >= since && at / 1e6 <= until)) return null;
  const stamp = `${new Date(Math.floor(at / 1000)).toISOString().slice(0, -1)}${String(at % 1000).padStart(3, '0')}000Z`;
  const text = Array.isArray(entry.MESSAGE) ? Buffer.from(entry.MESSAGE).toString('utf8') : String(entry.MESSAGE ?? '');
  const body = Buffer.from(text.split('\n').map((part) => `${stamp} ${part}\n`).join(''));
  return Buffer.concat([Buffer.from([Number(entry.PRIORITY) <= 4 ? 2 : 1, 0, 0, 0]), u32(body.length), body]);
}

async function processorTicks() {
  const line = (await readFile('/proc/stat', 'utf8')).split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  return { at: Date.now(), idle: line[3] + (line[4] ?? 0), total: line.slice(0, 8).reduce((sum, value) => sum + value, 0), steal: line[7] ?? 0 };
}

const amountOf = (text) => (/^\d{1,18}$/.test(text ?? '') ? Number(text) : null);

class Units {
  constructor() {
    this.samples = new Map();
  }

  async show(names, fields) {
    return unitBlocks(await ask('systemctl', ['show', ...fields.flatMap((field) => ['-p', field]), '--', ...names]));
  }

  async list(members) {
    const names = members.filter((member) => member.kind === 'unit').map(({ value }) => (/\.(service|timer|socket|path|target|mount)$/.test(value) ? value : `${value}.service`));
    if (!names.length) return [];
    const clock = Number(process.hrtime.bigint() / 1_000n);
    const found = new Map((await this.show(names, ['Id', 'LoadState', 'ActiveState', 'SubState', 'Type', 'UnitFileState', 'ExecMainStatus', 'ActiveEnterTimestampMonotonic', 'InactiveEnterTimestampMonotonic'])).filter((held) => held.LoadState !== 'not-found').map((held) => [held.Id, held]));
    return [...found.values()].map((held) => {
      const { state, code, starting } = unitState(held);
      const since = amountOf(state === 'running' ? held.ActiveEnterTimestampMonotonic : held.InactiveEnterTimestampMonotonic);
      const span = since ? (clock - since) / 1_000 : null;
      const name = held.Id.replace(/\.service$/, '');
      const id = sha256(`unit:${held.Id}`).toString('hex');
      const status = state === 'running' ? `Up${span === null ? '' : ` ${spanOf(span)}`}${starting ? ' (health: starting)' : ''}` : `${state === 'restarting' ? 'Restarting' : 'Exited'} (${code})${span === null ? '' : ` ${spanOf(span)} ago`}`;
      const raw = { Id: id, Names: [`/${name}`], Image: 'systemd', ImageID: '', Command: '', Created: Math.floor((Date.now() - (span ?? 0)) / 1_000), State: state, Status: status, Ports: [], Labels: {} };
      return { engine: this, id, unit: held.Id, name, base: name, place: '', group: 'unit:', image: 'systemd', type: typeOf(UNIT_TYPES, name), state, status, raw, belongs: (member) => member.kind === 'unit' && (member.fits(held.Id) || member.fits(name)) };
    });
  }

  async inspect(item) {
    const [held] = await this.show([item.unit], ['Id', 'ActiveState', 'SubState', 'Type', 'UnitFileState', 'ExecMainStatus', 'MainPID', 'NRestarts', 'Restart', 'MemoryMax', 'Environment', 'EnvironmentFiles', 'ExecStart', 'ActiveEnterTimestampMonotonic']);
    if (!held) throw new Error(`${item.name} is not known to this server.`);
    const { state, code, starting } = unitState(held);
    const files = (held.EnvironmentFiles ?? '').split('\n').map((line) => line.replace(/ \(ignore_errors=\w+\)$/, '')).filter((file) => file.startsWith('/'));
    const read = await Promise.all(files.map((file) => readFile(file, 'utf8').then(envLines, () => [])));
    const since = amountOf(held.ActiveEnterTimestampMonotonic);
    return {
      Id: item.id,
      Name: `/${item.name}`,
      Image: '',
      RestartCount: amountOf(held.NRestarts) ?? 0,
      State: { Status: state, Running: state === 'running', ExitCode: code, Pid: amountOf(held.MainPID) ?? 0, StartedAt: state === 'running' && since ? new Date(Date.now() - (Number(process.hrtime.bigint() / 1_000n) - since) / 1_000).toISOString() : null, ...(starting ? { Health: { Status: 'starting' } } : {}) },
      Config: { Image: 'systemd', Env: [...unitWords(held.Environment ?? '').filter((word) => /^[A-Za-z_]\w*=/.test(word)), ...read.flat()], Cmd: unitWords(/argv\[\]=(.*?) ; /.exec(held.ExecStart ?? '')?.[1] ?? ''), Labels: {} },
      HostConfig: { NetworkMode: 'host', RestartPolicy: { Name: held.Restart === 'always' ? 'always' : 'no' }, Memory: amountOf(held.MemoryMax) ?? 0 },
      Mounts: [],
      NetworkSettings: { Networks: {} },
    };
  }

  async sample(item) {
    const [[held], ticks] = await Promise.all([this.show([item.unit], ['Id', 'CPUUsageNSec', 'MemoryCurrent', 'MemoryMax', 'ControlGroup']), processorTicks().catch(() => null)]);
    const cache = /^inactive_file (\d+)$/m.exec(await readFile(`/sys/fs/cgroup${held.ControlGroup}/memory.stat`, 'utf8').catch(() => ''))?.[1];
    return { at: Date.now(), used: ticks && amountOf(held.CPUUsageNSec), system: ticks && ticks.total * 1e7, memory: amountOf(held.MemoryCurrent), limit: amountOf(held.MemoryMax) ?? os.totalmem(), cache: Number(cache ?? 0) };
  }

  async stats(item, quick) {
    let now = await this.sample(item);
    let before = this.samples.get(item.id);
    if (!quick && (!before || now.at - before.at < 1_000 || now.at - before.at > 300_000)) {
      before = now;
      await wait(1_000);
      now = await this.sample(item);
    }
    this.samples.set(item.id, now);
    const usage = (sample) => (!sample || sample.used === null ? {} : { cpu_usage: { total_usage: sample.used }, system_cpu_usage: sample.system, online_cpus: os.cpus().length });
    return { read: new Date(now.at).toISOString(), cpu_stats: usage(now), precpu_stats: now.used === null ? {} : usage(before), memory_stats: now.memory === null ? {} : { usage: now.memory, limit: now.limit, stats: { inactive_file: now.cache } } };
  }

  files(_item, path) {
    const at = path.lastIndexOf('/');
    return new Promise((resolve, reject) => {
      execFile('tar', ['-cf', '-', '-C', path.slice(0, at) || '/', path.slice(at + 1)], { timeout: 20_000, maxBuffer: CONFIG_LIMIT, encoding: 'buffer', env: toolEnv() }, (error, stdout) => {
        if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') reject(new Error('The configuration is too large to be read.'));
        else resolve(stdout?.length > 1024 ? stdout : null);
      });
    });
  }

  async top(item) {
    const [held] = await this.show([item.unit], ['Id', 'ControlGroup']);
    const pids = held?.ControlGroup ? (await readFile(`/sys/fs/cgroup${held.ControlGroup}/cgroup.procs`, 'utf8').catch(() => readFile(`/sys/fs/cgroup/systemd${held.ControlGroup}/cgroup.procs`, 'utf8'))).split('\n').filter(Boolean) : [];
    const rows = await Promise.all(
      pids.slice(0, 200).map(async (pid) => {
        const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
        const field = (name) => new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(status)?.[1] ?? '';
        return [pid, field('PPid'), field('Uid'), field('Name')];
      }),
    );
    return { Titles: ['PID', 'PPID', 'UID', 'CMD'], Processes: rows.filter((row) => row[3]) };
  }

  async logs(item, query) {
    const [since, until] = ['since', 'until'].map((name) => Number(query.get(name)) || null);
    const child = spawn('journalctl', ['-u', item.unit, '--no-pager', '-o', 'json', '--output-fields=MESSAGE,PRIORITY', '-n', query.get('tail'), ...(since ? [`--since=@${Math.floor(since)}`] : []), ...(until ? [`--until=@${Math.ceil(until)}`] : [])], { stdio: ['ignore', 'pipe', 'ignore'], env: toolEnv() });
    await once(child, 'spawn');
    const frames = async function* () {
      for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
        const frame = journalFrames(line, since ?? 0, until ?? Infinity);
        if (frame) yield frame;
      }
    };
    const stream = Readable.from(frames(), { objectMode: false });
    stream.once('close', () => child.kill());
    return { status: 200, type: 'application/vnd.docker.multiplexed-stream', stream };
  }

  act(item, action) {
    return ask('systemctl', [action, '--', item.unit], 120_000);
  }

  address() {
    return '127.0.0.1';
  }
}

export class Places {
  constructor({ docker, units, profile, policy, file }) {
    Object.assign(this, { docker, units, profile, policy, file });
    this.at = 0;
    this.asked = 0;
    this.answered = 0;
    this.list = [];
    this.looking = null;
    this.inspected = new Map();
  }

  containers(fresh = false) {
    if (fresh) return this.look();
    if (Date.now() - this.at < 5_000) return Promise.resolve(this.list);
    this.looking ??= this.look().finally(() => (this.looking = null));
    return this.looking;
  }

  async look() {
    const members = membersOf(this.policy().members);
    this.asked += 1;
    const turn = this.asked;
    this.book ??= readFile(this.file ?? '', 'utf8').then((text) => new Map(Object.entries(JSON.parse(text)).filter(([, value]) => value?.owner && value.member))).catch(() => new Map());
    const [book, ...found] = await Promise.all([this.book, members.some(({ kind }) => kind !== 'unit') ? this.docker.list() : [], members.some(({ kind }) => kind === 'unit') && this.units ? this.units.list(members) : []]);
    if (turn < this.answered) return this.list;
    this.answered = turn;
    this.list = this.named(book, members, found.flat().map((item) => ({ item, at: members.findIndex((member) => item.belongs(member)) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at));
    this.at = Date.now();
    return this.list;
  }

  named(book, members, found) {
    const held = JSON.stringify([...book]);
    for (const [name, { member }] of book) if (!members.some(({ text }) => text === member)) book.delete(name);
    const given = new Map([...book].map(([name, { owner }]) => [owner, name]));
    const taken = new Set([...BUILT_IN, ...[...book.keys()].map((name) => name.toLowerCase())]);
    const list = found.map(({ item, at }) => {
      const owner = `${item.group}/${item.base}`;
      let service = given.get(owner);
      if (!service) {
        service = fitting(item.base);
        for (let turn = 1; taken.has(service.toLowerCase()); turn += 1) service = fitting(`${item.place || item.group.split(':')[0]}${turn > 1 ? turn : ''}-${item.base}`);
        given.set(owner, service);
        taken.add(service.toLowerCase());
        book.set(service, { owner, member: members[at].text });
      }
      return { ...item, service };
    });
    const text = JSON.stringify([...book]);
    if (this.file && text !== held) this.writing = (this.writing ?? Promise.resolve()).then(() => writeFile(this.file, JSON.stringify(Object.fromEntries(book)), { mode: 0o600 })).catch((error) => console.error(`The names of the services could not be kept: ${error.message}`));
    return list;
  }

  async inspect(container) {
    const known = this.inspected.get(container.id);
    if (known && Date.now() - known.at < 5_000) return known.value;
    const value = await container.engine.inspect(container);
    if (this.inspected.size > 300) this.inspected.clear();
    this.inspected.set(container.id, { at: Date.now(), value });
    return value;
  }

  entries() {
    return (this.profile()?.services ?? []).filter((item) => item && typeof item.name === 'string');
  }

  concealed() {
    const asked = new Set(this.policy().hidden ?? []);
    const out = new Set(asked);
    for (const entry of this.entries()) if (entry.hidden || asked.has(entry.name)) out.add(entry.container ?? entry.name);
    return out;
  }

  async services(every = false) {
    const containers = await this.containers();
    const hidden = every ? new Set() : this.concealed();
    const out = [];
    const taken = new Set();
    const named = this.entries();
    for (const entry of named) {
      const from = entry.container ?? entry.name;
      taken.add(from);
      if (hidden.has(entry.name) || hidden.has(from)) continue;
      out.push(this.describe(entry, containers.filter((item) => item.service === from)));
    }
    for (const service of new Set(containers.map((item) => item.service))) {
      if (taken.has(service) || hidden.has(service)) continue;
      const own = containers.filter((item) => item.service === service);
      out.push(this.describe({ name: service, container: service, type: own[0].type }, own));
    }
    return out;
  }

  describe(entry, containers) {
    const type = TYPE_PORTS[entry.type] ? entry.type : 'app';
    const ports = [
      ...TYPE_PORTS[type].map((item) => ({ port: (item.guard === 'nats-monitor' ? entry.monitor : entry.port) ?? item.port, guard: item.guard })),
      ...(entry.http ?? []).map((item) => ({ port: item.port, guard: 'http', paths: item.paths ?? ['/health'], hostname: item.hostname })),
      ...(entry.open ?? []).map((port) => ({ port, guard: 'open' })),
    ];
    const running = containers.filter((item) => item.state === 'running');
    return {
      name: entry.name,
      title: plainText(entry.title ?? '', 80),
      type,
      container: entry.container ?? entry.name,
      project: containers[0]?.place ?? '',
      host: entry.host ?? '',
      kept: entry.data === false,
      unit: containers.length > 0 && containers.every((item) => item.unit),
      ports,
      state: entry.host ? 'external' : running.length ? 'running' : containers.length ? containers[0].state : 'missing',
      status: plainText(running[0]?.status ?? containers[0]?.status ?? '', 80),
      up: running.length,
      code: Number(/^Exited \((\d{1,3})\)/.exec(running.length ? '' : (containers[0]?.status ?? ''))?.[1] ?? NaN),
      containers,
      entry,
    };
  }

  async find(name, port) {
    const service = (await this.services()).find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (!service) throw new Refused(`${name} is not one of the services that may be reached.`);
    const door = service.ports.find((item) => item.port === port);
    if (!door) throw new Refused(`Port ${port} of ${name} may not be reached.`);
    return { service, door };
  }

  async address(service) {
    if (service.host) return service.host;
    const container = service.containers.find((item) => item.state === 'running');
    if (!container) throw new Error(`${service.name} is not running.`);
    const address = await container.engine.address(container, await this.inspect(container));
    if (!address) throw new Error(`${service.name} has no address on this server.`);
    return address;
  }

  async outside(service) {
    const container = service.type === 'zitadel' ? (service.containers.find((item) => item.state === 'running') ?? service.containers[0]) : null;
    const values = container ? envOf(await this.inspect(container)) : {};
    const host = plainText(values.ZITADEL_EXTERNALDOMAIN ?? '', 200);
    if (!/^[A-Za-z0-9.-]+$/.test(host)) return { host: '', url: '' };
    const secure = !/^(false|f|0)$/i.test(values.ZITADEL_EXTERNALSECURE ?? '');
    const port = Number(values.ZITADEL_EXTERNALPORT) || 8080;
    const place = port === (secure ? 443 : 80) ? host : `${host}:${port}`;
    return { host: place, url: `${secure ? 'https' : 'http'}://${place}` };
  }

  async login(service) {
    const template = { ...(TYPE_LOGIN[service.type] ?? {}), ...Object.fromEntries(['user', 'password', 'database', 'token'].filter((key) => service.entry[key] !== undefined).map((key) => [key, service.entry[key]])) };
    let values = {};
    let args = [];
    const container = service.containers.find((item) => item.state === 'running');
    if (container) {
      const inspect = await this.inspect(container);
      values = envOf(inspect);
      args = [...(inspect.Config?.Entrypoint ?? []), ...(inspect.Config?.Cmd ?? [])].flatMap((item) => String(item).split(/\s+/));
    }
    const from = service.entry.from ? (await this.containers()).find((item) => item.service === service.entry.from && item.state === 'running') : null;
    if (from) values = { ...values, ...envOf(await this.inspect(from)) };
    const out = Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillIn(value, values)]));
    const argument = (...names) => argumentOf(args, ...names).replace(/^["']|["']$/g, '').replace(/^\$\{?(\w+)\}?$/, (_all, name) => values[name] ?? '');
    if (service.type === 'redis' && !out.password) out.password = argument('--requirepass');
    if (service.type === 'nats' && !out.user && !out.token) Object.assign(out, { user: argument('--user', '-user'), password: argument('--pass', '-pass'), token: argument('--auth', '-auth') });
    if (service.type === 'postgres' && !out.database) out.database = out.user;
    return out;
  }
}

function pgMessage(type, body) {
  const head = Buffer.alloc(type ? 5 : 4);
  if (type) head.write(type, 0, 'latin1');
  head.writeInt32BE(body.length + 4, type ? 1 : 0);
  return Buffer.concat([head, body]);
}

const zero = (text) => Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([0])]);

function pgError(message, code = '42501') {
  return pgMessage('E', Buffer.concat([zero('SFATAL'), zero('VFATAL'), zero(`C${code}`), zero(`M${plainText(message, 500)}`), Buffer.from([0])]));
}

function pgFields(body) {
  const out = {};
  let at = 0;
  while (at < body.length && body[at]) {
    const end = body.indexOf(0, at + 1);
    if (end === -1) break;
    out[String.fromCharCode(body[at])] = body.toString('utf8', at + 1, end);
    at = end + 1;
  }
  return out;
}

function pgPairs(body) {
  const parts = body.toString('utf8').split('\0');
  const out = {};
  for (let index = 0; index + 1 < parts.length && parts[index]; index += 2) out[parts[index]] = parts[index + 1];
  return out;
}

function xor(a, b) {
  return Buffer.from(a.map((byte, index) => byte ^ b[index]));
}

export function scramVerifier(password, salt = randomBytes(16), rounds = 4096) {
  const salted = pbkdf2Sync(password.normalize('NFKC'), salt, rounds, 32, 'sha256');
  return `SCRAM-SHA-256$${rounds}:${b64(salt)}$${b64(sha256(hmac(salted, 'Client Key')))}:${b64(hmac(salted, 'Server Key'))}`;
}

async function pgScram(socket, reader, password) {
  const nonce = b64(randomBytes(18));
  const bare = `n=,r=${nonce}`;
  const first = Buffer.from(`n,,${bare}`);
  const size = Buffer.alloc(4);
  size.writeInt32BE(first.length, 0);
  socket.write(pgMessage('p', Buffer.concat([zero('SCRAM-SHA-256'), size, first])));
  const challenge = await pgNext(reader);
  if (challenge.type === 'E') throw new Error(pgFields(challenge.body).M);
  const server = challenge.body.toString('utf8', 4);
  const parts = Object.fromEntries(server.split(',').map((item) => [item[0], item.slice(2)]));
  if (!parts.r?.startsWith(nonce)) throw new Error('PostgreSQL answered the login with something else.');
  const salted = pbkdf2Sync(password.normalize('NFKC'), unb64(parts.s), Number(parts.i), 32, 'sha256');
  const clientKey = hmac(salted, 'Client Key');
  const final = `c=biws,r=${parts.r}`;
  const all = `${bare},${server},${final}`;
  const proof = b64(xor(clientKey, hmac(sha256(clientKey), all)));
  socket.write(pgMessage('p', Buffer.from(`${final},p=${proof}`)));
  const end = await pgNext(reader);
  if (end.type === 'E') throw Object.assign(new Error(pgFields(end.body).M), { code: pgFields(end.body).C });
  const signature = /v=([^,]+)/.exec(end.body.toString('utf8', 4))?.[1] ?? '';
  const wanted = hmac(hmac(salted, 'Server Key'), all);
  if (unb64(signature).length !== 32 || !timingSafeEqual(unb64(signature), wanted)) throw new Error('PostgreSQL could not prove that it knows the password.');
}

async function pgNext(reader) {
  const head = await reader.take(5);
  if (!head) throw new Error('PostgreSQL closed the connection.');
  const length = head.readInt32BE(1);
  return { type: String.fromCharCode(head[0]), body: Buffer.from((await reader.take(length - 4)) ?? Buffer.alloc(0)) };
}

async function pgConnect({ host, port, user, password, database, name }) {
  const socket = await connectTo(host, port);
  const reader = new Reader(socket);
  const startup = Buffer.concat([Buffer.from([0, 3, 0, 0]), ...Object.entries({ user, database, application_name: name, client_encoding: 'UTF8' }).flatMap(([key, value]) => [zero(key), zero(value)]), Buffer.from([0])]);
  socket.write(pgMessage('', startup));
  const greeting = [];
  try {
    for (;;) {
      const message = await pgNext(reader);
      if (message.type === 'E') throw Object.assign(new Error(pgFields(message.body).M), { code: pgFields(message.body).C });
      if (message.type === 'R') {
        const kind = message.body.readInt32BE(0);
        if (kind === 3) socket.write(pgMessage('p', zero(password)));
        else if (kind === 5) {
          const inner = createHash('md5').update(`${password}${user}`).digest('hex');
          socket.write(pgMessage('p', zero(`md5${createHash('md5').update(inner).update(message.body.subarray(4, 8)).digest('hex')}`)));
        } else if (kind === 10) await pgScram(socket, reader, password);
        else if (kind !== 0 && kind !== 12) throw new Error('PostgreSQL asks for a kind of login that is not supported.');
      } else if (message.type === 'S') greeting.push(pgMessage('S', message.body));
      else if (message.type === 'Z') {
        greeting.push(pgMessage('Z', message.body));
        return { socket, reader, greeting: Buffer.concat(greeting) };
      }
    }
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

async function pgRun(connection, sql) {
  connection.socket.write(pgMessage('Q', zero(sql)));
  let failure = null;
  const rows = [];
  for (;;) {
    const message = await pgNext(connection.reader);
    if (message.type === 'E') failure = Object.assign(new Error(pgFields(message.body).M), { code: pgFields(message.body).C });
    else if (message.type === 'D') {
      const values = [];
      let at = 2;
      for (let index = 0; index < message.body.readInt16BE(0); index += 1) {
        const size = message.body.readInt32BE(at);
        at += 4;
        values.push(size < 0 ? null : message.body.toString('utf8', at, at + size));
        at += Math.max(0, size);
      }
      rows.push(values);
    } else if (message.type === 'Z') {
      if (failure) throw failure;
      return rows;
    }
  }
}

export function readerStatements(role, password, data) {
  const each = `FOR s IN SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' LOOP EXECUTE format('GRANT USAGE ON SCHEMA %I TO ${role}', s); EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO ${role}', s); EXECUTE format('GRANT SELECT ON ALL SEQUENCES IN SCHEMA %I TO ${role}', s); END LOOP;`;
  return [
    `DO $do$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role}; END IF; END $do$`,
    `ALTER ROLE ${role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 12 PASSWORD '${scramVerifier(password)}'`,
    `ALTER ROLE ${role} SET default_transaction_read_only = on`,
    `ALTER ROLE ${role} SET standard_conforming_strings = on`,
    `ALTER ROLE ${role} SET statement_timeout = '10min'`,
    `GRANT pg_read_all_stats, pg_stat_scan_tables TO ${role}`,
    ...(data ? [`DO $do$ DECLARE s text; BEGIN IF current_setting('server_version_num')::int >= 140000 THEN EXECUTE 'GRANT pg_read_all_data TO ${role}'; ELSE ${each} END IF; END $do$`] : []),
  ];
}

class PostgresGuard {
  constructor(places) {
    this.places = places;
    this.readers = new Map();
    this.passwords = new Map();
    this.work = Promise.resolve();
  }

  async admin(service, database) {
    const login = await this.places.login(service);
    const place = { host: await this.places.address(service), port: service.ports.find((item) => item.guard === 'postgres').port };
    return { login, place, open: () => pgConnect({ ...place, user: login.user, password: login.password, database: database || login.database, name: 'onprem-access' }) };
  }

  async reader(service, data, database) {
    const { login, place, open } = await this.admin(service, database);
    if (service.entry.role === 'given') return { ...place, user: login.user, password: login.password, database: login.database };
    const role = data ? DATA_ROLE : READER_ROLE;
    const base = [service.name, place.host, role].join('|');
    const key = [base, data ? database || login.database : ''].join('|');
    const known = this.readers.get(key);
    if (known) return known;
    const password = this.passwords.get(base) ?? randomBytes(24).toString('base64url');
    this.passwords.set(base, password);
    const made = this.work.then(async () => {
      const admin = await open();
      try {
        for (const sql of readerStatements(role, password, data)) await pgRun(admin, sql);
      } finally {
        admin.socket.end();
      }
      return { ...place, user: role, password, database: login.database };
    });
    this.work = made.catch(() => undefined);
    this.readers.set(key, made);
    made.catch(() => this.readers.delete(key));
    return made;
  }

  forget() {
    this.readers.clear();
    this.passwords.clear();
  }

  remove(service, roles = [READER_ROLE, DATA_ROLE]) {
    if (service.entry.role === 'given' || !roles.length) return Promise.resolve();
    const done = this.work.then(() => this.drop(service, roles));
    this.work = done.catch(() => undefined);
    return done;
  }

  async drop(service, roles) {
    const { open } = await this.admin(service, '');
    const admin = await open();
    try {
      for (const role of roles) {
        const found = await pgRun(admin, `SELECT 1 FROM pg_roles WHERE rolname = '${role}'`);
        if (!found.length) continue;
        await pgRun(admin, `ALTER ROLE ${role} NOLOGIN`);
        await pgRun(admin, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${role}'`);
        for (const [name] of await pgRun(admin, `SELECT DISTINCT b.datname FROM pg_shdepend d JOIN pg_database b ON b.oid = d.dbid WHERE d.refclassid = 'pg_authid'::regclass AND d.refobjid = '${role}'::regrole`)) {
          const other = await (await this.admin(service, name)).open();
          await pgRun(other, `DROP OWNED BY ${role}`).finally(() => other.socket.end());
        }
        await pgRun(admin, `DROP OWNED BY ${role}`);
        await pgRun(admin, `DROP ROLE ${role}`);
      }
    } finally {
      admin.socket.end();
      this.forget();
    }
  }

  async serve(channel, { service, allowed, note, by, exporting }) {
    channel.accept();
    const reader = new Reader(channel);
    let startup = null;
    while (!startup) {
      const head = await reader.take(4);
      if (!head) return;
      const length = head.readInt32BE(0);
      if (length < 8 || length > 10_000) throw new Refused('This does not look like PostgreSQL.');
      const body = await reader.take(length - 4);
      const code = body.readInt32BE(0);
      if (code === 80877103 || code === 80877104) channel.write('N');
      else if (code >>> 16 === 3) startup = pgPairs(body.subarray(4));
      else throw new Refused('This does not look like PostgreSQL.');
    }
    let upstream;
    try {
      const data = exporting || allowed.has('data');
      const open = async () => {
        const login = await this.reader(service, data, startup.database);
        const connection = await pgConnect({ ...login, database: startup.database || login.database, name: ascii(`onprem-access ${by}`) });
        await pgRun(connection, 'SET default_transaction_read_only = on; SET standard_conforming_strings = on').catch((error) => {
          connection.socket.destroy();
          throw error;
        });
        return connection;
      };
      upstream = await open().catch((error) => {
        if (error.code !== '28P01' && error.code !== '28000') throw error;
        this.forget();
        return open();
      });
    } catch (error) {
      channel.end(pgError(`PostgreSQL on the server: ${error.message}`, '08006'));
      return;
    }
    const { socket } = upstream;
    channel.once('close', () => socket.destroy());
    channel.write(Buffer.concat([pgMessage('R', Buffer.alloc(4)), upstream.greeting, upstream.reader.rest()]));
    pass(socket, channel);
    for (;;) {
      const head = await reader.take(5);
      if (!head) break;
      const type = String.fromCharCode(head[0]);
      const length = head.readInt32BE(1);
      if (length < 4 || length > 4 * 1024 * 1024) throw new Refused('The message is too large.');
      const bytes = Buffer.concat([head, (await reader.take(length - 4)) ?? Buffer.alloc(0)]);
      if (!'QPBDECSHX'.includes(type)) return this.end(channel, socket, 'This kind of message is not allowed.', note);
      if (type === 'Q' || type === 'P') {
        const before = type === 'Q' ? 4 : bytes.indexOf(0, 5);
        const end = before === -1 ? -1 : bytes.indexOf(0, before + 1);
        if (end === -1) return this.end(channel, socket, 'The message cannot be read.', note);
        const text = bytes.subarray(before + 1, end);
        try {
          checkPostgres(textOf(text), exporting);
        } catch (error) {
          return this.end(channel, socket, error.message, note, text.toString('utf8'));
        }
        note(text.toString('utf8'));
      }
      await writeAll(socket, bytes);
      if (type === 'X') break;
    }
    socket.end();
    return undefined;
  }

  end(channel, socket, message, note, sql) {
    note(sql ?? message, message);
    socket.unpipe(channel);
    socket.destroy();
    channel.end(pgError(message));
  }
}

function respEncode(args) {
  return Buffer.concat([Buffer.from(`*${args.length}\r\n`), ...args.flatMap((item) => [Buffer.from(`$${Buffer.byteLength(item)}\r\n`), Buffer.from(item), Buffer.from('\r\n')])]);
}

async function respCommand(reader) {
  const head = await reader.line(64 * 1024);
  if (head === null) return null;
  if (!head.startsWith('*')) {
    const words = head.trim().split(/\s+/).filter(Boolean);
    return words;
  }
  const count = Number(head.slice(1));
  if (!Number.isInteger(count) || count < 0 || count > 1024) throw new Refused('The command cannot be read.');
  const args = [];
  for (let index = 0; index < count; index += 1) {
    const size = Number((await reader.line(64))?.slice(1));
    if (!Number.isInteger(size) || size < 0 || size > 1024 * 1024) throw new Refused('The command cannot be read.');
    args.push((await reader.take(size)).toString('utf8'));
    await reader.take(2);
  }
  return args;
}

async function respReply(reader, out) {
  const line = await reader.line();
  if (line === null) throw new Error('Redis closed the connection.');
  await out(Buffer.from(`${line}\r\n`));
  const size = Number(line.slice(1));
  if (line[0] === '$' && size >= 0) {
    let left = size + 2;
    while (left > 0) {
      const part = await reader.take(Math.min(left, CHUNK));
      if (!part) throw new Error('Redis closed the connection.');
      await out(Buffer.from(part));
      left -= part.length;
    }
  } else if (line[0] === '*' && size > 0) for (let index = 0; index < size; index += 1) await respReply(reader, out);
  return line;
}

async function serveRedis(channel, { places, service, door, allowed, note }) {
  const login = await places.login(service);
  const socket = await connectTo(await places.address(service), door.port);
  channel.once('close', () => socket.destroy());
  const upstream = new Reader(socket);
  if (login.password) {
    socket.write(respEncode(login.user ? ['AUTH', login.user, login.password] : ['AUTH', login.password]));
    const answer = await respReply(upstream, async () => undefined);
    if (!answer.startsWith('+')) {
      socket.destroy();
      throw new Error(`Redis refused the login of the server: ${plainText(answer.slice(1))}`);
    }
  }
  channel.accept();
  const reader = new Reader(channel);
  const out = (data) => writeAll(channel, data);
  for (;;) {
    const args = await respCommand(reader);
    if (args === null) break;
    if (!args.length) continue;
    const name = args[0].toUpperCase();
    if (name === 'AUTH') {
      await out(Buffer.from('+OK\r\n'));
      continue;
    }
    const grant = redisGrant(args);
    const words = args.join(' ');
    if (!grant || !allowed.has(grant)) {
      note(plainText(words, 200), 'refused');
      await out(Buffer.from(`-NOPERM ${name} is not allowed on this server\r\n`));
      continue;
    }
    note(words);
    socket.write(respEncode(args));
    if (name === 'SYNC') {
      channel.write(upstream.rest());
      pass(socket, channel);
      return;
    }
    await respReply(upstream, out);
    if (name === 'QUIT') break;
  }
  channel.end();
  socket.end();
}

async function serveNats(channel, { places, service, door, allowed, note, by }) {
  const login = await places.login(service);
  const socket = await connectTo(await places.address(service), door.port);
  channel.once('close', () => socket.destroy());
  const upstream = new Reader(socket);
  const hello = await upstream.line();
  if (!hello?.startsWith('INFO ')) throw new Error('This is not a NATS server.');
  const info = JSON.parse(hello.slice(5));
  if (info.tls_required) throw new Error('NATS on the server accepts only TLS, which is not supported here.');
  for (const key of ['connect_urls', 'ws_connect_urls', 'auth_required', 'tls_available', 'tls_verify', 'nonce', 'client_ip', 'ip', 'host']) delete info[key];
  channel.accept();
  channel.write(`INFO ${JSON.stringify({ ...info, host: 'nats', port: door.port })}\r\n`);
  channel.write(upstream.rest());
  pass(socket, channel);
  const reader = new Reader(channel);
  const refuse = (kind, subject) => {
    note(`${kind} ${subject}`, 'refused');
    channel.write(`-ERR 'Permissions Violation for ${kind === 'SUB' ? 'Subscription' : 'Publish'} to "${plainText(subject, 200).replace(/["']/g, '')}"'\r\n`);
  };
  for (;;) {
    const line = await reader.line();
    if (line === null) break;
    if (/[\r\n\0]/.test(line)) throw new Refused('The command cannot be read.');
    const [verb = '', ...rest] = line.trim().split(/[ \t]+/);
    const name = verb.toUpperCase();
    if (name === 'CONNECT') {
      const asked = JSON.parse(line.slice(line.indexOf('{')));
      const connect = { verbose: Boolean(asked.verbose), pedantic: Boolean(asked.pedantic), lang: asked.lang, version: asked.version, protocol: asked.protocol, headers: asked.headers, no_responders: asked.no_responders, echo: asked.echo, tls_required: false, name: ascii(`onprem-access ${by}`) };
      if (login.token) connect.auth_token = login.token;
      else if (login.user) Object.assign(connect, { user: login.user, pass: login.password });
      socket.write(`CONNECT ${JSON.stringify(connect)}\r\n`);
    } else if (name === 'PING' || name === 'PONG') socket.write(`${name}\r\n`);
    else if (name === 'UNSUB') socket.write(`UNSUB ${rest.join(' ')}\r\n`);
    else if (name === 'SUB') {
      if (INBOX.test(rest[0] ?? '') && rest.length === 2) socket.write(`SUB ${rest.join(' ')}\r\n`);
      else refuse('SUB', rest[0]);
    } else if (name === 'PUB' || name === 'HPUB') {
      const sizes = rest.slice(name === 'PUB' ? -1 : -2);
      const [subject = '', reply = '', ...more] = rest.slice(0, -sizes.length);
      const size = Number(sizes.at(-1));
      if (!subject || more.length || sizes.length !== (name === 'PUB' ? 1 : 2) || !sizes.every((item) => /^\d{1,7}$/.test(item)) || size > 1024 * 1024 || Number(sizes[0]) > size) throw new Refused('The message cannot be read.');
      const sent = Buffer.from((await reader.take(size + 2)) ?? []);
      if (sent.length !== size + 2 || sent[size] !== 13 || sent[size + 1] !== 10) throw new Refused('The message cannot be read.');
      const headers = name === 'PUB' ? 0 : Number(sizes[0]);
      const snapshot = subject.startsWith('$JS.API.STREAM.SNAPSHOT.');
      const body = snapshot ? !headers && snapshotRequest(sent.subarray(0, size)) : sent.subarray(0, size);
      const grant = natsGrant(subject);
      if (!grant || !allowed.has(grant) || (reply && !INBOX.test(reply)) || !body) refuse('PUB', subject);
      else {
        if (!subject.startsWith('$JS.SNAPSHOT.ACK.')) note(`${subject} ${plainText(body.subarray(headers).toString('utf8'), 2_000)}`.trim());
        await writeAll(socket, Buffer.concat([Buffer.from(`${name} ${[subject, reply, ...(headers ? [headers] : []), body.length].filter((item) => item !== '').join(' ')}\r\n`), body, Buffer.from('\r\n')]));
      }
    } else if (name) throw new Refused(`${plainText(name, 20)} is not allowed.`);
  }
  socket.end();
}

const contexts = new WeakMap();

function answer(response, status, value, headers = {}) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length, connection: 'close', ...headers });
  response.end(body);
}

async function bodyOf(request, limit = 4 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Refused('The request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function httpDoor(handle) {
  const server = http.createServer((request, response) => {
    const context = contexts.get(request.socket);
    const run = async () => {
      if (!URL.canParse(request.url, 'http://service')) throw new Refused('This address cannot be read.');
      return handle({ request, response, url: new URL(request.url, 'http://service'), ...context });
    };
    run().catch((error) => {
      const refused = error instanceof Refused;
      if (refused) context.note(`${request.method} ${String(request.url).split('?')[0]}`, error.message);
      answer(response, refused ? 403 : 502, { message: plainText(error.message, 500) });
    });
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  server.requestTimeout = 0;
  server.keepAliveTimeout = 30_000;
  return async (channel, context) => {
    contexts.set(channel, context);
    channel.accept();
    server.emit('connection', channel);
  };
}

function relay(target, response, { method = 'GET', path, headers = {}, body, timeoutMs = 120_000, keep = ['content-type'] }) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: target.host, port: target.port, method, path, headers: { ...headers, ...(body ? { 'content-length': body.length } : {}) }, timeout: timeoutMs }, (upstream) => {
      const passed = Object.fromEntries(Object.entries(upstream.headers).filter(([name]) => keep.some((item) => (item.endsWith('*') ? name.startsWith(item.slice(0, -1)) : name === item))));
      response.writeHead(upstream.statusCode ?? 502, { ...passed, connection: 'close' });
      upstream.pipe(response);
      upstream.once('error', reject);
      response.once('close', () => {
        upstream.destroy();
        resolve();
      });
    });
    request.once('timeout', () => request.destroy(new Error('The service did not answer in time.')));
    request.once('error', reject);
    request.end(body);
  });
}

const CH_SETTINGS = new Set(['default_format', 'database', 'query_id', 'wait_end_of_query', 'max_execution_time', 'max_result_rows', 'max_result_bytes', 'result_overflow_mode', 'max_memory_usage', 'limit', 'offset', 'max_threads', 'max_block_size', 'output_format_json_quote_64bit_integers', 'output_format_json_quote_denormals', 'output_format_json_named_tuples_as_objects', 'output_format_native_encode_types_in_binary_format', 'send_progress_in_http_headers', 'http_write_exception_in_output_format', 'date_time_output_format', 'enable_http_compression', 'join_use_nulls', 'readonly', 'buffer_size']);

const serveClickhouse = httpDoor(async ({ request, response, url, places, service, door, allowed, note, exporting }) => {
  if (url.pathname === '/ping') return relay({ host: await places.address(service), port: door.port }, response, { path: '/ping' });
  if (url.pathname !== '/' || !['GET', 'POST'].includes(request.method)) throw new Refused('This address is not allowed.');
  const sql = `${url.searchParams.get('query') ?? ''}${url.searchParams.has('query') ? '\n' : ''}${textOf(await bodyOf(request))}`.trim();
  const grants = exporting ? new Set([...allowed, 'data']) : allowed;
  checkClickhouse(sql, grants, url.searchParams.get('database') ?? '');
  const query = new URLSearchParams();
  for (const [name, value] of url.searchParams) {
    if (name === 'query' || name === 'readonly') continue;
    if (!CH_SETTINGS.has(name) && !name.startsWith('param_')) throw new Refused(`The setting ${plainText(name, 60)} is not allowed.`);
    query.set(name, value);
  }
  query.set('readonly', '1');
  if (!grants.has('data')) query.set('database', 'system');
  note(sql);
  const login = await places.login(service);
  return relay({ host: await places.address(service), port: door.port }, response, {
    method: 'POST',
    path: `/?${query}`,
    body: Buffer.from(sql),
    headers: { 'x-clickhouse-user': login.user, ...(login.password ? { 'x-clickhouse-key': login.password } : {}) },
    timeoutMs: 600_000,
    keep: ['content-type', 'x-clickhouse-*'],
  });
});

const NATS_PAGES = new Set(['/varz', '/connz', '/routez', '/gatewayz', '/leafz', '/subsz', '/accountz', '/accstatz', '/jsz', '/healthz', '/ipqueuesz', '/raftz']);

const serveNatsMonitor = httpDoor(async ({ request, response, url, places, service, door, note }) => {
  if (request.method !== 'GET' || !NATS_PAGES.has(url.pathname)) throw new Refused('This page of NATS is not allowed.');
  note(`GET ${url.pathname}${url.search}`);
  return relay({ host: await places.address(service), port: door.port }, response, { path: `${url.pathname}${url.search}` });
});

const serveHttp = httpDoor(async ({ request, response, url, places, service, door, note }) => {
  const fits = door.paths.some((path) => (path.endsWith('*') ? url.pathname.startsWith(path.slice(0, -1)) : url.pathname === path));
  if (!['GET', 'HEAD'].includes(request.method) || !fits || /%2f|%5c|\\/i.test(url.pathname)) throw new Refused(`${request.method} ${plainText(url.pathname)} is not allowed.`);
  note(`${request.method} ${url.pathname}`);
  return relay({ host: await places.address(service), port: door.port }, response, { method: request.method, path: `${url.pathname}${url.search}`, headers: { host: door.hostname || `${service.host || 'localhost'}:${door.port}` }, timeoutMs: 30_000 });
});

const ZITADEL_PAGES = /^\/(?:debug\/(?:healthz|ready|metrics)|\.well-known\/openid-configuration|admin\/v1\/(?:healthz|instances\/me|smtp|policies\/[a-z_/-]{1,60})|v2\/features\/instance)$/;
const ZITADEL_PEOPLE = /^\/v2\/users\/[A-Za-z0-9_-]{1,100}(?:\/authentication_methods)?$/;
const ZITADEL_LISTS = /^\/(?:admin\/v1\/(?:[a-z_-]{1,40}\/){1,4}_search|v2\/(?:users|users\/(?:pats|keys)\/search|sessions\/search|organizations\/_search)|zitadel\.project\.v2\.ProjectService\/ListProjects|zitadel\.application\.v2\.ApplicationService\/ListApplications|zitadel\.internal_permission\.v2\.InternalPermissionService\/ListAdministrators)$/;

const serveZitadel = httpDoor(async ({ request, response, url, places, service, door, allowed, note, exporting }) => {
  const { method } = request;
  const path = url.pathname;
  const copy = method === 'POST' && path === '/admin/v1/export';
  const personal = (method === 'GET' && ZITADEL_PEOPLE.test(path)) || (method === 'POST' && ZITADEL_LISTS.test(path));
  if (!copy && !personal && !(method === 'GET' && ZITADEL_PAGES.test(path))) throw new Refused(`${method} ${plainText(path)} is not allowed.`);
  if (copy && !exporting) throw new Refused('Taking a copy of ZITADEL needs the permission for copies.');
  if (personal && !allowed.has('data')) throw new Refused('Reading the users and events of ZITADEL is not allowed on this server.');
  const body = method === 'POST' ? await bodyOf(request) : undefined;
  note(`${method} ${path}`);
  const passed = Object.fromEntries(['authorization', 'accept', 'content-type', 'connect-protocol-version', 'x-forwarded-proto'].filter((name) => request.headers[name]).map((name) => [name, request.headers[name]]));
  const host = request.headers['x-zitadel-instance-host'] || (await places.outside(service)).host;
  return relay({ host: await places.address(service), port: door.port }, response, { method, path: `${path}${url.search}`, body, headers: { ...passed, ...(host ? { host, 'x-zitadel-instance-host': host } : {}) }, timeoutMs: copy ? 600_000 : 60_000 });
});

async function serveOpen(channel, { places, service, door, note }) {
  const socket = await connectTo(await places.address(service), door.port);
  note(`connection to port ${door.port}`);
  channel.once('close', () => socket.destroy());
  channel.accept();
  channel.pipe(socket);
  pass(socket, channel);
}

const SECRET_WORD = '(?:passw(?:or)?d(?!less)|passwd|secret|token|api[-_]?key|private[-_]?key|access[-_]?key|credentials?)';
const NAMED = new RegExp(`((?:^|[\\s{;"',(?&])["']?)([\\w.-]*${SECRET_WORD}[\\w.-]*)(["']?(?:\\s*[:=]\\s*|\\s+))("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|[^\\s"';,{}:=][^\\s"';,{}]*)`, 'gim');
const BLOCK = new RegExp(`^([ \\t]*)((?:- )?["']?[\\w.-]*${SECRET_WORD}[\\w.-]*["']?\\s*:\\s*[|>][+-]?\\d*[ \\t]*\\n)((?:\\1[ \\t]+\\S.*(?:\\n|$)|[ \\t]*\\n)+)`, 'gim');
const PLAIN_STARTS = new Set(['min', 'max', 'show', 'hide', 'allow', 'force', 'has', 'is', 'enable', 'disable', 'ignore']);
const PLAIN_ENDS = new Set(['type', 'types', 'attempts', 'failures', 'length', 'lifetime', 'days', 'expiry', 'expiration', 'expires', 'url', 'uri', 'endpoint', 'path', 'file', 'filename', 'name', 'names', 'algorithm', 'policy', 'state', 'count', 'enabled', 'issuer']);
const OPEN_VALUE = /^(?:\$\w+|\$?\{[^}]*\}|on|off|true|false|null|file|\/[\w./-]+|[|>][+-]?\d*)$/i;
const HEADER = /((?:proxy_set_header|add_header|header_up|request_header|http-request\s+set-header|RequestHeader\s+set|set)\s+["']?\$?(?:authorization|x-api-key|x-auth-token|proxy-authorization|cookie|api_?key|token)["']?\s+)("[^"\n]*"|'[^'\n]*'|[^\s;]+)/gim;
const HASHES = /\$(?:2[abxy]|apr1|1|5|6|argon2id?)\$[^\s"';]+|\{SHA\}[A-Za-z0-9+/=]+/g;
const SECRET_FILE = /(^|\/)(\.?htpasswd[^/]*|[^/]*\.(key|p12|pfx|jks|keytab)|acme\.json|id_[a-z0-9]+)$/i;
const TAKEN_OUT = '•••';
const KEY_START = '-----BEGIN PRIVATE KEY-----\n';
const CONFIG_PLACES = ['/etc/nginx', '/usr/local/openresty/nginx/conf', '/etc/traefik', '/etc/caddy', '/usr/local/etc/haproxy', '/etc/haproxy', '/etc/envoy', '/usr/local/apache2/conf', '/etc/apache2', '/etc/httpd'];
const CONFIG_LIMIT = 16 * 1024 * 1024;
const CONFIG_FILE_LIMIT = 1024 * 1024;

function plainSetting(name) {
  if (name.toLowerCase() === 'server_tokens') return true;
  const parts = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return parts.length > 1 && (PLAIN_STARTS.has(parts[0]) || PLAIN_ENDS.has(parts[parts.length - 1]));
}

export function maskConfig(body) {
  return body
    .replace(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g, TAKEN_OUT)
    .replace(HASHES, TAKEN_OUT)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${TAKEN_OUT}`)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@"']*:)[^\s/@"']+@/gi, `$1${TAKEN_OUT}@`)
    .replace(HEADER, (all, name, value) => (/^["']?\$[\w]+["']?$|^["']{2}$|^["']?\{[^}]*\}["']?$/.test(value) ? all : `${name}${TAKEN_OUT}`))
    .replace(/(\bstats\s+auth\s+[^\s:]+:)\S+/g, `$1${TAKEN_OUT}`)
    .replace(BLOCK, (all, indent, head) => (plainSetting(/[\w.-]+/.exec(head.replace(/^- /, ''))?.[0] ?? '') ? all : `${indent}${head}${indent}  ${TAKEN_OUT}\n`))
    .replace(NAMED, (all, lead, name, gap, value) => {
      const quote = /^(["'])[\s\S]*\1$/.exec(value)?.[1] ?? '';
      const text = quote ? value.slice(1, -1) : value;
      return !text || text === TAKEN_OUT || plainSetting(name) || OPEN_VALUE.test(text) ? all : `${lead}${name}${gap}${quote}${TAKEN_OUT}${quote}`;
    });
}

function tarText(block, start, length) {
  const part = block.subarray(start, start + length);
  const end = part.indexOf(0);
  return part.subarray(0, end === -1 ? length : end).toString('utf8');
}

function tarHead(head, size) {
  const block = Buffer.from(head);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  block.write('        ', 148, 'latin1');
  block.write(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return block;
}

const tarFill = (data) => Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);

export function maskArchive(archive) {
  const out = [];
  let before = [];
  let longName = '';
  for (let at = 0; at + 512 <= archive.length; ) {
    const head = archive.subarray(at, at + 512);
    if (head.every((byte) => byte === 0)) break;
    const size = Number.parseInt(tarText(head, 124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || at + 512 + size > archive.length) throw new Error('The configuration could not be read.');
    const data = archive.subarray(at + 512, at + 512 + size);
    const type = String.fromCharCode(head[156] || 48);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x' || type === 'L' || type === 'K') {
      before.push(head, tarFill(data));
      if (type === 'L') longName = data.toString('utf8').replace(/\0+$/, '');
      if (type === 'x') longName = /(?:^|\n)\d+ path=([^\n]*)/.exec(data.toString('utf8'))?.[1] ?? longName;
      continue;
    }
    const name = longName || tarText(head, 0, 100);
    const lead = before;
    before = [];
    longName = '';
    if (type === '1' || type === '2' || type === '5') {
      out.push(...lead, head);
      continue;
    }
    if (type !== '0' || data.includes(0) || size > CONFIG_FILE_LIMIT) continue;
    const text = data.toString('utf8');
    const secret = SECRET_FILE.test(name) || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text);
    const body = Buffer.from(secret ? KEY_START : maskConfig(text));
    out.push(...lead, tarHead(head, body.length), tarFill(body));
  }
  return Buffer.concat([...out, Buffer.alloc(1024)]);
}

export function maskInspect(value, logs = false) {
  const { Config = {}, HostConfig = {}, State = {} } = value;
  return {
    ...value,
    Args: value.Args?.length ? [MASK] : value.Args,
    ProcessLabel: undefined,
    GraphDriver: undefined,
    ExecIDs: undefined,
    State: { ...State, Health: State.Health ? { ...State.Health, Log: (State.Health.Log ?? []).map((item) => (logs ? item : { ...item, Output: MASK })) } : undefined },
    Config: { ...Config, Env: maskPairs(Config.Env), Cmd: Config.Cmd ? maskCommand(Config.Cmd) : null, Entrypoint: Config.Entrypoint ? maskCommand(Config.Entrypoint) : null, Labels: maskLabels(Config.Labels), Healthcheck: Config.Healthcheck ? { ...Config.Healthcheck, Test: maskCommand(Config.Healthcheck.Test) } : undefined },
    HostConfig: { ...HostConfig, LogConfig: HostConfig.LogConfig ? { ...HostConfig.LogConfig, Config: maskValues(HostConfig.LogConfig.Config, /^(max-size|max-file|max-buffer-size|mode|compress)$/) } : undefined, Mounts: HostConfig.Mounts?.map(({ VolumeOptions: _options, ...mount }) => mount), Annotations: undefined, StorageOpt: undefined },
  };
}

function wantedBy(filters) {
  const { label = [], name = [], status = [], id = [], ...rest } = filters ? JSON.parse(filters) : {};
  if (Object.keys(rest).length) throw new Refused(`The filter ${plainText(Object.keys(rest)[0], 40)} is not allowed.`);
  const all = (value) => (Array.isArray(value) ? value : Object.keys(value)).map(String);
  const names = all(name).map((text) => ({ text: text.replace(/^\^/, '').replace(/^\//, '').replace(/\$$/, ''), whole: /^\^.*\$$/.test(text) }));
  return (item) =>
    all(label).every((text) => (text.includes('=') ? item.Labels[text.slice(0, text.indexOf('='))] === text.slice(text.indexOf('=') + 1) : text in item.Labels)) &&
    (!names.length || names.some(({ text, whole }) => item.Names.some((own) => (whole ? own.slice(1) === text : own.includes(text))))) &&
    (!all(status).length || all(status).includes(item.State)) &&
    (!all(id).length || all(id).some((text) => item.Id.startsWith(text)));
}

const serveDocker = httpDoor(async ({ request, response, url, places, docker, allowed, note, act }) => {
  const path = url.pathname.replace(/^\/v\d+\.\d+(?=\/)/, '');
  if (request.method === 'GET' && path === '/version') {
    if (!docker.socketPath) throw new Refused('The product does not use Docker on this server.');
    const value = await docker.json('/version');
    note('version of Docker');
    return answer(response, 200, { Version: value.Version, ApiVersion: value.ApiVersion, MinAPIVersion: value.MinAPIVersion, Os: value.Os, Arch: value.Arch, KernelVersion: value.KernelVersion });
  }
  const hidden = places.concealed();
  const own = (await places.containers(request.method !== 'GET')).filter((item) => !hidden.has(item.service));
  if (request.method === 'GET' && path === '/containers/json') {
    const every = ['true', '1'].includes(url.searchParams.get('all'));
    const wanted = wantedBy(url.searchParams.get('filters'));
    note(docker.socketPath ? 'list of containers' : 'list of services');
    const list = own.map(({ raw, service, place }) => ({ ...raw, Command: maskCommand(raw.Command).join(' '), Labels: { ...maskLabels(raw.Labels), 'com.docker.compose.service': service, 'com.docker.compose.project': place } }));
    return answer(response, 200, list.filter((item) => (every || item.State === 'running') && wanted(item)));
  }
  const match = /^\/containers\/([^/]+)\/(json|logs|stats|top|archive|restart|start|stop)$/.exec(path);
  if (!match) throw new Refused('This request to Docker is not allowed.');
  const asked = decodeURIComponent(match[1]).replace(/^\//, '');
  const container = own.find((item) => item.id === asked || (asked.length >= 12 && item.id.startsWith(asked)) || item.name === asked);
  if (!container) return answer(response, 404, { message: `No such container: ${plainText(asked, 80)}` });
  const action = match[2];
  const { engine } = container;
  if (request.method === 'POST' && ['restart', 'start', 'stop'].includes(action)) {
    if (!allowed.has('operate')) throw new Refused('Restarting is not allowed on this server.');
    act(`${action} ${container.name}`);
    await engine.act(container, action);
    places.at = 0;
    return answer(response, 200, {});
  }
  if (request.method !== 'GET') throw new Refused('This request to Docker is not allowed.');
  if (action === 'json') {
    note(`settings of ${container.name}`);
    return answer(response, 200, maskInspect(await engine.inspect(container), allowed.has('logs')));
  }
  if (action === 'stats') {
    note(`usage of ${container.name}`);
    return answer(response, 200, await engine.stats(container, ['true', '1'].includes(url.searchParams.get('one-shot'))));
  }
  if (action === 'archive') {
    if (!CONFIG_PLACES.includes(url.searchParams.get('path'))) throw new Refused('Only the configuration of a web server can be read.');
    if (!allowed.has('config')) throw new Refused('Reading the configuration is not allowed on this server.');
    note(`configuration of ${container.name}`);
    const files = await engine.files(container, url.searchParams.get('path'));
    if (!files) return answer(response, 404, { message: 'There is no such folder.' });
    const shown = maskArchive(files);
    response.writeHead(200, { 'content-type': 'application/x-tar', 'content-length': shown.length, connection: 'close' });
    return response.end(shown);
  }
  if (action === 'top') {
    note(`processes of ${container.name}`);
    return answer(response, 200, await engine.top(container));
  }
  if (action !== 'logs') throw new Refused('This request to Docker is not allowed.');
  if (!allowed.has('logs')) throw new Refused('Reading the logs is not allowed on this server.');
  const query = new URLSearchParams({ stdout: '1', stderr: '1', timestamps: '1' });
  for (const name of ['since', 'until', 'tail']) if (/^(\d+(\.\d+)?|all)$/.test(url.searchParams.get(name) ?? '')) query.set(name, url.searchParams.get(name));
  if (!query.has('tail') || query.get('tail') === 'all' || Number(query.get('tail')) > 20_000) query.set('tail', '20000');
  note(`logs of ${container.name}`);
  const { status, type, stream } = await engine.logs(container, query);
  response.writeHead(status, { 'content-type': type ?? 'application/octet-stream', connection: 'close' });
  stream.once('error', () => response.destroy());
  stream.pipe(response);
  response.once('close', () => stream.destroy());
  return undefined;
});

export function diskSizes(value) {
  const unit = value.type === ZFS ? 512 : value.type === NFS || value.bsize <= 64 * 1024 ? value.bsize : 0;
  return unit && value.blocks ? { total: value.blocks * unit, free: value.bavail * unit } : null;
}

class Machine {
  constructor({ places, docker, folder, near }) {
    Object.assign(this, { places, docker, folder, near });
    this.cpu = null;
    this.usage = new Map();
  }

  async busy() {
    let before = this.cpu;
    if (!before || Date.now() - before.at < 500) {
      before = await processorTicks();
      await wait(500);
    }
    const now = await processorTicks();
    this.cpu = now;
    const total = now.total - before.total;
    return total > 0 ? { busy: Math.max(0, Math.min(1, 1 - (now.idle - before.idle) / total)), steal: Math.max(0, (now.steal - before.steal) / total) } : { busy: null, steal: null };
  }

  async disks() {
    const out = [];
    const root = this.near && this.docker.socketPath ? await this.docker.json('/info').then((info) => info.DockerRootDir, () => null) : null;
    for (const [name, path] of [[this.near ? 'system' : 'docker', '/'], ...(root ? [['docker', root]] : []), ['app', this.folder]]) {
      const value = await statfs(path).catch(() => null);
      const sizes = value && diskSizes(value);
      if (!sizes) continue;
      const item = { name, ...sizes, inodes: value.files || null, inodesFree: value.files ? value.ffree : null };
      if (!out.some((known) => known.total === item.total && Math.abs(known.free - item.free) < 64 * 1024 * 1024)) out.push(item);
    }
    return out;
  }

  async use(item) {
    const read = async () => {
      const stats = await item.engine.stats(item, true).catch(() => null);
      return { at: Date.now(), used: stats?.cpu_stats?.cpu_usage?.total_usage ?? null, stats };
    };
    let before = this.usage.get(item.id);
    let now = await read();
    if (!before && now.used !== null) {
      before = now;
      await wait(700);
      now = await read();
    }
    if (now.used !== null) this.usage.set(item.id, { at: now.at, used: now.used });
    return { stats: now.stats, cores: before && now.used !== null && now.at - before.at >= 500 ? Math.max(0, (now.used - before.used) / 1e6 / (now.at - before.at)) : null };
  }

  async containers() {
    const hidden = this.places.concealed();
    const list = (await this.places.containers(true)).filter((item) => !hidden.has(item.service));
    return Promise.all(
      list.map(async (item) => {
        const inspect = await this.places.inspect(item).catch(() => null);
        const running = item.state === 'running';
        const { stats, cores } = running ? await this.use(item) : { stats: null, cores: null };
        const cache = stats?.memory_stats?.stats?.total_inactive_file ?? stats?.memory_stats?.stats?.inactive_file ?? 0;
        const own = inspect?.HostConfig ?? {};
        const quota = own.NanoCpus ? own.NanoCpus / 1e9 : own.CpuQuota > 0 ? own.CpuQuota / (own.CpuPeriod || 100_000) : null;
        return {
          id: String(item.id).slice(0, 12),
          project: item.place,
          cpuLimit: quota,
          memoryCap: own.Memory > 0 ? own.Memory : null,
          ports: [...new Set((item.raw?.Ports ?? []).map((port) => `${port.PublicPort ? `${port.PublicPort}→` : ''}${port.PrivatePort}/${port.Type}`))].slice(0, 20),
          oom: !running && inspect?.State?.OOMKilled === true,
          problem: plainText(inspect?.State?.Error, 300),
          name: item.name,
          service: item.service,
          image: item.image,
          state: item.state,
          health: inspect?.State?.Health?.Status ?? 'none',
          restart: inspect?.HostConfig?.RestartPolicy?.Name ?? '',
          restarts: inspect?.RestartCount ?? 0,
          exitCode: running ? null : (inspect?.State?.ExitCode ?? null),
          startedAt: running ? (inspect?.State?.StartedAt ?? null) : null,
          cores,
          memory: stats?.memory_stats?.usage ? Math.max(0, stats.memory_stats.usage - cache) : null,
          memoryLimit: stats?.memory_stats?.limit ?? null,
        };
      }),
    );
  }

  async read() {
    const [cpu, memory, load, uptime, disks, containers] = await Promise.all([
      this.busy().catch(() => ({ busy: null, steal: null })),
      readFile('/proc/meminfo', 'utf8').then((text) => Object.fromEntries(text.split('\n').filter(Boolean).map((line) => [line.split(':')[0], Number.parseInt(line.split(':')[1], 10) * 1024]))).catch(() => ({})),
      readFile('/proc/loadavg', 'utf8').then((text) => text.split(' ').slice(0, 3).map(Number)).catch(() => null),
      readFile('/proc/uptime', 'utf8').then((text) => Number(text.split(' ')[0])).catch(() => null),
      this.disks(),
      this.containers(),
    ]);
    return {
      at: Date.now(),
      name: os.hostname(),
      kernel: os.release(),
      arch: os.arch(),
      cores: os.cpus().length,
      uptimeSec: uptime,
      load,
      cpu,
      memory: { total: memory.MemTotal ?? null, available: memory.MemAvailable ?? null, swapTotal: memory.SwapTotal ?? null, swapFree: memory.SwapFree ?? null },
      disks,
      containers,
    };
  }
}

export class Diary {
  constructor(folder) {
    this.file = join(folder, 'access.log');
    this.quiet = new Map();
    this.known = new Map();
    this.day = 0;
    this.today = 0;
    this.work = Promise.resolve();
  }

  async begin(now = Date.now()) {
    this.day = Math.floor(now / DAY_MS);
    this.today = 0;
    for (let index = 0; index <= LOG_FILES; index += 1) {
      const info = await stat(index ? `${this.file}.${index}` : this.file).catch(() => null);
      if (info && Math.floor(info.mtimeMs / DAY_MS) === this.day) this.today += info.size;
    }
  }

  full(now = Date.now()) {
    return this.today > LOG_DAY && this.day === Math.floor(now / DAY_MS);
  }

  write(entry, now = Date.now()) {
    const line = `${JSON.stringify(entry)}\n`;
    const day = Math.floor(now / DAY_MS);
    if (day !== this.day) Object.assign(this, { day, today: 0 });
    this.today += Buffer.byteLength(line);
    this.work = this.work
      .then(async () => {
        const size = await stat(this.file).then((info) => info.size, () => 0);
        if (size > LOG_LIMIT) {
          await rm(`${this.file}.${LOG_FILES}`, { force: true });
          for (let index = LOG_FILES - 1; index >= 1; index -= 1) await rename(`${this.file}.${index}`, `${this.file}.${index + 1}`).catch(() => undefined);
          await rename(this.file, `${this.file}.1`).catch(() => undefined);
        }
        await appendFile(this.file, line, { mode: 0o600 });
      })
      .catch((error) => console.error(`The log could not be written: ${error.message}`));
    return this.work;
  }

  count(service, times, bytes, asked = [], now = Date.now()) {
    const quiet = this.quiet.get(service) ?? { count: 0, bytes: 0 };
    this.quiet.set(service, { count: quiet.count + times, bytes: quiet.bytes + bytes });
    const fresh = [];
    for (const item of asked) {
      const key = b64(sha256(`${service} ${item}`)).slice(0, 22);
      if (now - (this.known.get(key) ?? 0) < DAY_MS) continue;
      if (this.known.size >= 20_000) this.known.clear();
      this.known.set(key, now);
      fresh.push(item);
    }
    if (fresh.length) void this.write({ at: new Date(now).toISOString(), by: 'automatic', service, daily: true, asked: fresh });
  }

  flush() {
    for (const [service, value] of this.quiet) void this.write({ at: new Date().toISOString(), by: 'automatic', service, count: value.count, bytes: value.bytes });
    this.quiet.clear();
    return this.work;
  }

  async read(limit) {
    const lines = [];
    for (const name of [this.file, `${this.file}.1`]) {
      const text = await readFile(name, 'utf8').catch(() => '');
      lines.unshift(...text.split('\n').filter(Boolean));
      if (lines.length >= limit) break;
    }
    return lines.slice(-limit).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  }
}

export function openPolicy(value, now = Date.now()) {
  const policy = value && typeof value === 'object' ? value : {};
  const until = policy.until ? Date.parse(policy.until) : null;
  const ended = until !== null && !(until > now);
  const open = !policy.paused && !ended;
  const console_ = policy.console ? Date.parse(policy.console) : null;
  return {
    open,
    ended,
    paused: Boolean(policy.paused),
    until: until !== null && Number.isFinite(until) ? new Date(until).toISOString() : null,
    allowed: new Set(open ? (policy.allow ?? []).filter((item) => GRANTS.includes(item)) : []),
    console: open && console_ !== null && console_ > now ? new Date(console_).toISOString() : null,
    members: Array.isArray(policy.members) ? policy.members : [],
    hidden: Array.isArray(policy.hidden) ? policy.hidden : [],
    maxMbps: Number(policy.maxMbps) > 0 ? Number(policy.maxMbps) : 0,
  };
}

const GUARD_GRANT = { docker: 'observe', agent: null, postgres: 'observe', redis: 'observe', clickhouse: 'observe', nats: 'observe', 'nats-monitor': 'observe', zitadel: 'observe', http: 'observe', open: 'observe' };

const ASSISTANT_GRANTS = ['observe', 'logs', 'data', 'assistant'];
const HAND_OVER_MS = 20_000;
export const RESERVED_SETTINGS = /^(?:COMPOSE_.*|DOCKER_.*|LD_.*|BASH.*|SHELLOPTS|PATH|IFS|ENV|PS[0-4]|HOME|SHELL|PROMPT_COMMAND|NODE_OPTIONS)$/;

export function settingLine(name, value) {
  if (/^[A-Za-z0-9_./:@%+,=-]*$/.test(value)) return `${name}=${value}`;
  if (!/['\r\n]/.test(value)) return `${name}='${value}'`;
  return `${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

function outcomeOf(result) {
  const [first = '', ...output] = result.split('\n');
  const [state, code] = first.split(' ');
  return { state: state === 'done' ? 'done' : 'failed', code: Number(code) || 0, output: output.join('\n').slice(-200_000) };
}

const LOG_IS_FULL = 'So much was asked for today that the log is full. This server answers again tomorrow.';

export class Agent {
  constructor({ folder, out = folder, queue = join(out, 'queue'), socketPath = '/var/run/docker.sock', near = false }) {
    this.folder = folder;
    this.out = out;
    this.queue = queue;
    this.docker = new Docker(socketPath);
    this.policyValue = {};
    this.profileValue = {};
    this.places = new Places({ docker: this.docker, units: near ? new Units() : null, profile: () => this.profileValue, policy: () => this.policy(), file: join(out, 'names.json') });
    this.postgres = new PostgresGuard(this.places);
    this.machine = new Machine({ places: this.places, docker: this.docker, folder, near });
    this.diary = new Diary(out);
    this.link = null;
    this.status = { connected: false, since: null, error: null };
    this.told = '';
    this.telling = Promise.resolve();
    this.tidied = '';
    this.tidyAt = 0;
    this.guards = {
      docker: serveDocker,
      agent: this.ownDoor(),
      postgres: (channel, context) => this.postgres.serve(channel, context),
      redis: serveRedis,
      clickhouse: serveClickhouse,
      nats: serveNats,
      'nats-monitor': serveNatsMonitor,
      zitadel: serveZitadel,
      http: serveHttp,
      open: serveOpen,
    };
  }

  policy() {
    return openPolicy(this.policyValue);
  }

  async load() {
    const read = (name, fallback) => readFile(join(this.folder, name), 'utf8').then((text) => JSON.parse(text)).catch(() => fallback);
    const policy = await read('policy.json', {});
    const changed = JSON.stringify(policy) !== JSON.stringify(this.policyValue);
    this.policyValue = policy;
    this.profileValue = await read('profile.json', {});
    return changed;
  }

  async state() {
    const policy = this.policy();
    let services = [];
    let problem = this.diary.full() ? LOG_IS_FULL : null;
    try {
      services = policy.allowed.has('observe') ? await this.places.services() : [];
    } catch (error) {
      problem = plainText(error.message, 300);
    }
    const settings = policy.allowed.has('settings') ? await this.settings().catch(() => null) : null;
    const outside = Object.fromEntries(await Promise.all(services.filter((item) => item.type === 'zitadel').map(async (item) => [item.name, await this.places.outside(item).then(({ url }) => url, () => '')])));
    const portsOf = (item) => [...new Set(item.containers.flatMap(({ raw }) => (raw?.Ports ?? []).filter((port) => port.Type !== 'udp' && port.PrivatePort).map((port) => port.PrivatePort)))].sort((a, b) => a - b).slice(0, 20);
    const databases = Object.fromEntries(await Promise.all(services.filter((item) => item.type === 'postgres').map(async (item) => [item.name, await this.places.login(item).then((login) => plainText(login.database, 80), () => '')])));
    return {
      agent: VERSION,
      protocol: PROTOCOL,
      allow: [...policy.allowed],
      until: policy.until,
      ended: policy.ended,
      paused: policy.paused,
      console: policy.console,
      machine: { name: plainText(os.hostname(), 120), os: plainText(`${os.type()} ${os.release()}`, 120), arch: os.arch(), cores: os.cpus().length, memory: os.totalmem() },
      services: services.slice(0, 200).map((item) => ({ name: item.name, title: item.title, type: item.type, image: plainText(item.containers[0]?.unit ? '' : (item.containers[0]?.image ?? ''), 300), address: outside[item.name] ?? '', exposes: portsOf(item), container: item.container, project: plainText(item.project, 80), state: item.state, ...(item.containers.length ? { up: item.up, total: item.containers.length } : {}), ...(Number.isInteger(item.code) ? { code: item.code } : {}), ...(item.kept ? { kept: true } : {}), ...(item.unit ? { unit: true } : {}), ports: item.ports.map((door) => ({ port: door.port, guard: door.guard, ...(door.paths ? { paths: door.paths.slice(0, 20) } : {}) })), database: databases[item.name] })),
      commands: policy.allowed.has('commands') ? this.commands().map(({ name, title, note, args }) => ({ name, title, note, args })) : [],
      settings: settings ? { count: Object.keys(settings.names).length, at: settings.at } : null,
      problem,
    };
  }

  commands() {
    return (Array.isArray(this.profileValue.commands) ? this.profileValue.commands : [])
      .filter((item) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(item?.name ?? '') && item.run)
      .slice(0, 50)
      .map((item) => ({ name: item.name, title: plainText(item.title ?? item.name, 120), note: plainText(item.note ?? '', 300), args: (item.args ?? []).slice(0, 5).map((arg) => ({ name: plainText(arg.name, 40), pattern: String(arg.pattern ?? '[A-Za-z0-9._:-]{1,80}'), hint: plainText(arg.hint ?? '', 120) })) }));
  }

  async settings() {
    return JSON.parse(await readFile(join(this.folder, 'settings.json'), 'utf8'));
  }

  fixedSettings() {
    const fixed = this.profileValue.settings?.fixed;
    return Array.isArray(fixed) ? fixed.filter((name) => typeof name === 'string').slice(0, 500) : [];
  }

  currentSettings() {
    this.reading ??= this.readSettings().finally(() => (this.reading = null));
    return this.reading;
  }

  async readSettings() {
    const id = await this.hand('names', 'automatic', []);
    const until = Date.now() + HAND_OVER_MS;
    while (Date.now() < until) {
      const task = await this.task(id);
      if (task.state === 'done') return this.settings();
      if (task.state === 'failed') throw new Error(task.output.trim() || 'The settings could not be read on the server.');
      await wait(250);
    }
    await rm(join(this.queue, `${id}.task`), { force: true });
    throw new Error('The script on the server does not take over tasks, or it is still busy with another one.');
  }

  async open(channel, request) {
    if (this.diary.full()) {
      channel.destroy(new Error(LOG_IS_FULL));
      return;
    }
    const started = Date.now();
    const policy = this.policy();
    const person = plainText(request.by?.name, 120);
    const kind = ['person', 'assistant'].includes(request.by?.kind) ? request.by.kind : 'automatic';
    const by = kind === 'automatic' ? 'automatic' : person || 'unknown';
    const name = plainText(request.service, 80);
    const place = name === 'docker' && !this.docker.socketPath ? 'systemd' : name;
    let asked = [];
    let refusal = null;
    let acted = false;
    let waiting = false;
    let goesOn = false;
    const record = (more) => {
      const bytes = channel.sent;
      if (!refusal && !acted && (kind === 'automatic' || (waiting && !asked.length))) this.diary.count(place, more ? 0 : 1, more ? 0 : bytes, asked);
      else void this.diary.write({ at: new Date(started).toISOString(), by, ...(kind === 'assistant' ? { assistant: true } : {}), service: place, asked, ...(goesOn ? { continued: true } : {}), ...(refusal ? { refused: refusal } : {}), bytes, ms: Date.now() - started });
      goesOn = more;
      asked = [];
      if (more) refusal = null;
    };
    const note = (what, why) => {
      if (asked.length >= ASKED_LIMIT) record(true);
      asked.push(shown(what, ASKED_TEXT));
      if (why) refusal = plainText(why, 300);
    };
    const act = (what) => {
      acted = true;
      note(what);
    };
    channel.once('close', () => {
      record(false);
      if (acted && !refusal) void this.places.containers(true).catch(() => []).then(() => this.tell(true)).catch(() => undefined);
    });
    try {
      if (!policy.open) throw new Refused(policy.paused ? 'The access is paused on the server.' : 'The access of the server has ended.');
      if (kind === 'assistant' && !policy.allowed.has('assistant')) throw new Refused('Reading for the AI assistant is not allowed on this server.');
      const builtIn = name === 'docker' || name === 'agent';
      const { service, door } = builtIn ? { service: { name }, door: { guard: name, port: 80 } } : await this.places.find(name, Number(request.port));
      const need = GUARD_GRANT[door.guard];
      if (need && !policy.allowed.has(need)) throw new Refused('Reading the state of this server is not allowed.');
      const exporting = request.purpose === 'export';
      if (exporting && kind === 'assistant') throw new Refused('The AI assistant cannot take copies of the data.');
      if (exporting && !policy.allowed.has('export')) throw new Refused('Taking copies of the data is not allowed on this server.');
      if (exporting && service.kept) throw new Refused(`The product keeps the contents of ${service.name} on this server.`);
      const allowed = new Set([...policy.allowed].filter((item) => (kind !== 'assistant' || ASSISTANT_GRANTS.includes(item)) && (!service.kept || (item !== 'data' && item !== 'export'))));
      await this.guards[door.guard](channel, { places: this.places, docker: this.docker, service, door, allowed, policy: kind === 'person' ? policy : { ...policy, console: null }, note, act, looksAgain: () => (waiting = true), by, exporting });
    } catch (error) {
      if (error instanceof Refused) note(asked.length ? asked.pop() : 'connection', error.message);
      channel.destroy(error);
    }
  }

  ownDoor() {
    return httpDoor(async ({ request, response, url, allowed, policy, note, act, looksAgain, by }) => {
      const route = `${request.method} ${url.pathname}`;
      const need = (grant, message) => {
        if (!allowed.has(grant)) throw new Refused(message);
      };
      if (route === 'GET /machine') {
        need('observe', 'Reading the state of this server is not allowed.');
        note('state of the server');
        return answer(response, 200, await this.machine.read());
      }
      if (route === 'GET /state') {
        note('state of the access');
        return answer(response, 200, await this.state());
      }
      if (route === 'GET /log') {
        note('the log of the access');
        await this.diary.flush();
        const entries = [];
        let size = 0;
        for (const entry of (await this.diary.read(Math.min(500, Number(url.searchParams.get('limit')) || 100))).reverse()) {
          const short = { ...entry, asked: entry.asked?.map((item) => shown(item, 1900)) };
          size += Buffer.byteLength(JSON.stringify(short));
          if (size > LOG_ANSWER) break;
          entries.unshift(short);
        }
        return answer(response, 200, { entries });
      }
      if (route === 'GET /settings') {
        need('settings', 'Changing the settings is not allowed on this server.');
        note('names of the settings');
        return answer(response, 200, { ...(await this.currentSettings()), fixed: this.fixedSettings() });
      }
      if (route === 'POST /settings') {
        need('settings', 'Changing the settings is not allowed on this server.');
        const { set = [], remove = [] } = JSON.parse((await bodyOf(request)).toString('utf8'));
        const names = [...set.map((item) => item.name), ...remove];
        if (!names.length || names.length > 500 || !names.every((name) => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name))) throw new Refused('The names of the settings cannot be read.');
        const fixed = names.filter((name) => RESERVED_SETTINGS.test(name) || this.fixedSettings().includes(name));
        if (fixed.length) throw new Refused(`These settings can be changed only on the server: ${fixed.join(', ')}`);
        if (!set.every((item) => typeof item.value === 'string' && !item.value.includes('\0') && /^[A-Za-z0-9_-]{0,64}$/.test(item.tag ?? ''))) throw new Refused('The values of the settings cannot be read.');
        act(`change settings: ${names.join(', ')}`);
        const lines = [...set.map((item) => `set ${item.name} ${b64(Buffer.from(settingLine(item.name, item.value)))} ${item.tag || '-'}`), ...remove.map((name) => `remove ${name}`)];
        return answer(response, 202, { id: await this.hand('settings', by, lines) });
      }
      if (route === 'POST /commands') {
        need('commands', 'Running commands is not allowed on this server.');
        const { name, args = [] } = JSON.parse((await bodyOf(request)).toString('utf8'));
        const command = this.commands().find((item) => item.name === name);
        if (!command) throw new Refused('This command is not one of the commands of the product.');
        if (args.length > command.args.length || command.args.some((item, index) => !new RegExp(`^(?:${item.pattern})$`).test(String(args[index] ?? '')))) throw new Refused('A value of the command is not accepted.');
        act(`command: ${[name, ...args].join(' ')}`);
        return answer(response, 202, { id: await this.hand('command', by, [`name ${name}`, ...args.map((item) => `arg ${b64(Buffer.from(String(item)))}`)]) });
      }
      const task = /^GET \/tasks\/([a-f0-9]{24})$/.exec(route);
      if (task) {
        looksAgain();
        return answer(response, 200, await this.task(task[1]));
      }
      if (route === 'POST /console') return this.console({ request, response, policy, act });
      throw new Refused('This request is not allowed.');
    });
  }

  async hand(kind, by, lines) {
    const id = randomBytes(12).toString('hex');
    await mkdir(this.queue, { recursive: true, mode: 0o700 });
    const file = join(this.queue, `${id}.task`);
    await writeFile(`${file}.new`, `${[`kind ${kind}`, `by ${b64(Buffer.from(by))}`, ...lines].join('\n')}\n`, { mode: 0o600 });
    await rename(`${file}.new`, file);
    return id;
  }

  async task(id) {
    const result = await readFile(join(this.folder, 'done', `${id}.result`), 'utf8').catch(() => null);
    if (result === null) {
      const there = (folder) => stat(join(folder, `${id}.task`)).then(() => true, () => false);
      if (await there(this.queue)) return { state: 'waiting' };
      if (await there(join(this.folder, 'work'))) return { state: 'running' };
      const late = await readFile(join(this.folder, 'done', `${id}.result`), 'utf8').catch(() => null);
      return late === null ? { state: 'failed', code: 0, output: 'This task is not known on the server.' } : outcomeOf(late);
    }
    return outcomeOf(result);
  }

  async console({ request, response, policy, act }) {
    if (!policy.console) throw new Refused('The console is closed on this server. The customer opens it for a limited time.');
    const { container: name, command, timeoutSec = 60 } = JSON.parse((await bodyOf(request, 64 * 1024)).toString('utf8'));
    const container = (await this.places.containers(true)).find((item) => item.name === name && item.state === 'running' && !this.places.concealed().has(item.service));
    if (!container) throw new Refused(`${plainText(name, 80)} is not a running container of the product.`);
    if (container.unit) throw new Refused(`${container.name} is a service of the server itself. The console works only inside containers.`);
    if (typeof command !== 'string' || !command.trim() || command.length > 8000) throw new Refused('There is no command to run.');
    act(`console in ${container.name}: ${command}`);
    const limit = Math.max(5, Math.min(600, Number(timeoutSec) || 60));
    const exec = await this.docker.json(`/containers/${container.id}/exec`, { method: 'POST', body: { AttachStdout: true, AttachStderr: true, Tty: false, Cmd: ['sh', '-c', command] } });
    const upstream = await this.docker.request(`/exec/${exec.Id}/start`, { method: 'POST', body: { Detach: false, Tty: false }, timeoutMs: (limit + 10) * 1000 });
    const out = { stdout: [], stderr: [] };
    let size = 0;
    let cut = false;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      upstream.destroy();
    }, limit * 1000);
    let held = Buffer.alloc(0);
    await new Promise((resolve) => {
      upstream.on('data', (chunk) => {
        held = Buffer.concat([held, chunk]);
        while (held.length >= 8 && held.length >= 8 + held.readUInt32BE(4)) {
          const length = held.readUInt32BE(4);
          const part = held.subarray(8, 8 + length);
          if (size < CONSOLE_OUTPUT) out[held[0] === 2 ? 'stderr' : 'stdout'].push(Buffer.from(part.subarray(0, CONSOLE_OUTPUT - size)));
          else cut = true;
          size += length;
          held = held.subarray(8 + length);
        }
      });
      upstream.once('close', resolve);
      upstream.once('error', resolve);
    });
    clearTimeout(timer);
    const after = await this.docker.json(`/exec/${exec.Id}/json`).catch(() => null);
    return answer(response, 200, { code: after?.ExitCode ?? null, stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: Buffer.concat(out.stderr).toString('utf8'), cut, late });
  }

  async writeStatus() {
    const policy = this.policy();
    const file = join(this.out, 'status.json');
    await writeFile(`${file}.new`, `${JSON.stringify({ ...this.status, version: VERSION, open: policy.open, ...(this.diary.full() ? { full: true } : {}), at: new Date().toISOString() })}\n`, { mode: 0o600 });
    await rename(`${file}.new`, file);
  }

  tell(again = false) {
    this.telling = this.telling
      .catch(() => undefined)
      .then(async () => {
        const text = JSON.stringify(await this.state());
        if ((text === this.told && !again) || !this.link) return;
        this.told = text;
        this.link.send(FRAME.state, 0, Buffer.from(text));
      });
    return this.telling;
  }

  async run() {
    const config = JSON.parse(await readFile(join(this.folder, 'link.json'), 'utf8'));
    const secret = unb64((await readFile(join(this.folder, 'identity.key'), 'utf8')).trim());
    const identity = { privateKey: secret, publicKey: publicOf(secret) };
    const proxy = config.proxy || process.env.ACCESS_PROXY || '';
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      await this.diary.flush();
      if (this.link) await this.link.leave({ ...(await this.state()), stopped: true });
      process.exit(0);
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    await this.diary.begin();
    const hourly = setInterval(() => void this.diary.flush(), 3_600_000);
    const watch = setInterval(() => void this.look().catch((error) => console.error(error.message)), 3_000);
    let failures = 0;
    while (!stopping) {
      await this.load();
      if (!this.policy().open) {
        this.status = { connected: false, since: null, error: null };
        await this.writeStatus().catch(() => undefined);
        await wait(3_000);
        continue;
      }
      const transport = new Transport(config.address, proxy);
      try {
        const state = await this.state();
        this.told = JSON.stringify(state);
        const link = await new Link({ transport, id: config.id, identity, peer: unb64(config.key), onOpen: (channel, request) => void this.open(channel, request), speed: () => this.policy().maxMbps }).start(state);
        this.link = link;
        failures = 0;
        this.status = { connected: true, since: new Date().toISOString(), error: null };
        console.log(`Connected to ${config.address}.`);
        await this.writeStatus().catch(() => undefined);
        const reason = await link.done;
        this.link = null;
        this.status = { connected: false, since: null, error: plainText(reason, 300) };
        console.log(`The connection ended: ${reason}`);
      } catch (error) {
        this.link = null;
        failures += 1;
        this.status = { connected: false, since: null, error: plainText(error.message, 300), ended: error.code === 'ended' };
        await this.writeStatus().catch(() => undefined);
        console.error(`No connection: ${error.message}`);
        if (error.code === 'ended') {
          this.tidyAt = 0;
          await wait(600_000);
        }
      } finally {
        transport.close();
      }
      await this.writeStatus().catch(() => undefined);
      if (failures) await wait(Math.min(60_000, 1_000 * 2 ** Math.min(6, failures)) + Math.random() * 1_000);
    }
    clearInterval(hourly);
    clearInterval(watch);
  }

  async tidy() {
    const { allowed } = this.policy();
    const concealed = this.places.concealed();
    const roles = this.status.ended || !allowed.has('observe') ? [READER_ROLE, DATA_ROLE] : allowed.has('data') || allowed.has('export') ? [] : [DATA_ROLE];
    const kept = this.places.entries().filter((item) => item.data === false);
    const wanted = JSON.stringify([roles, [...concealed].sort(), kept.map((item) => item.name)]);
    if (wanted === this.tidied || Date.now() < this.tidyAt) return;
    this.tidyAt = Date.now() + 60_000;
    let left = false;
    for (const service of await this.places.services(true)) {
      if (service.type !== 'postgres') continue;
      const closed = concealed.has(service.name) || concealed.has(service.container);
      if (service.state !== 'running' && service.state !== 'external') continue;
      await this.postgres.remove(service, closed ? [READER_ROLE, DATA_ROLE] : service.kept && !roles.length ? [DATA_ROLE] : roles).catch((error) => {
        left = true;
        console.error(`${service.name}: the reading user could not be removed: ${error.message}`);
      });
    }
    if (!left) this.tidied = wanted;
  }

  async look() {
    const changed = await this.load();
    const policy = this.policy();
    if (changed) {
      this.postgres.forget();
      this.tidyAt = 0;
    }
    if (this.link && !policy.open) {
      const link = this.link;
      this.link = null;
      await link.leave(await this.state());
    } else if (changed && this.link) this.link.cutAll('What is allowed on the server has changed.');
    void this.tidy().catch((error) => console.error(error.message));
    if (!policy.open) return;
    if (this.link && Date.now() - this.link.startedAt > (this.link.channels.size ? RENEW_LATEST_MS : RENEW_AFTER_MS)) this.link.close('Time for new keys.');
    this.round = (this.round ?? 0) + 1;
    if (changed || this.round % 5 === 0) await this.tell();
    if (this.round % 10 === 0) await this.writeStatus().catch(() => undefined);
  }
}

function parseUntil(text, now = Date.now()) {
  if (!text || text === 'never') return null;
  const span = /^(\d+)\s*(m|h|d|w)$/i.exec(text);
  if (span) return new Date(now + Number(span[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[span[2].toLowerCase()]).toISOString();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T23:59:59`) : Date.parse(text);
  if (!Number.isFinite(day)) throw new Error(`${text} is not a date. Write 2027-03-31, 8h, 30d or never.`);
  return new Date(day).toISOString();
}

export function changePolicy(policy, verb, values, now = Date.now()) {
  const next = { version: 1, allow: [], hidden: [], members: [], until: null, console: null, paused: false, maxMbps: 0, ...policy };
  const known = () => {
    const wrong = values.filter((item) => !GRANTS.includes(item));
    if (!values.length || wrong.length) throw new Error(`Unknown permission: ${wrong.join(', ') || '-'}. Use ${GRANTS.join(', ')}.`);
  };
  if (verb === 'allow') {
    known();
    next.allow = GRANTS.filter((item) => next.allow.includes(item) || values.includes(item));
    if (next.allow.length && !next.allow.includes('observe')) next.allow.unshift('observe');
  } else if (verb === 'deny') {
    known();
    next.allow = values.includes('observe') ? [] : next.allow.filter((item) => !values.includes(item));
  } else if (verb === 'until') next.until = parseUntil(values[0], now);
  else if (verb === 'console') next.console = !values[0] || values[0] === 'off' ? null : new Date(Math.min(Date.parse(parseUntil(values[0], now) ?? ''), now + 8 * 3_600_000)).toISOString();
  else if (verb === 'pause') next.paused = true;
  else if (verb === 'resume') next.paused = false;
  else if (verb === 'hide') next.hidden = [...new Set([...next.hidden, ...values])];
  else if (verb === 'show') next.hidden = next.hidden.filter((item) => !values.includes(item));
  else if (verb === 'members') next.members = [...next.members.filter((item) => values.includes(item)), ...values.filter((item) => !next.members.includes(item))];
  else if (verb === 'speed') next.maxMbps = Math.max(0, Number(values[0]) || 0);
  else throw new Error(`Unknown change: ${verb}`);
  next.changedAt = new Date(now).toISOString();
  return next;
}

async function writePolicy(folder, policy) {
  const file = join(folder, 'policy.json');
  await writeFile(`${file}.new`, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600 });
  await rename(`${file}.new`, file);
}

async function readPolicy(folder) {
  return readFile(join(folder, 'policy.json'), 'utf8').then((text) => JSON.parse(text)).catch(() => ({}));
}

async function main() {
  const [command = '', ...rest] = process.argv.slice(2);
  const folder = process.env.ACCESS_FOLDER || '/state';
  const out = process.env.ACCESS_OUT || folder;
  const place = { folder, out, queue: process.env.ACCESS_QUEUE || undefined, socketPath: process.env.ACCESS_DOCKER, near: process.env.ACCESS_UNITS === 'yes' };
  if (command === 'version') console.log(VERSION);
  else if (command === 'key') {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const pair = newPair();
    await writeFile(join(folder, 'identity.key'), `${b64(pair.privateKey)}\n`, { mode: 0o600 });
    console.log(b64(pair.publicKey));
  } else if (command === 'join') {
    const [address, id, key] = rest;
    if (unb64(key).length !== 32) throw new Error('The key of the server cannot be read.');
    const secret = unb64((await readFile(join(folder, 'identity.key'), 'utf8')).trim());
    await writeFile(join(folder, 'link.json'), `${JSON.stringify({ address, id, key, proxy: process.env.ACCESS_PROXY || '' })}\n`, { mode: 0o600 });
    console.log(checkCode(publicOf(secret), unb64(key)));
  } else if (command === 'code') {
    const { key } = JSON.parse(await readFile(join(folder, 'link.json'), 'utf8'));
    console.log(checkCode(publicOf(unb64((await readFile(join(folder, 'identity.key'), 'utf8')).trim())), unb64(key)));
  } else if (command === 'policy') {
    const changes = rest.reduce((all, word) => (word === '+' ? [...all, []] : [...all.slice(0, -1), [...all.at(-1), word]]), [[]]).filter((change) => change.length);
    if (changes.length) await writePolicy(folder, changes.reduce((policy, [verb, ...values]) => changePolicy(policy, verb, values), await readPolicy(folder)));
    const policy = openPolicy(await readPolicy(folder));
    console.log(`open ${policy.open ? 'yes' : policy.paused ? 'paused' : 'ended'}`);
    console.log(`allow ${[...openPolicy({ ...(await readPolicy(folder)), paused: false, until: null }).allowed].join(' ')}`);
    console.log(`until ${policy.until ?? 'never'}`);
    console.log(`console ${policy.console ?? 'off'}`);
    console.log(`hidden ${policy.hidden.join(' ')}`);
  } else if (command === 'log') {
    const diary = new Diary(out);
    const [automatic, readings, ai, refused, daily] = process.env.ACCESS_LANGUAGE === 'tr' ? ['otomatik', 'okuma', 'yapay zekâ', 'REDDEDİLDİ', 'bugün ilk kez'] : ['automatic', 'readings', 'AI', 'REFUSED', 'first time today'];
    for (const entry of await diary.read(Math.max(1, Number(rest[0]) || 50))) {
      const asked = entry.asked ?? [];
      const told = asked.filter((item) => !PLUMBING.test(item));
      const what = entry.count ? `${entry.count} ${readings}` : (told.length ? told : asked).map((item) => shown(item.replace(CURSOR, ''), entry.daily ? 160 : 600)).join(' | ');
      const who = `${entry.by === 'automatic' ? automatic : entry.by}${entry.assistant ? ` (${ai})` : ''}${entry.daily ? ` (${daily})` : ''}`;
      console.log(`${entry.at.slice(0, 19).replace('T', ' ')} UTC  ${who}  ${entry.service}  ${what}${entry.refused ? `  ${refused}: ${entry.refused}` : ''}`);
    }
  } else if (command === 'clean') {
    const agent = new Agent(place);
    await agent.load();
    agent.policyValue = { ...agent.policyValue, paused: false, until: null };
    for (const service of await agent.places.services(true)) {
      if (service.type !== 'postgres') continue;
      await agent.postgres.remove(service).then(
        () => console.log(`${service.name}: the reading user is removed.`),
        (error) => console.log(`${service.name}: ${error.message}`),
      );
    }
  } else if (command === 'run') await new Agent(place).run();
  else {
    console.log('onprem-access: run | key | join ADDRESS ID KEY | code | policy [CHANGE [+ CHANGE]] | log [N] | clean | version');
    process.exitCode = command ? 1 : 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
