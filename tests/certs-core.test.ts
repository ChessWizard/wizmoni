import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expiryHits } from '@/core/certs/alerts';
import { ocspStatus } from '@/core/certs/der';
import { epochMs, sshKeyFacts, tokenFacts, weakSshKey } from '@/core/certs/keys';
import { mergeAttempts, problemsOf } from '@/core/certs/problems';
import type { ReadingFacts } from '@/core/certs/problems';
import type { ManagedStatus, RenewalRequest } from '@/core/certs/renewal';
import { renewalState } from '@/core/certs/renewal';
import { certificateTargets, identityOf } from '@/core/certs/targets';
import type { CertificateCheck } from '@/core/certs/types';
import { DEFAULT_EXPIRY_STEPS, effectiveSteps, expiryLevel, outcomeSignature, readAlert, stepsFrom, validateSteps } from '@/core/certs/types';
import { certHandshake, certWeak } from '@/core/rules/cert-rules';
import type { ResourceConfig } from '@/core/resources/kinds';
import type { RuleContext } from '@/core/rules/types';
import { bundleExpiry, readUpload, usedAnchors } from '@/services/certs/store';
import { factsOf } from '@/services/certs/x509';
import { DAY, makeCa, makeCert, ocspResponse } from './fixtures/x509';

const TLS = { ca: '', cert: '', serverName: '', insecure: false };
const NOW = Date.parse('2026-12-16T12:00:00Z');

function facts(extra: Partial<ReadingFacts> = {}): ReadingFacts {
  return {
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2027-06-01T00:00:00.000Z',
    verify: true,
    authorizationError: null,
    identityError: null,
    keyType: 'EC',
    keyBits: 256,
    signatureAlgorithm: 'ecdsa-with-SHA256',
    chainSignatures: [],
    protocol: 'TLSv1.3',
    ocsp: null,
    ...extra,
  };
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function jwt(claims: Record<string, unknown>): string {
  return `${encode({ alg: 'ed25519-nkey', typ: 'JWT' })}.${encode(claims)}.c2ln`;
}

function sshString(value: Buffer | string): Buffer {
  const body = typeof value === 'string' ? Buffer.from(value) : value;
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body]);
}

function openssh(blob: Buffer, cipher = 'none'): string {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(1);
  const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), sshString(cipher), sshString(cipher === 'none' ? 'none' : 'bcrypt'), sshString(''), count, sshString(blob), sshString(Buffer.alloc(16))]);
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.toString('base64').replace(/(.{70})/g, '$1\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
}

describe('certificate identity', () => {
  it('never sends SNI for an IP address and keeps the name for DNS', () => {
    expect(identityOf({ host: '10.1.2.3', tls: TLS })).toEqual({ name: '10.1.2.3', ip: true, sni: null });
    expect(identityOf({ host: '::1', tls: TLS })).toEqual({ name: '::1', ip: true, sni: null });
    expect(identityOf({ host: 'nats.example.com.', tls: TLS })).toEqual({ name: 'nats.example.com', ip: false, sni: 'nats.example.com' });
    expect(identityOf({ host: '10.1.2.3', tls: { ...TLS, serverName: 'nats-1.internal' } })).toEqual({ name: 'nats-1.internal', ip: false, sni: 'nats-1.internal' });
  });

  it('dials NATS with the right protocol and only requires TLS where the URL asks for it', () => {
    const nats = certificateTargets('nats', { serverUrl: 'tls://10.0.0.1:4222, nats://10.0.0.2:4222', monitorUrl: 'http://10.0.0.1:8222', clientTls: TLS, monitorTls: TLS } as unknown as ResourceConfig);
    expect(nats.map((item) => [item.host, item.protocol, item.required])).toEqual([
      ['10.0.0.1', 'nats', true],
      ['10.0.0.2', 'nats', false],
    ]);
    const prefer = certificateTargets('postgres', { address: 'db.internal', port: 5432, sslMode: 'prefer', tls: TLS } as unknown as ResourceConfig);
    expect(prefer[0]).toMatchObject({ protocol: 'postgres', required: false, verify: false });
    const full = certificateTargets('postgres', { address: 'db.internal', port: 5432, sslMode: 'verify-full', tls: TLS } as unknown as ResourceConfig);
    expect(full[0]).toMatchObject({ required: true, verify: true });
    expect(certificateTargets('postgres', { address: 'db.internal', port: 5432, sslMode: 'disable', tls: TLS } as unknown as ResourceConfig)).toEqual([]);
  });
});

describe('certificate problems', () => {
  it('reads a clean handshake as valid', () => {
    expect(problemsOf(facts(), NOW)).toEqual([]);
  });

  it('reports an expired leaf once and not again as untrusted', () => {
    const codes = problemsOf(facts({ validTo: '2026-12-01T00:00:00.000Z', authorizationError: 'CERT_HAS_EXPIRED' }), NOW).map((problem) => problem.code);
    expect(codes).toEqual(['expired']);
  });

  it('blames the chain when an intermediate expired but the leaf is in date', () => {
    expect(problemsOf(facts({ authorizationError: 'CERT_HAS_EXPIRED' }), NOW)).toEqual([{ code: 'untrusted', detail: 'CERT_HAS_EXPIRED (a certificate in the chain)' }]);
  });

  it('ignores verification and name errors when verification is off', () => {
    expect(problemsOf(facts({ verify: false, authorizationError: 'SELF_SIGNED_CERT_IN_CHAIN', identityError: 'Host: x is not in the cert' }), NOW)).toEqual([]);
  });

  it('reports a revoked certificate from OCSP and weak parts separately', () => {
    const codes = problemsOf(facts({ ocsp: { status: 'revoked', revokedAt: '2026-12-01T00:00:00Z' }, keyType: 'RSA', keyBits: 1024, signatureAlgorithm: 'sha1WithRSAEncryption', protocol: 'TLSv1.1' }), NOW).map((problem) => problem.code);
    expect(codes).toEqual(['revoked', 'weak-key', 'weak-signature', 'old-protocol']);
  });

  it('does not count the self-signature of a root as weak', () => {
    expect(problemsOf(facts({ chainSignatures: [{ subject: 'Old Root', algorithm: 'sha1WithRSAEncryption', selfSigned: true }] }), NOW)).toEqual([]);
  });

  it('treats a retry that succeeds as recovered and unconfirmed', () => {
    const base = { status: 'problem', problems: [{ code: 'untrusted', detail: 'X' }], failure: null, attempts: 1, error: null } as unknown as CertificateCheck;
    const merged = mergeAttempts(base, { ...base, status: 'valid', problems: [] } as CertificateCheck, outcomeSignature);
    expect(merged).toMatchObject({ status: 'valid', confirmed: false, attempts: 2, recovered: 'untrusted' });
    expect(mergeAttempts(base, base, outcomeSignature).confirmed).toBe(true);
  });
});

describe('expiry steps', () => {
  it('bounds and validates the steps', () => {
    expect(stepsFrom({ infoDays: 45, warnDays: -1, critDays: 'x', finalDays: 2 })).toEqual({ infoDays: 45, warnDays: 14, critDays: 7, finalDays: 2 });
    expect(validateSteps({ infoDays: 30, warnDays: 14, critDays: 7, finalDays: 1 })).toBeNull();
    expect(validateSteps({ infoDays: 30, warnDays: 3, critDays: 7, finalDays: 1 })).toBe('certs.error.stepOrder');
    expect(validateSteps({ infoDays: 30, warnDays: 14, critDays: 7, finalDays: 9 })).toBe('certs.error.finalStep');
    expect(validateSteps({ infoDays: 1.5, warnDays: 1, critDays: 1, finalDays: 0 })).toBe('certs.error.steps');
  });

  it('steps severity up and adds a final reminder', () => {
    expect(expiryLevel(40, DEFAULT_EXPIRY_STEPS)).toBeNull();
    expect(expiryLevel(20, DEFAULT_EXPIRY_STEPS)).toBe('INFO');
    expect(expiryLevel(10, DEFAULT_EXPIRY_STEPS)).toBe('WARN');
    expect(expiryLevel(5, DEFAULT_EXPIRY_STEPS)).toBe('CRIT');
    expect(expiryLevel(-1, DEFAULT_EXPIRY_STEPS)).toBe('CRIT');
    const hits = expiryHits({ subject: 'cert:a', address: 'a', certSubject: 'a', issuer: 'CA', validTo: '2026-12-17T00:00:00Z', daysLeft: 0.5, steps: DEFAULT_EXPIRY_STEPS, evidence: {} });
    expect(hits.map((hit) => [hit.subject, hit.severity])).toEqual([
      ['cert:a', 'CRIT'],
      ['cert:a:final', 'CRIT'],
    ]);
  });

  it('applies a per-certificate override over the project steps', () => {
    expect(effectiveSteps(DEFAULT_EXPIRY_STEPS, readAlert({ mode: 'off' }))).toBeNull();
    expect(effectiveSteps(DEFAULT_EXPIRY_STEPS, readAlert({ mode: 'custom', infoDays: 60, warnDays: 30, critDays: 10, finalDays: 2 }))).toEqual({ infoDays: 60, warnDays: 30, critDays: 10, finalDays: 2 });
    expect(effectiveSteps(DEFAULT_EXPIRY_STEPS, readAlert({ mode: 'nonsense' }))).toEqual(DEFAULT_EXPIRY_STEPS);
  });
});

describe('certificate rules', () => {
  it('stays quiet about handshakes when the collection itself failed', () => {
    const check = { address: 'a:1', status: 'unreachable', streak: 5, error: 'refused', failure: { stage: 'connect', code: 'ECONNREFUSED' }, attempts: 2 } as unknown as CertificateCheck;
    expect(certHandshake.evaluate({ certificates: [check], params: { checks: 2 }, error: 'down' } as unknown as RuleContext<{ checks: number }>)).toEqual([]);
    expect(certHandshake.evaluate({ certificates: [check], params: { checks: 2 } } as unknown as RuleContext<{ checks: number }>)).toHaveLength(1);
  });

  it('names a weak signature', () => {
    const check = { address: 'a:1', ok: true, protocol: 'TLSv1.3', keyType: 'RSA', keyBits: 2048, signatureAlgorithm: 'sha1WithRSAEncryption', problems: [{ code: 'weak-signature', detail: 'sha1' }] } as unknown as CertificateCheck;
    expect(certWeak.evaluate({ certificates: [check], params: { _: true } } as unknown as RuleContext<{ _: boolean }>)[0].params).toMatchObject({ signature: 'sha1WithRSAEncryption' });
  });
});

describe('OCSP', () => {
  const ca = makeCa('OCSP Root');
  const leaf = makeCert({ cn: 'leaf', dns: ['leaf.test'], issuer: ca });

  it('reads good, revoked and stale answers for the certificate serial', () => {
    expect(ocspStatus(new Uint8Array(ocspResponse({ serial: leaf.serial, status: 'good', signer: ca })), leaf.serial, Date.now())?.status).toBe('good');
    expect(ocspStatus(new Uint8Array(ocspResponse({ serial: leaf.serial, status: 'revoked', signer: ca })), leaf.serial, Date.now())?.status).toBe('revoked');
    expect(ocspStatus(new Uint8Array(ocspResponse({ serial: leaf.serial, status: 'good', signer: ca, nextUpdate: new Date(Date.now() - DAY) })), leaf.serial, Date.now())?.status).toBe('unknown');
    expect(ocspStatus(new Uint8Array(ocspResponse({ serial: 'ABCDEF', status: 'revoked', signer: ca })), leaf.serial, Date.now())).toBeNull();
    expect(ocspStatus(new Uint8Array([1, 2, 3]), leaf.serial, Date.now())).toBeNull();
  });
});

describe('cert-manager renewal', () => {
  const request: RenewalRequest = { via: 'cert-manager', name: 'api-tls', requestedAt: NOW, by: 'me', previousNotAfter: '2027-01-01T00:00:00Z', previousRevision: 3 };
  const status = (extra: Partial<ManagedStatus>): ManagedStatus => ({ ready: true, readyMessage: 'ok', notAfter: '2027-01-01T00:00:00Z', issuing: false, issuingMessage: null, revision: 3, failedAttempts: null, lastFailureTime: null, ...extra });

  it('follows a renewal from request to result', () => {
    expect(renewalState(request, status({}), NOW + 1_000).state).toBe('requested');
    expect(renewalState(request, status({ issuing: true, issuingMessage: 'Issuing' }), NOW + 1_000)).toEqual({ state: 'issuing', message: 'Issuing' });
    expect(renewalState(request, status({ revision: 4, notAfter: '2027-03-01T00:00:00Z' }), NOW + 60_000).state).toBe('renewed');
    expect(renewalState(request, status({ issuing: true, lastFailureTime: new Date(NOW + 5_000).toISOString(), issuingMessage: 'order failed' }), NOW + 60_000)).toEqual({ state: 'failed', message: 'order failed' });
    expect(renewalState(request, status({}), NOW + 31 * 60_000).state).toBe('stalled');
    expect(renewalState(request, null, NOW).state).toBe('failed');
  });
});

describe('tokens and keys', () => {
  it('reads expiry in seconds or milliseconds and ignores zero', () => {
    expect(epochMs(1_800_000_000)).toBe(1_800_000_000_000);
    expect(epochMs(1_800_000_000_000)).toBe(1_800_000_000_000);
    expect(epochMs(0)).toBeNull();
    expect(epochMs(-5)).toBeNull();
  });

  it('separates the format of a token from what it carries', () => {
    expect(tokenFacts('s3cr3t-opaque-token', 'token')).toMatchObject({ format: 'opaque', expiresAt: null });
    expect(tokenFacts('a.b', 'token').format).toBe('opaque');
    expect(tokenFacts('Bearer ' + jwt({ sub: 'svc', exp: 1_800_000_000, scope: 'read write' }), 'token')).toMatchObject({ format: 'jwt', subject: 'svc', expiresAt: 1_800_000_000_000, permissions: ['scope: read write'] });
    expect(tokenFacts(jwt({ sub: 'svc', exp: 0 }), 'token').expiresAt).toBeNull();
    const creds = `-----BEGIN NATS USER JWT-----\n${jwt({ sub: 'UABC', nats: { pub: { allow: ['orders.>'] }, sub: { deny: ['admin.>'] }, type: 'user' } })}\n------END NATS USER JWT------\n`;
    expect(tokenFacts(creds, 'creds')).toMatchObject({ format: 'nats-creds', subject: 'UABC', expiresAt: null, permissions: ['pub allow: orders.>', 'sub deny: admin.>'] });
    expect(tokenFacts('not creds', 'creds').format).toBe('unreadable');
  });

  it('reads the key type and size of OpenSSH keys', () => {
    const ed = sshKeyFacts(openssh(Buffer.concat([sshString('ssh-ed25519'), sshString(Buffer.alloc(32, 7))])));
    expect(ed).toMatchObject({ format: 'openssh', keyType: 'ssh-ed25519', bits: 256, encrypted: false });
    const modulus = Buffer.concat([Buffer.from([0x00, 0xc0]), Buffer.alloc(127, 1)]);
    const rsa = sshKeyFacts(openssh(Buffer.concat([sshString('ssh-rsa'), sshString(Buffer.from([1, 0, 1])), sshString(modulus)]), 'aes256-ctr'));
    expect(rsa).toMatchObject({ keyType: 'ssh-rsa', bits: 1024, encrypted: true });
    expect(weakSshKey(rsa.keyType, rsa.bits)).toBe(true);
    expect(weakSshKey(ed.keyType, ed.bits)).toBe(false);
    expect(sshKeyFacts('hello').format).toBe('unreadable');
  });
});

describe('uploaded certificates', () => {
  const ca = makeCa('Upload Root');
  const leaf = makeCert({ cn: 'client-1', dns: ['client-1'], issuer: ca });
  const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  it('checks that a client certificate comes with its own key', () => {
    expect(readUpload({ name: 'c', kind: 'client', pem: leaf.pem })).toEqual({ error: 'certs.error.keyRequired' });
    expect(readUpload({ name: 'c', kind: 'client', pem: leaf.pem, key: other })).toEqual({ error: 'certs.error.keyMismatch' });
    expect(readUpload({ name: 'c', kind: 'ca', pem: ca.pem, key: ca.keyPem })).toEqual({ error: 'certs.error.keyNotAllowed' });
    expect(readUpload({ name: 'c', kind: 'server', pem: 'nothing' })).toEqual({ error: 'certs.error.noCertificate' });
    const parsed = readUpload({ name: 'c', kind: 'client', pem: ca.pem + leaf.pem, key: leaf.keyPem });
    expect('error' in parsed).toBe(false);
    if (!('error' in parsed)) {
      expect(parsed.leaf.subject).toBe('client-1');
      expect(parsed.chain.map((item) => item.subject)).toEqual(['Upload Root']);
      expect(parsed.warnings).toEqual([]);
      expect(parsed.key).toContain('PRIVATE KEY');
    }
  });

  it('opens an encrypted key with its passphrase', () => {
    const encrypted = leaf.key.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw' }).toString();
    expect(readUpload({ name: 'c', kind: 'client', pem: leaf.pem, key: encrypted })).toEqual({ error: 'certs.error.keyEncrypted' });
    expect(readUpload({ name: 'c', kind: 'client', pem: leaf.pem, key: encrypted, passphrase: 'wrong' })).toEqual({ error: 'certs.error.passphrase' });
    expect('error' in readUpload({ name: 'c', kind: 'client', pem: leaf.pem, key: encrypted, passphrase: 'pw' })).toBe(false);
  });

  it('dates a CA bundle by the CA that is in use, else by its last CA', () => {
    const soon = makeCa('Soon Root', { notAfter: new Date(Date.now() + 10 * DAY) });
    const later = makeCa('Later Root', { notAfter: new Date(Date.now() + 900 * DAY) });
    const served = makeCert({ cn: 'svc', dns: ['svc'], issuer: later });
    const bundle = [factsOf(soon.x509), factsOf(later.x509)];
    const stored = { leaf: bundle[0], chain: [bundle[1]] };
    expect(bundleExpiry('ca', stored, new Set())).toBe(bundle[1].validTo);
    const used = usedAnchors(bundle, [[factsOf(served.x509)]]);
    expect([...used]).toEqual([bundle[1].fingerprint256]);
    expect(bundleExpiry('ca', stored, usedAnchors(bundle, [[factsOf(makeCert({ cn: 'x', issuer: soon }).x509)]]))).toBe(bundle[0].validTo);
    expect(bundleExpiry('client', { leaf: factsOf(leaf.x509), chain: [factsOf(ca.x509)] }, new Set())).toBe(factsOf(leaf.x509).validTo);
  });
});
