import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptJson, decryptSecret, encryptJson, encryptSecret, maskSecret } from '@/services/auth/crypto';
import { hashPassword, verifyPassword } from '@/services/auth/password';

const ORIGINAL = process.env.AUTH_SECRET;

describe('stored secrets', () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = 'test-secret-that-is-long-enough-for-wizmoni';
  });
  afterEach(() => {
    process.env.AUTH_SECRET = ORIGINAL;
  });

  it('round-trips and never stores the plain text', () => {
    const stored = encryptSecret('nats-token-123');
    expect(stored.startsWith('v1.')).toBe(true);
    expect(stored).not.toContain('nats-token-123');
    expect(decryptSecret(stored)).toBe('nats-token-123');
  });

  it('uses a fresh nonce for every encryption', () => {
    expect(encryptSecret('same')).not.toBe(encryptSecret('same'));
  });

  it('refuses tampered or foreign ciphertext', () => {
    const stored = encryptSecret('hooks.slack.com/services/T/B/x');
    const parts = stored.split('.');
    parts[3] = Buffer.from('forged').toString('base64url');
    expect(decryptSecret(parts.join('.'))).toBeNull();
    expect(decryptSecret('not-a-secret')).toBeNull();
    process.env.AUTH_SECRET = 'another-secret-that-is-long-enough';
    expect(decryptSecret(stored)).toBeNull();
  });

  it('round-trips JSON such as a key file', () => {
    const key = { type: 'service_account', project_id: 'demo', private_key: '-----BEGIN PRIVATE KEY-----' };
    expect(decryptJson(encryptJson(key))).toEqual(key);
  });

  it('masks without revealing', () => {
    const masked = maskSecret('sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
    expect(masked).not.toContain('abcdefghijklmnop');
    expect(masked.length).toBeGreaterThan(0);
  });

  it('refuses to work without a server secret', () => {
    process.env.AUTH_SECRET = '';
    expect(() => encryptSecret('x')).toThrow(/AUTH_SECRET/);
  });
});

describe('passwords', () => {
  it('verify the right password only', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored).not.toContain('correct horse battery');
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('wrong horse battery', stored)).toBe(false);
  });
});
