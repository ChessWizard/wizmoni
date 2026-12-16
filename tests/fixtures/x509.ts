import type { KeyObject } from 'node:crypto';
import { X509Certificate, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isIP } from 'node:net';

function length(size: number): number[] {
  if (size < 0x80) return [size];
  const bytes: number[] = [];
  let rest = size;
  while (rest > 0) {
    bytes.unshift(rest & 0xff);
    rest = Math.floor(rest / 256);
  }
  return [0x80 | bytes.length, ...bytes];
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag, ...length(content.length)]), content]);
}

const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items));
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items));
const explicit = (number: number, content: Buffer) => tlv(0xa0 + number, content);
const octets = (content: Buffer) => tlv(0x04, content);
const bits = (content: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), content]));
const nul = () => Buffer.from([0x05, 0x00]);
const bool = (value: boolean) => tlv(0x01, Buffer.from([value ? 0xff : 0x00]));
const utf8 = (text: string) => tlv(0x0c, Buffer.from(text, 'utf8'));

function integer(value: Buffer): Buffer {
  let body = value;
  while (body.length > 1 && body[0] === 0 && !(body[1] & 0x80)) body = body.subarray(1);
  return tlv(0x02, body[0] & 0x80 ? Buffer.concat([Buffer.from([0]), body]) : body);
}

function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk: number[] = [part & 0x7f];
    let rest = Math.floor(part / 128);
    while (rest > 0) {
      chunk.unshift((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 128);
    }
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

function time(at: Date): Buffer {
  const iso = at.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const year = at.getUTCFullYear();
  return year >= 1950 && year < 2050 ? tlv(0x17, Buffer.from(`${iso.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${iso}Z`));
}

function generalized(at: Date): Buffer {
  return tlv(0x18, Buffer.from(`${at.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`));
}

function name(common: string): Buffer {
  return seq(set(seq(oid('2.5.4.3'), utf8(common))));
}

function ipBytes(ip: string): Buffer {
  if (isIP(ip) === 4) return Buffer.from(ip.split('.').map(Number));
  const halves = ip.split('::');
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  const groups = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  return Buffer.concat(groups.map((group) => Buffer.from([parseInt(group, 16) >> 8, parseInt(group, 16) & 0xff])));
}

function extension(id: string, critical: boolean, value: Buffer): Buffer {
  return seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
}

export interface TestCert {
  pem: string;
  keyPem: string;
  key: KeyObject;
  serial: string;
  der: Buffer;
  cn: string;
  x509: X509Certificate;
}

export interface CertSpec {
  cn: string;
  dns?: string[];
  ips?: string[];
  issuer?: TestCert;
  ca?: boolean;
  notBefore?: Date;
  notAfter?: Date;
  keyType?: 'ec' | 'rsa';
  rsaBits?: number;
  hash?: 'sha256' | 'sha1';
}

const DAY = 86_400_000;

function pemOf(der: Buffer, label: string): string {
  const body = der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '');
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

export function makeCert(spec: CertSpec): TestCert {
  const pair = spec.keyType === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: spec.rsaBits ?? 2048 }) : generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const signer = spec.issuer?.key ?? pair.privateKey;
  const signerType = signer.asymmetricKeyType;
  const hash = spec.hash ?? 'sha256';
  const algorithm =
    signerType === 'rsa'
      ? seq(oid(hash === 'sha1' ? '1.2.840.113549.1.1.5' : '1.2.840.113549.1.1.11'), nul())
      : seq(oid(hash === 'sha1' ? '1.2.840.10045.4.1' : '1.2.840.10045.4.3.2'));
  const serial = randomBytes(9);
  serial[0] &= 0x7f;
  const extensions: Buffer[] = [extension('2.5.29.19', true, spec.ca ? seq(bool(true)) : seq())];
  if (spec.ca) extensions.push(extension('2.5.29.15', true, tlv(0x03, Buffer.from([0x01, 0x06]))));
  const general = [...(spec.dns ?? []).map((item) => tlv(0x82, Buffer.from(item, 'ascii'))), ...(spec.ips ?? []).map((item) => tlv(0x87, ipBytes(item)))];
  if (general.length) extensions.push(extension('2.5.29.17', false, seq(...general)));
  const now = Date.now();
  const tbs = seq(
    explicit(0, integer(Buffer.from([2]))),
    integer(serial),
    algorithm,
    name(spec.issuer?.cn ?? spec.cn),
    seq(time(spec.notBefore ?? new Date(now - DAY)), time(spec.notAfter ?? new Date(now + 90 * DAY))),
    name(spec.cn),
    pair.publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, seq(...extensions)),
  );
  const signature = sign(signerType === 'rsa' ? hash : hash, tbs, signer);
  const der = seq(tbs, algorithm, bits(signature));
  const pem = pemOf(der, 'CERTIFICATE');
  return {
    pem,
    keyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    key: pair.privateKey,
    serial: serial.toString('hex').toUpperCase(),
    der,
    cn: spec.cn,
    x509: new X509Certificate(pem),
  };
}

export function makeCa(cn = 'Test Root CA', spec: Partial<CertSpec> = {}): TestCert {
  return makeCert({ cn, ca: true, notAfter: new Date(Date.now() + 3650 * DAY), ...spec });
}

export function ocspResponse(input: { serial: string; status: 'good' | 'revoked'; signer: TestCert; nextUpdate?: Date }): Buffer {
  const now = new Date();
  const certId = seq(seq(oid('1.3.14.3.2.26'), nul()), octets(randomBytes(20)), octets(randomBytes(20)), integer(Buffer.from(input.serial, 'hex')));
  const status = input.status === 'revoked' ? tlv(0xa1, generalized(new Date(now.getTime() - DAY))) : tlv(0x80, Buffer.alloc(0));
  const single = seq(certId, status, generalized(new Date(now.getTime() - 3_600_000)), explicit(0, generalized(input.nextUpdate ?? new Date(now.getTime() + 7 * DAY))));
  const tbs = seq(explicit(1, name(input.signer.cn)), generalized(now), seq(single));
  const algorithm = seq(oid('1.2.840.10045.4.3.2'));
  const basic = seq(tbs, algorithm, bits(sign('sha256', tbs, input.signer.key)));
  return seq(tlv(0x0a, Buffer.from([0])), explicit(0, seq(oid('1.3.6.1.5.5.7.48.1.1'), octets(basic))));
}

export { DAY };
