export interface AddressRange {
  version: 4 | 6;
  base: bigint;
  bits: number;
}

const WIDTH = { 4: 32, 6: 128 } as const;

function v4(text: string): bigint | null {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return null;
  const parts = text.split('.').map(Number);
  return parts.every((part) => part <= 255) ? parts.reduce((sum, part) => sum * BigInt(256) + BigInt(part), BigInt(0)) : null;
}

function v6(text: string): bigint | null {
  if (!text.includes(':') || !/^[0-9a-f:.]+$/i.test(text)) return null;
  let source = text;
  const tail = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(source);
  if (tail) {
    const low = v4(tail[2]);
    if (low === null) return null;
    source = `${tail[1]}${(low >> BigInt(16)).toString(16)}:${(low & BigInt(0xffff)).toString(16)}`;
  }
  const halves = source.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...left, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'), ...right];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.reduce((sum, group) => (sum << BigInt(16)) + BigInt(parseInt(group, 16)), BigInt(0));
}

const MAPPED = BigInt(0xffff);

function unmapped(range: AddressRange): AddressRange {
  return range.version === 6 && range.bits >= 96 && range.base >> BigInt(32) === MAPPED ? { version: 4, base: range.base & BigInt(0xffffffff), bits: range.bits - 96 } : range;
}

export function parseRange(text: string): AddressRange | null {
  const [address, suffix, ...rest] = text.trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+(\/([0-9]|[12][0-9]|3[0-2]))?$)/i, '').split('/');
  if (rest.length || !address) return null;
  const four = v4(address);
  const value = four ?? v6(address);
  if (value === null) return null;
  const version = four === null ? 6 : 4;
  const width = WIDTH[version];
  if (suffix !== undefined && !/^\d{1,3}$/.test(suffix)) return null;
  const bits = suffix === undefined ? width : Number(suffix);
  if (bits > width) return null;
  const shift = BigInt(width - bits);
  return unmapped({ version, base: (value >> shift) << shift, bits });
}

/** The prefix length that a netmask such as 255.255.255.0 or ffff:ffff:: stands for. */
export function maskLength(mask: string): number | null {
  const four = v4(mask);
  const value = four ?? v6(mask);
  if (value === null) return null;
  const width = WIDTH[four === null ? 6 : 4];
  const bits = value.toString(2).padStart(width, '0');
  return /^1*0*$/.test(bits) ? bits.replace(/0+$/, '').length : null;
}

export function rangeText(range: AddressRange): string {
  const width = WIDTH[range.version];
  const suffix = range.bits === width ? '' : `/${range.bits}`;
  if (range.version === 4) return `${[24, 16, 8, 0].map((shift) => Number((range.base >> BigInt(shift)) & BigInt(255))).join('.')}${suffix}`;
  const groups = Array.from({ length: 8 }, (_, index) => ((range.base >> BigInt((7 - index) * 16)) & BigInt(0xffff)).toString(16));
  let best = { at: -1, length: 1 };
  for (let start = 0; start < 8; start += 1) {
    let length = 0;
    while (start + length < 8 && groups[start + length] === '0') length += 1;
    if (length > best.length) best = { at: start, length };
  }
  const text = best.at < 0 ? groups.join(':') : `${groups.slice(0, best.at).join(':')}::${groups.slice(best.at + best.length).join(':')}`;
  return `${text}${suffix}`;
}

export function contains(outer: AddressRange, inner: AddressRange): boolean {
  if (outer.version !== inner.version || outer.bits > inner.bits) return false;
  const shift = BigInt(WIDTH[outer.version] - outer.bits);
  return outer.base >> shift === inner.base >> shift;
}

export function overlaps(a: AddressRange, b: AddressRange): boolean {
  return contains(a, b) || contains(b, a);
}

const NOT_PUBLIC = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4', '::/127', 'fc00::/7', 'fe80::/10', 'ff00::/8'].map((text) => parseRange(text) as AddressRange);

export function publicRange(range: AddressRange): boolean {
  return !NOT_PUBLIC.some((item) => overlaps(item, range));
}

export function inRanges(address: string, ranges: readonly AddressRange[]): boolean {
  const own = parseRange(address);
  return own !== null && ranges.some((range) => contains(range, own));
}

export function readRanges(texts: readonly string[]): AddressRange[] {
  return texts.map((text) => parseRange(text)).filter((range): range is AddressRange => range !== null);
}
