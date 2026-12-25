import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes } from 'node:crypto';
import { REMOTE_PROTOCOL } from '@/core/remote/model';

const NOISE_NAME = 'Noise_KK_25519_AESGCM_SHA256';
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const NOTHING = Buffer.alloc(0);

export interface RemotePair {
  publicKey: Buffer;
  privateKey: Buffer;
}

export function newPair(): RemotePair {
  const pair = generateKeyPairSync('x25519');
  return {
    publicKey: Buffer.from(pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)),
    privateKey: Buffer.from(pair.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32)),
  };
}

function agree(privateKey: Buffer, publicKey: Buffer): Buffer {
  return diffieHellman({
    privateKey: createPrivateKey({ key: Buffer.concat([PKCS8, privateKey]), format: 'der', type: 'pkcs8' }),
    publicKey: createPublicKey({ key: Buffer.concat([SPKI, publicKey]), format: 'der', type: 'spki' }),
  });
}

function sha256(...parts: Buffer[]): Buffer {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
}

function hmac(key: Buffer, ...parts: Buffer[]): Buffer {
  const hash = createHmac('sha256', key);
  for (const part of parts) hash.update(part);
  return hash.digest();
}

function derive(chain: Buffer, input: Buffer): [Buffer, Buffer] {
  const key = hmac(chain, input);
  const first = hmac(key, Buffer.from([1]));
  return [first, hmac(key, first, Buffer.from([2]))];
}

function nonceOf(counter: number): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(counter), 4);
  return nonce;
}

export function seal(key: Buffer, counter: number, plain: Buffer, extra: Buffer = NOTHING): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonceOf(counter)).setAAD(extra);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(key: Buffer, counter: number, sealed: Buffer, extra: Buffer = NOTHING): Buffer {
  if (sealed.length < 16) throw new Error('A message is too short.');
  const cipher = createDecipheriv('aes-256-gcm', key, nonceOf(counter)).setAAD(extra).setAuthTag(sealed.subarray(-16));
  return Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
}

export function answerHandshake(self: RemotePair, peer: Buffer, linkId: string, message: Buffer, replyFor: (session: string) => Buffer): { asked: Buffer; answer: Buffer; reply: string; up: Buffer; down: Buffer } {
  if (message.length < 48 || message.length > 512 * 1024) throw new Error('The greeting cannot be read.');
  let hash: Buffer = Buffer.alloc(32);
  hash.write(NOISE_NAME, 'latin1');
  let chain: Buffer = Buffer.from(hash);
  let key: Buffer = NOTHING;
  let counter = 0;
  const mixHash = (data: Buffer) => {
    hash = sha256(hash, data);
  };
  const mixKey = (input: Buffer) => {
    [chain, key] = derive(chain, input);
    counter = 0;
  };
  mixHash(Buffer.from(`onprem-access/${REMOTE_PROTOCOL}|${linkId}`));
  mixHash(peer);
  mixHash(self.publicKey);
  const theirs = message.subarray(0, 32);
  mixHash(theirs);
  mixKey(agree(self.privateKey, theirs));
  mixKey(agree(self.privateKey, peer));
  const asked = unseal(key, counter++, message.subarray(32), hash);
  mixHash(message.subarray(32));
  const once = newPair();
  mixHash(once.publicKey);
  mixKey(agree(once.privateKey, theirs));
  mixKey(agree(once.privateKey, peer));
  const reply = randomBytes(32).toString('base64url');
  const sealed = seal(key, counter++, replyFor(reply), hash);
  mixHash(sealed);
  const [up, down] = derive(chain, NOTHING);
  return { asked, answer: Buffer.concat([once.publicKey, sealed]), reply, up, down };
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export function checkCode(agentKey: Buffer, bridgeKey: Buffer): string {
  let value = BigInt(`0x${sha256(Buffer.from('onprem-access-code|'), agentKey, bridgeKey).toString('hex')}`);
  let out = '';
  for (let index = 0; index < 16; index += 1) {
    out += ALPHABET[Number(value % BigInt(ALPHABET.length))];
    value /= BigInt(ALPHABET.length);
  }
  return out.replace(/(.{4})(?=.)/g, '$1-');
}

export interface Frame {
  type: number;
  stream: number;
  payload: Buffer;
}

export function encodeFrame(type: number, stream: number, payload: Buffer = NOTHING): Buffer {
  const head = Buffer.alloc(9);
  head.writeUInt8(type, 0);
  head.writeUInt32BE(stream, 1);
  head.writeUInt32BE(payload.length, 5);
  return Buffer.concat([head, payload]);
}

export function decodeFrames(buffer: Buffer): Frame[] {
  const out: Frame[] = [];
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

export function encodeRecord(counter: number, sealed: Buffer): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt32BE(sealed.length, 0);
  head.writeBigUInt64BE(BigInt(counter), 4);
  return Buffer.concat([head, sealed]);
}

export function decodeRecords(buffer: Buffer): { counter: number; sealed: Buffer }[] {
  const out: { counter: number; sealed: Buffer }[] = [];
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
