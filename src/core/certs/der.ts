export interface DerNode {
  tag: number;
  constructed: boolean;
  start: number;
  contentStart: number;
  end: number;
}

export function readNode(bytes: Uint8Array, offset: number): DerNode {
  if (offset + 2 > bytes.length) throw new Error('DER value is cut short');
  const tag = bytes[offset];
  if ((tag & 0x1f) === 0x1f) throw new Error('DER tag numbers above 30 are not read');
  let cursor = offset + 1;
  let length = bytes[cursor++];
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 4) throw new Error('DER length is not definite');
    length = 0;
    for (let index = 0; index < count; index++) length = length * 256 + bytes[cursor++];
  }
  const end = cursor + length;
  if (end > bytes.length) throw new Error('DER value is cut short');
  return { tag, constructed: (tag & 0x20) !== 0, start: offset, contentStart: cursor, end };
}

export function childrenOf(bytes: Uint8Array, node: DerNode): DerNode[] {
  const out: DerNode[] = [];
  let offset = node.contentStart;
  while (offset < node.end) {
    const child = readNode(bytes, offset);
    out.push(child);
    offset = child.end;
  }
  return out;
}

export function contentOf(bytes: Uint8Array, node: DerNode): Uint8Array {
  return bytes.subarray(node.contentStart, node.end);
}

export function oidOf(bytes: Uint8Array, node: DerNode): string {
  const content = contentOf(bytes, node);
  if (!content.length) return '';
  const parts: number[] = [Math.floor(content[0] / 40), content[0] % 40];
  let value = 0;
  for (let index = 1; index < content.length; index++) {
    value = value * 128 + (content[index] & 0x7f);
    if (!(content[index] & 0x80)) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join('.');
}

export function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function serialHex(value: string): string {
  const clean = value.replace(/[^0-9a-f]/gi, '').toUpperCase().replace(/^0+/, '');
  return clean || '0';
}

export function timeOf(bytes: Uint8Array, node: DerNode): string | null {
  const text = new TextDecoder().decode(contentOf(bytes, node));
  const match = node.tag === 0x18 ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z$/.exec(text) : /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text);
  if (!match) return null;
  const year = node.tag === 0x18 ? Number(match[1]) : Number(match[1]) + (Number(match[1]) >= 50 ? 1900 : 2000);
  const at = Date.UTC(year, Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

export function base64Bytes(text: string): Uint8Array {
  const binary = atob(text.replace(/\s+/g, ''));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export const SIGNATURE_ALGORITHMS: Record<string, string> = {
  '1.2.840.113549.1.1.2': 'md2WithRSAEncryption',
  '1.2.840.113549.1.1.4': 'md5WithRSAEncryption',
  '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption',
  '1.2.840.113549.1.1.10': 'RSASSA-PSS',
  '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
  '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
  '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
  '1.2.840.113549.1.1.14': 'sha224WithRSAEncryption',
  '1.2.840.10045.4.1': 'ecdsa-with-SHA1',
  '1.2.840.10045.4.3.1': 'ecdsa-with-SHA224',
  '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
  '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
  '1.2.840.10045.4.3.4': 'ecdsa-with-SHA512',
  '1.2.840.10040.4.3': 'dsa-with-SHA1',
  '2.16.840.1.101.3.4.3.2': 'dsa-with-SHA256',
  '1.3.101.112': 'Ed25519',
  '1.3.101.113': 'Ed448',
};

export function signatureAlgorithmOf(der: Uint8Array): string | null {
  try {
    const certificate = readNode(der, 0);
    const parts = childrenOf(der, certificate);
    if (parts.length < 3 || parts[1].tag !== 0x30) return null;
    const [oid] = childrenOf(der, parts[1]);
    if (!oid || oid.tag !== 0x06) return null;
    const id = oidOf(der, oid);
    return SIGNATURE_ALGORITHMS[id] ?? id;
  } catch {
    return null;
  }
}

export interface OcspStatus {
  status: 'good' | 'revoked' | 'unknown';
  revokedAt: string | null;
  thisUpdate: string | null;
  nextUpdate: string | null;
}

const OCSP_BASIC = '1.3.6.1.5.5.7.48.1.1';

export function ocspStatus(response: Uint8Array, serial: string, now: number): OcspStatus | null {
  try {
    const root = readNode(response, 0);
    const [statusNode, bytesNode] = childrenOf(response, root);
    if (!statusNode || statusNode.tag !== 0x0a || contentOf(response, statusNode)[0] !== 0 || !bytesNode || bytesNode.tag !== 0xa0) return null;
    const [responseBytes] = childrenOf(response, bytesNode);
    const [type, octets] = childrenOf(response, responseBytes);
    if (!type || oidOf(response, type) !== OCSP_BASIC || !octets || octets.tag !== 0x04) return null;
    const basic = contentOf(response, octets);
    const [tbs] = childrenOf(basic, readNode(basic, 0));
    const list = childrenOf(basic, tbs).find((node) => node.tag === 0x30);
    if (!list) return null;
    const wanted = serialHex(serial);
    for (const single of childrenOf(basic, list)) {
      const [certId, certStatus, thisUpdate, ...rest] = childrenOf(basic, single);
      if (!certId || !certStatus) continue;
      const idParts = childrenOf(basic, certId);
      const serialNode = idParts[3];
      if (!serialNode || serialNode.tag !== 0x02 || serialHex(hexOf(contentOf(basic, serialNode))) !== wanted) continue;
      const nextNode = rest.find((node) => node.tag === 0xa0);
      const next = nextNode ? childrenOf(basic, nextNode)[0] : undefined;
      const nextUpdate = next ? timeOf(basic, next) : null;
      const out: OcspStatus = { status: 'unknown', revokedAt: null, thisUpdate: thisUpdate ? timeOf(basic, thisUpdate) : null, nextUpdate };
      if (certStatus.tag === 0xa1) {
        const [time] = childrenOf(basic, certStatus);
        return { ...out, status: 'revoked', revokedAt: time ? timeOf(basic, time) : null };
      }
      if (certStatus.tag === 0x80) {
        const fresh = nextUpdate === null || Date.parse(nextUpdate) >= now;
        return { ...out, status: fresh ? 'good' : 'unknown' };
      }
      return out;
    }
    return null;
  } catch {
    return null;
  }
}
