import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanPublicUrl, publicUrl } from '@/services/paths';

describe('cleanPublicUrl', () => {
  it('keeps one scheme when it is written twice', () => {
    expect(cleanPublicUrl('https://https://mon.example.com/wizmoni')).toBe('https://mon.example.com/wizmoni');
    expect(cleanPublicUrl('http://https://mon.example.com')).toBe('https://mon.example.com');
    expect(cleanPublicUrl('HTTPS://https:/mon.example.com/')).toBe('https://mon.example.com');
  });

  it('adds https to a bare host and trims spaces and trailing slashes', () => {
    expect(cleanPublicUrl('  mon.example.com/wizmoni/ ')).toBe('https://mon.example.com/wizmoni');
    expect(cleanPublicUrl('http://10.0.0.5:3200/')).toBe('http://10.0.0.5:3200');
  });

  it('leaves an empty value empty', () => {
    expect(cleanPublicUrl(undefined)).toBeUndefined();
    expect(cleanPublicUrl('  ')).toBeUndefined();
  });
});

describe('publicUrl', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('builds links on the cleaned address', () => {
    vi.stubEnv('WIZMONI_URL', 'https://https://mon.example.com');
    expect(publicUrl('/status/shop')).toBe('https://mon.example.com/status/shop');
  });
});
