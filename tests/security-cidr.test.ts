import { describe, expect, it } from 'vitest';
import { contains, inRanges, maskLength, overlaps, parseRange, publicRange, rangeText, readRanges } from '@/core/net/cidr';

const range = (text: string) => parseRange(text)!;

describe('address ranges', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    [' 203.0.113.7/24 ', '203.0.113.0/24'],
    ['203.0.113.7/32', '203.0.113.7'],
    ['8.8.8.8/0', '0.0.0.0/0'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['::FFFF:192.0.2.9/24', '192.0.2.0/24'],
    ['2001:DB8::1', '2001:db8::1'],
    ['2001:db8:0:0:1:0:0:1', '2001:db8::1:0:0:1'],
    ['2001:db8:abcd:12::9/48', '2001:db8:abcd::/48'],
    ['::', '::'],
    ['::/0', '::/0'],
    ['1::', '1::'],
    ['64:ff9b::192.0.2.1', '64:ff9b::c000:201'],
  ])('reads %s as %s', (input, output) => {
    expect(rangeText(range(input))).toBe(output);
  });

  it.each([
    ['255.255.255.0', 24],
    ['255.255.255.255', 32],
    ['0.0.0.0', 0],
    ['255.255.240.0', 20],
    ['ffff:ffff:ffff::', 48],
    ['::', 0],
    ['ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 128],
    ['255.0.255.0', null],
    ['0.0.0.255', null],
    ['24', null],
    ['', null],
  ])('counts the bits of the mask %s: %s', (mask, bits) => {
    expect(maskLength(mask)).toBe(bits);
  });

  it.each(['', '   ', 'example.com', '256.1.1.1', '1.2.3', '1.2.3.4.5', '1.2.3.4/33', '1.2.3.4/-1', '1.2.3.4/', '1.2.3.4/24/1', '/24', '2001:db8::/129', '1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '12345::', 'fe80::1%eth0', '[2001:db8::1]', '1.2.3.4; allow all', 'a'.repeat(5000)])('refuses %j', (input) => {
    expect(parseRange(input)).toBeNull();
  });

  it.each([
    ['203.0.113.0/24', '203.0.113.200', true],
    ['203.0.113.0/24', '203.0.114.1', false],
    ['203.0.113.0/24', '::ffff:203.0.113.5', true],
    ['2001:db8::/32', '2001:db8:ffff::1', true],
    ['2001:db8::/32', '2001:db9::1', false],
    ['0.0.0.0/0', '2001:db8::1', false],
    ['::/0', '192.0.2.1', false],
    ['192.0.2.0/24', 'not an address', false],
  ])('%s holds %s: %s', (outer, inner, expected) => {
    expect(inRanges(inner, [range(outer)])).toBe(expected);
  });

  it('tells containment from overlap', () => {
    const wide = range('198.51.100.0/24');
    const narrow = range('198.51.100.128/25');
    expect([contains(wide, narrow), contains(narrow, wide), overlaps(narrow, wide), overlaps(narrow, range('198.51.100.0/25'))]).toEqual([true, false, true, false]);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111'])('%s is public', (input) => {
    expect(publicRange(range(input))).toBe(true);
  });

  it.each(['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.31.255.255', '192.168.1.1', '198.19.0.1', '224.0.0.1', '255.255.255.255', '0.0.0.0/0', '8.0.0.0/6', '::', '::1', 'fd00::1', 'fe80::1', 'ff02::1', '::ffff:192.168.0.1'])('%s is not public', (input) => {
    expect(publicRange(range(input))).toBe(false);
  });

  it('knows a private address written as a mapped address in hex', () => {
    expect(publicRange(range('::ffff:0a00:0001'))).toBe(false);
  });

  it('leaves unreadable entries out of a list', () => {
    expect(readRanges(['192.0.2.1', 'nope', '', '2001:db8::/32'])).toHaveLength(2);
  });
});
