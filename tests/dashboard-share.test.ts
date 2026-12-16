import { describe, expect, it } from 'vitest';
import { clientIp, inNetworks, isShareAccess, parseIp, parseNetwork, shareDecision, shareInputSchema } from '@/core/dashboards/share';

function headers(values: Record<string, string>) {
  return { get: (name: string) => values[name.toLowerCase()] ?? null };
}

describe('share addresses', () => {
  it('reads IPv4, IPv6 and IPv4-mapped addresses', () => {
    expect(parseIp('10.1.2.3')).toEqual({ family: 4, bytes: [10, 1, 2, 3] });
    expect(parseIp('::ffff:10.1.2.3')).toEqual({ family: 4, bytes: [10, 1, 2, 3] });
    expect(parseIp('[2001:db8::1]')).toEqual({ family: 6, bytes: [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] });
    expect(parseIp('::')?.bytes.every((byte) => byte === 0)).toBe(true);
    expect(parseIp('fe80::1%en0')?.family).toBe(6);
    for (const bad of ['', '10.1.2', '10.1.2.256', '010.1.2.3', '1::2::3', 'gggg::1', '1:2:3:4:5:6:7:8:9', 'example.com']) expect(parseIp(bad)).toBeNull();
  });

  it('reads ranges and matches addresses against them', () => {
    expect(parseNetwork('10.0.0.0/8')).toMatchObject({ family: 4, prefix: 8 });
    expect(parseNetwork('192.168.1.7')).toMatchObject({ prefix: 32 });
    expect(parseNetwork('2001:db8::/32')).toMatchObject({ family: 6, prefix: 32 });
    expect(parseNetwork('10.0.0.0/33')).toBeNull();
    expect(parseNetwork('10.0.0.0/x')).toBeNull();
    const office = ['10.0.0.0/8', '192.168.1.0/25', '2001:db8::/32'];
    expect(inNetworks('10.200.3.4', office)).toBe(true);
    expect(inNetworks('192.168.1.127', office)).toBe(true);
    expect(inNetworks('192.168.1.128', office)).toBe(false);
    expect(inNetworks('::ffff:10.9.9.9', office)).toBe(true);
    expect(inNetworks('2001:db8:ffff::5', office)).toBe(true);
    expect(inNetworks('2001:db9::5', office)).toBe(false);
    expect(inNetworks('0.0.0.0', ['0.0.0.0/0'])).toBe(true);
    expect(inNetworks(null, office)).toBe(false);
    expect(inNetworks('not-an-ip', ['0.0.0.0/0'])).toBe(false);
  });

  it('takes the address the nearest proxy saw', () => {
    expect(clientIp(headers({ 'x-real-ip': '10.0.0.5', 'x-forwarded-for': '1.2.3.4, 10.0.0.9' }))).toBe('10.0.0.5');
    expect(clientIp(headers({ 'x-forwarded-for': '1.2.3.4, 10.0.0.9' }))).toBe('10.0.0.9');
    expect(clientIp(headers({ 'x-real-ip': 'junk', 'x-forwarded-for': '10.0.0.9' }))).toBe('10.0.0.9');
    expect(clientIp(headers({ 'x-forwarded-for': 'junk' }))).toBeNull();
    expect(clientIp(headers({}))).toBeNull();
  });
});

describe('share settings', () => {
  it('cleans and checks the input', () => {
    const parsed = shareInputSchema.parse({ access: 'network', networks: [' 10.0.0.0/8 ', '10.0.0.0/8', ''], domain: ' Dash.Example.COM. ' });
    expect(parsed).toMatchObject({ access: 'network', networks: ['10.0.0.0/8'], domain: 'dash.example.com', expiresAt: null, allowRange: true, allowExport: false });
    const issue = (input: unknown) => {
      const result = shareInputSchema.safeParse(input);
      return result.success ? null : result.error.issues[0]?.message;
    };
    expect(issue({ access: 'network', networks: [] })).toBe('dashboards.share.error.noNetworks');
    expect(issue({ access: 'network', networks: ['10.0.0.0/40'] })).toBe('dashboards.share.error.network');
    expect(issue({ access: 'organization', domain: 'dash.example.com' })).toBe('dashboards.share.error.domainAccess');
    expect(issue({ access: 'public', domain: 'not a domain' })).toBe('dashboards.share.error.domain');
    expect(issue({ access: 'public', networks: Array.from({ length: 33 }, (_, index) => `10.0.0.${index}`) })).toBe('dashboards.share.error.networks');
    expect(issue({ access: 'sometimes' })).toBeTruthy();
    expect(isShareAccess('public')).toBe(true);
    expect(isShareAccess('everyone')).toBe(false);
  });

  it('decides who may open a share', () => {
    const now = Date.UTC(2026, 11, 15);
    const share = (access: string, extra: { expiresAt?: Date | null; networks?: string[] } = {}) => ({ access, expiresAt: extra.expiresAt ?? null, networks: extra.networks ?? [] });
    const anonymous = { signedIn: false, ip: '203.0.113.7' };
    const member = { signedIn: true, ip: '203.0.113.7' };
    expect(shareDecision(share('off'), member, now)).toBe('off');
    expect(shareDecision(share('weird'), member, now)).toBe('off');
    expect(shareDecision(share('public', { expiresAt: new Date(now - 1) }), member, now)).toBe('expired');
    expect(shareDecision(share('public', { expiresAt: new Date(now + 60_000) }), anonymous, now)).toBeNull();
    expect(shareDecision(share('organization'), anonymous, now)).toBe('signIn');
    expect(shareDecision(share('organization'), member, now)).toBeNull();
    expect(shareDecision(share('network', { networks: ['10.0.0.0/8'] }), anonymous, now)).toBe('network');
    expect(shareDecision(share('network', { networks: ['203.0.113.0/24'] }), anonymous, now)).toBeNull();
    expect(shareDecision(share('network', { networks: ['10.0.0.0/8'] }), member, now)).toBeNull();
  });

  it('reads the password choice', () => {
    expect(shareInputSchema.parse({ access: 'public' }).password).toBeUndefined();
    expect(shareInputSchema.parse({ access: 'public', password: null }).password).toBeNull();
    expect(shareInputSchema.parse({ access: 'public', password: 'correct horse' }).password).toBe('correct horse');
    const issue = (password: unknown) => {
      const result = shareInputSchema.safeParse({ access: 'public', password });
      return result.success ? null : result.error.issues[0]?.message;
    };
    expect(issue('short')).toBe('dashboards.share.error.passwordShort');
    expect(issue('x'.repeat(129))).toBe('dashboards.share.error.passwordLong');
  });

  it('asks for the password after the other checks pass', () => {
    const now = Date.UTC(2026, 11, 15);
    const locked = (access: string, extra: { expiresAt?: Date | null; networks?: string[] } = {}) => ({ access, expiresAt: extra.expiresAt ?? null, networks: extra.networks ?? [], locked: true });
    const anonymous = { signedIn: false, ip: '203.0.113.7' };
    expect(shareDecision(locked('public'), anonymous, now)).toBe('password');
    expect(shareDecision(locked('public'), { ...anonymous, unlocked: true }, now)).toBeNull();
    expect(shareDecision(locked('public'), { signedIn: true, ip: null }, now)).toBe('password');
    expect(shareDecision(locked('organization'), anonymous, now)).toBe('signIn');
    expect(shareDecision(locked('network', { networks: ['10.0.0.0/8'] }), anonymous, now)).toBe('network');
    expect(shareDecision(locked('public', { expiresAt: new Date(now - 1) }), { ...anonymous, unlocked: true }, now)).toBe('expired');
    expect(shareDecision(locked('off'), { ...anonymous, unlocked: true }, now)).toBe('off');
  });
});
