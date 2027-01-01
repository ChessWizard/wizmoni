import { generateKeyPairSync, sign } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  auditExportConfigSchema,
  auditExportInputSchema,
  backoffMs,
  bigQueryRows,
  destinationOf,
  isDue,
  jsonArray,
  mergeSecrets,
  ndjson,
  objectName,
  octetFrame,
  splunkBody,
  syslogMessage,
  toRecord,
  webhookPayload,
} from '@/core/audit/export';
import { canChangeMember, canGrant, effectiveRole } from '@/core/auth/access';
import { CONSOLE_AREAS } from '@/core/auth/claims';
import type { IdClaims } from '@/core/auth/sso';
import { claimsProblem, identityProblem, parseDomains, parseRoleMap, passwordAllowed, roleFromClaims, roleMapText, signInRole, ssoInputSchema, syncedRole } from '@/core/auth/sso';
import { bearerOf, credsJwt, isAccepted, jwtClaims, maskKeyId, securityHits, stateOf } from '@/core/security/inventory';
import type { ExposedInstance, GceFirewall } from '@/core/security/ports';
import { exposuresOf, isWorldRange, parsePorts } from '@/core/security/ports';
import { readSecuritySettings, securitySettingsInputSchema } from '@/core/security/settings';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-13T12:00:00Z');
const SETTINGS = readSecuritySettings({});

const vm = (name: string, extra: Partial<ExposedInstance> = {}): ExposedInstance => ({
  name,
  zone: 'https://www.googleapis.com/compute/v1/projects/acme/zones/europe-west4-a',
  status: 'RUNNING',
  tags: { items: ['nats'] },
  networkInterfaces: [{ network: 'https://www.googleapis.com/compute/v1/projects/acme/global/networks/default', accessConfigs: [{ natIP: '34.1.2.3' }] }],
  ...extra,
});

const rule = (name: string, extra: Partial<GceFirewall> = {}): GceFirewall => ({
  name,
  network: 'https://www.googleapis.com/compute/v1/projects/acme/global/networks/default',
  direction: 'INGRESS',
  priority: 1000,
  sourceRanges: ['0.0.0.0/0'],
  allowed: [{ IPProtocol: 'tcp', ports: ['22'] }],
  ...extra,
});

describe('open port analysis', () => {
  it('parses port lists and world ranges', () => {
    expect(parsePorts(['22', '8000-8100', 'bad', '70000'])).toEqual([
      { from: 22, to: 22 },
      { from: 8000, to: 8100 },
    ]);
    expect(parsePorts(undefined)).toEqual([{ from: 0, to: 65535 }]);
    expect(isWorldRange('0.0.0.0/0')).toBe(true);
    expect(isWorldRange('::/0')).toBe(true);
    expect(isWorldRange('10.0.0.0/8')).toBe(false);
  });

  it('flags SSH open to the internet on a VM with a public address', () => {
    const [exposure, ...rest] = exposuresOf('acme', [rule('allow-ssh')], [vm('nats-1')]);
    expect(rest).toHaveLength(0);
    expect(exposure.key).toBe('open-port:acme/europe-west4-a/nats-1/allow-ssh');
    expect(exposure.ports.map((port) => port.service)).toEqual(['ssh']);
    expect(exposure.risk).toBe('high');
    expect(exposure.externalIps).toEqual(['34.1.2.3']);
    expect(exposure.network).toBe('default');
  });

  it('ignores private VMs, narrow sources, egress and disabled rules, and web ports', () => {
    const privateVm = vm('db', { networkInterfaces: [{ network: 'default', accessConfigs: [] }] });
    expect(exposuresOf('acme', [rule('allow-ssh')], [privateVm])).toEqual([]);
    expect(exposuresOf('acme', [rule('office', { sourceRanges: ['203.0.113.0/24'] })], [vm('a')])).toEqual([]);
    expect(exposuresOf('acme', [rule('out', { direction: 'EGRESS' })], [vm('a')])).toEqual([]);
    expect(exposuresOf('acme', [rule('off', { disabled: true })], [vm('a')])).toEqual([]);
    expect(exposuresOf('acme', [rule('web', { allowed: [{ IPProtocol: 'tcp', ports: ['80', '443'] }] })], [vm('a')])).toEqual([]);
  });

  it('respects target tags and service accounts', () => {
    expect(exposuresOf('acme', [rule('tagged', { targetTags: ['bastion'] })], [vm('a')])).toEqual([]);
    expect(exposuresOf('acme', [rule('tagged', { targetTags: ['nats'] })], [vm('a')])).toHaveLength(1);
    const withSa = vm('b', { serviceAccounts: [{ email: 'edge@acme.iam.gserviceaccount.com' }] });
    expect(exposuresOf('acme', [rule('sa', { targetServiceAccounts: ['other@acme.iam.gserviceaccount.com'] })], [withSa])).toEqual([]);
    expect(exposuresOf('acme', [rule('sa', { targetServiceAccounts: ['edge@acme.iam.gserviceaccount.com'] })], [withSa])).toHaveLength(1);
  });

  it('lets a world deny rule with the same or higher priority block the port', () => {
    const deny = rule('deny-ssh', { priority: 900, allowed: undefined, denied: [{ IPProtocol: 'tcp', ports: ['22'] }] });
    expect(exposuresOf('acme', [rule('allow-ssh'), deny], [vm('a')])).toEqual([]);
    const weaker = { ...deny, priority: 1100 };
    expect(exposuresOf('acme', [rule('allow-ssh'), weaker], [vm('a')])).toHaveLength(1);
  });

  it('marks all-port and critical services as critical, and adds ports resources declare', () => {
    const all = exposuresOf('acme', [rule('any', { allowed: [{ IPProtocol: 'all' }] })], [vm('a')]);
    expect(all[0].allPorts).toBe(true);
    expect(all[0].risk).toBe('critical');
    const declared = new Map([['acme/europe-west4-a/a', [{ port: 8222, resourceId: 'r1', resourceName: 'nats-1', risk: 'critical' as const }, { port: 9500, resourceId: 'r2', resourceName: 'api', risk: 'high' as const }]]]);
    const [range] = exposuresOf('acme', [rule('range', { allowed: [{ IPProtocol: 'tcp', ports: ['8000-9999'] }] })], [vm('a')], declared);
    expect(range.risk).toBe('critical');
    expect(range.ports.find((port) => port.from === 8222 && port.resource === 'nats-1')?.service).toBe('natsMonitor');
    expect(range.ports.find((port) => port.from === 9500)?.service).toBe('declared');
    expect(range.resourceIds.sort()).toEqual(['r1', 'r2']);
  });
});

describe('key, certificate and token states', () => {
  it('orders expired, expiring, personal and rotation states', () => {
    expect(stateOf({ kind: 'client-cert', expiresAt: NOW - DAY, changedAt: null }, SETTINGS, NOW)).toMatchObject({ state: 'expired', severity: 'CRIT' });
    expect(stateOf({ kind: 'client-cert', expiresAt: NOW + 3 * DAY, changedAt: null }, SETTINGS, NOW)).toMatchObject({ state: 'expiring', severity: 'CRIT', daysLeft: 3 });
    expect(stateOf({ kind: 'token', expiresAt: NOW + 15 * DAY, changedAt: null }, SETTINGS, NOW)).toMatchObject({ state: 'expiring', severity: 'WARN' });
    expect(stateOf({ kind: 'token', expiresAt: NOW + 60 * DAY, changedAt: null }, SETTINGS, NOW)).toMatchObject({ state: 'ok', severity: 'OK' });
    expect(stateOf({ kind: 'user-credential', expiresAt: null, changedAt: NOW }, SETTINGS, NOW)).toMatchObject({ state: 'personal', severity: 'WARN' });
    expect(stateOf({ kind: 'sa-key', expiresAt: null, changedAt: NOW - 100 * DAY }, SETTINGS, NOW)).toMatchObject({ state: 'rotation', ageDays: 100, limitDays: 90 });
    expect(stateOf({ kind: 'secret-age', expiresAt: null, changedAt: NOW - 100 * DAY }, SETTINGS, NOW)).toMatchObject({ state: 'ok', limitDays: 180 });
    expect(stateOf({ kind: 'sa-key', expiresAt: null, changedAt: NOW, disabled: true }, SETTINGS, NOW)).toMatchObject({ state: 'expired', severity: 'CRIT' });
    expect(stateOf({ kind: 'open-port', expiresAt: null, changedAt: null, risk: 'high' }, SETTINGS, NOW)).toMatchObject({ state: 'exposed', severity: 'WARN' });
    expect(stateOf({ kind: 'open-port', expiresAt: null, changedAt: null, risk: 'critical' }, SETTINGS, NOW)).toMatchObject({ severity: 'CRIT' });
  });

  it('turns open items into findings and skips accepted ones until the acceptance lapses', () => {
    const base = { name: 'nats-1', account: 'acme', changedAt: null, acceptedAt: null, acceptedUntil: null };
    const items = [
      { ...base, key: 'p', kind: 'open-port' as const, expiresAt: null, detail: { rule: 'allow-all', risk: 'critical', ports: [{ from: 22, to: 22 }, { from: 8222, to: 8222 }] } },
      { ...base, key: 'c', kind: 'client-cert' as const, expiresAt: NOW + 2 * DAY, detail: {} },
      { ...base, key: 'k', kind: 'sa-key' as const, expiresAt: null, changedAt: NOW - 400 * DAY, detail: {} },
      { ...base, key: 'u', kind: 'user-credential' as const, expiresAt: null, detail: {} },
      { ...base, key: 'ok', kind: 'token' as const, expiresAt: NOW + 300 * DAY, detail: {} },
      { ...base, key: 'a', kind: 'client-cert' as const, expiresAt: NOW - DAY, detail: {}, acceptedAt: NOW - DAY, acceptedUntil: NOW + DAY },
    ];
    const hits = securityHits(items, SETTINGS, NOW);
    expect(hits.map((hit) => [hit.subject, hit.ruleKey, hit.severity])).toEqual([
      ['p', 'security.exposure', 'CRIT'],
      ['c', 'security.expiry', 'CRIT'],
      ['k', 'security.rotation', 'WARN'],
      ['u', 'security.personalCredential', 'WARN'],
    ]);
    expect(hits[0].params).toMatchObject({ ports: '22, 8222', rule: 'allow-all', count: 2 });
    expect(hits[1].params).toMatchObject({ days: 2, date: '2026-12-15' });
    expect(isAccepted({ acceptedAt: NOW - DAY, acceptedUntil: NOW - 1 }, NOW)).toBe(false);
    expect(isAccepted({ acceptedAt: NOW - DAY, acceptedUntil: null }, NOW)).toBe(true);
  });

  it('reads JWT expiry, NATS creds and masks key ids', () => {
    const payload = Buffer.from(JSON.stringify({ exp: 1_800_000_000, sub: 'svc', name: 'ğüşİ' })).toString('base64url');
    const token = `eyJhbGciOiJub25lIn0.${payload}.sig`;
    expect(jwtClaims(token)).toMatchObject({ exp: 1_800_000_000, sub: 'svc', name: 'ğüşİ' });
    expect(jwtClaims('not-a-jwt')).toBeNull();
    expect(credsJwt(`-----BEGIN NATS USER JWT-----\n${token}\n------END NATS USER JWT------\n`)).toBe(token);
    expect(bearerOf('Bearer abc')).toBe('abc');
    expect(maskKeyId('0123456789abcdef')).toBe('01234567…');
  });

  it('validates the settings and keeps the last scan when other fields are broken', () => {
    expect(SETTINGS).toMatchObject({ keyRotationDays: 90, secretRotationDays: 180, warnDays: 21, critDays: 7, exposureScan: true, lastScan: null });
    expect(securitySettingsInputSchema.safeParse({ keyRotationDays: '90', secretRotationDays: 180, warnDays: 7, critDays: 7, exposureScan: true }).error?.issues[0].message).toBe('security.settings.error.days');
    expect(securitySettingsInputSchema.safeParse({ keyRotationDays: 3, secretRotationDays: 180, warnDays: 21, critDays: 7, exposureScan: true }).error?.issues[0].message).toBe('security.settings.error.keyDays');
    const scan = { at: NOW, found: 3, accounts: 1, errors: [] };
    expect(readSecuritySettings({ warnDays: 1, critDays: 9, lastScan: scan })).toMatchObject({ warnDays: 21, critDays: 7, lastScan: scan });
  });
});

describe('project roles', () => {
  it('combines the console role, the project role and the restricted flag', () => {
    expect(effectiveRole('OWNER', 'NONE', true, true)).toBe('OWNER');
    expect(effectiveRole('ADMIN', 'NONE', false, true)).toBeNull();
    expect(effectiveRole('VIEWER', 'DEVELOPER', false, true)).toBe('DEVELOPER');
    expect(effectiveRole('ADMIN', 'VIEWER', false, true)).toBe('VIEWER');
    expect(effectiveRole('DEVELOPER', null, false, true)).toBe('DEVELOPER');
    expect(effectiveRole('DEVELOPER', null, true, true)).toBeNull();
  });

  it('lets admins grant roles below their own and never touch owners, admins or themselves', () => {
    expect(canGrant('OWNER', 'ADMIN')).toBe(true);
    expect(canGrant('ADMIN', 'ADMIN')).toBe(false);
    expect(canGrant('ADMIN', 'DEVELOPER')).toBe(true);
    expect(canChangeMember('OWNER', 'me', { userId: 'a', globalRole: 'ADMIN', effective: 'ADMIN' })).toBe(true);
    expect(canChangeMember('ADMIN', 'me', { userId: 'a', globalRole: 'ADMIN', effective: 'VIEWER' })).toBe(false);
    expect(canChangeMember('ADMIN', 'me', { userId: 'd', globalRole: 'DEVELOPER', effective: 'ADMIN' })).toBe(false);
    expect(canGrant('DEVELOPER', 'VIEWER')).toBe(false);
    expect(canGrant('ADMIN', 'NONE')).toBe(true);
    expect(canChangeMember('ADMIN', 'me', { userId: 'me', globalRole: 'ADMIN', effective: 'ADMIN' })).toBe(false);
    expect(canChangeMember('ADMIN', 'me', { userId: 'o', globalRole: 'OWNER', effective: 'OWNER' })).toBe(false);
    expect(canChangeMember('ADMIN', 'me', { userId: 'v', globalRole: 'VIEWER', effective: 'VIEWER' })).toBe(true);
    expect(canChangeMember('DEVELOPER', 'me', { userId: 'v', globalRole: 'VIEWER', effective: 'VIEWER' })).toBe(false);
  });
});

describe('single sign-on rules', () => {
  const settings = { issuer: 'https://idp.example.com', clientId: 'wizmoni', nonce: 'n-1', now: NOW };
  const good: IdClaims = { iss: 'https://idp.example.com', aud: 'wizmoni', sub: 'u-1', exp: NOW / 1000 + 300, iat: NOW / 1000, nonce: 'n-1', email: 'Wizard@Example.com', email_verified: true };

  it('parses domains and role maps', () => {
    expect(parseDomains('Example.com, @ops.example.com.tr;example.com')).toEqual(['example.com', 'ops.example.com.tr']);
    expect(parseDomains('not a domain!')).toBeNull();
    expect(parseRoleMap('ops-admins=admin\n\nops = DEVELOPER')).toEqual([
      { value: 'ops-admins', role: 'ADMIN' },
      { value: 'ops', role: 'DEVELOPER' },
    ]);
    expect(parseRoleMap('owners=OWNER')).toBeNull();
    expect(roleMapText([{ value: 'a', role: 'VIEWER' }])).toBe('a=VIEWER');
  });

  it('checks issuer, audience, expiry and nonce', () => {
    expect(claimsProblem(good, settings)).toBeNull();
    expect(claimsProblem({ ...good, iss: 'https://evil.example.com' }, settings)).toBe('sso.error.issuer');
    expect(claimsProblem({ ...good, aud: 'other' }, settings)).toBe('sso.error.audience');
    expect(claimsProblem({ ...good, aud: ['wizmoni', 'other'] }, settings)).toBe('sso.error.audience');
    expect(claimsProblem({ ...good, aud: ['wizmoni', 'other'], azp: 'wizmoni' }, settings)).toBeNull();
    expect(claimsProblem({ ...good, exp: NOW / 1000 - 600 }, settings)).toBe('sso.error.expired');
    expect(claimsProblem({ ...good, nonce: 'other' }, settings)).toBe('sso.error.nonce');
    expect(claimsProblem({ ...good, iss: 'accounts.google.com' }, { ...settings, issuer: 'https://accounts.google.com' })).toBeNull();
  });

  it('accepts only verified emails of the allowed domains, and Workspace accounts for Google', () => {
    expect(identityProblem(good, { provider: 'oidc', domains: [] })).toBeNull();
    expect(identityProblem({ ...good, email_verified: false }, { provider: 'oidc', domains: [] })).toBe('sso.error.unverified');
    expect(identityProblem(good, { provider: 'oidc', domains: ['acme.com'] })).toBe('sso.error.domain');
    expect(identityProblem(good, { provider: 'oidc', domains: ['example.com'] })).toBeNull();
    expect(identityProblem(good, { provider: 'google', domains: ['example.com'] })).toBe('sso.error.domain');
    expect(identityProblem({ ...good, hd: 'example.com' }, { provider: 'google', domains: ['example.com'] })).toBeNull();
    expect(identityProblem({ ...good, email: undefined }, { provider: 'oidc', domains: [] })).toBe('sso.error.email');
  });

  it('maps groups to the highest role and never touches owners', () => {
    const mapping = { roleClaim: 'realm_access.roles', roleMap: [{ value: 'ops', role: 'DEVELOPER' as const }, { value: 'admins', role: 'ADMIN' as const }], defaultRole: 'VIEWER' as const, syncRoles: true };
    const claims = { ...good, realm_access: { roles: ['ops', 'admins'] } };
    expect(roleFromClaims(claims, mapping)).toBe('ADMIN');
    expect(signInRole(good, mapping)).toBe('VIEWER');
    expect(syncedRole('DEVELOPER', claims, mapping)).toBe('ADMIN');
    expect(syncedRole('OWNER', good, mapping)).toBe('OWNER');
    expect(syncedRole('ADMIN', good, { ...mapping, syncRoles: false })).toBe('ADMIN');
    expect(passwordAllowed({ enabled: true, passwordLogin: 'owner' }, 'ADMIN')).toBe(false);
    expect(passwordAllowed({ enabled: true, passwordLogin: 'owner' }, 'OWNER')).toBe(true);
    expect(passwordAllowed({ enabled: false, passwordLogin: 'owner' }, 'VIEWER')).toBe(true);
  });

  it('rejects bad settings with translatable messages', () => {
    const base = { enabled: true, provider: 'oidc', issuer: 'https://idp.example.com', clientId: 'x', clientSecret: '', domains: '', autoCreate: false, defaultRole: 'VIEWER', roleClaim: '', roleMap: '', syncRoles: false, passwordLogin: 'all', label: '' } as const;
    expect(ssoInputSchema.safeParse(base).success).toBe(true);
    expect(ssoInputSchema.safeParse({ ...base, issuer: 'http://idp' }).error?.issues[0].message).toBe('sso.error.issuer');
    expect(ssoInputSchema.safeParse({ ...base, autoCreate: true }).error?.issues[0].message).toBe('sso.error.autoCreateDomains');
    expect(ssoInputSchema.safeParse({ ...base, roleMap: 'x=GOD' }).error?.issues[0].message).toBe('sso.error.roleMap');
  });
});

describe('ID token signatures', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function token(header: object, claims: object, key: Parameters<typeof sign>[2], alg: 'RS256' | 'ES256'): string {
    const head = Buffer.from(JSON.stringify(header)).toString('base64url');
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const data = Buffer.from(`${head}.${body}`);
    const signature = alg === 'RS256' ? sign('RSA-SHA256', data, key) : sign('sha256', data, { key: key as never, dsaEncoding: 'ieee-p1363' });
    return `${head}.${body}.${signature.toString('base64url')}`;
  }

  it('verifies RS256 and ES256 tokens against the published keys and refetches on rotation', async () => {
    const { verifyIdToken, forgetSsoCache } = await import('@/services/auth/sso');
    forgetSsoCache();
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const published = [
      { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'r1', use: 'sig' }] },
      { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'r1', use: 'sig' }, { ...ec.publicKey.export({ format: 'jwk' }), kid: 'e1', use: 'sig' }] },
    ];
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(published[Math.min(calls++, 1)]), { status: 200 })));
    const claims = { iss: 'https://idp.example.com', aud: 'wizmoni', sub: 'u-1', exp: NOW / 1000 + 300, nonce: 'n-1', email: 'wizard@example.com', email_verified: true };
    const settings = { issuer: 'https://idp.example.com', clientId: 'wizmoni' };
    await expect(verifyIdToken(token({ alg: 'RS256', kid: 'r1' }, claims, rsa.privateKey, 'RS256'), settings, 'n-1', 'https://idp.example.com/jwks', NOW)).resolves.toMatchObject({ sub: 'u-1' });
    await expect(verifyIdToken(token({ alg: 'ES256', kid: 'e1' }, claims, ec.privateKey, 'ES256'), settings, 'n-1', 'https://idp.example.com/jwks', NOW)).resolves.toMatchObject({ email: 'wizard@example.com' });
    expect(calls).toBe(2);
    const forged = token({ alg: 'RS256', kid: 'r1' }, { ...claims, sub: 'admin' }, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, 'RS256');
    await expect(verifyIdToken(forged, settings, 'n-1', 'https://idp.example.com/jwks', NOW)).rejects.toMatchObject({ key: 'sso.error.signature' });
    const none = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`;
    await expect(verifyIdToken(none, settings, 'n-1', 'https://idp.example.com/jwks', NOW)).rejects.toMatchObject({ key: 'sso.error.algorithm' });
    await expect(verifyIdToken(token({ alg: 'RS256', kid: 'r1' }, claims, rsa.privateKey, 'RS256'), settings, 'other', 'https://idp.example.com/jwks', NOW)).rejects.toMatchObject({ key: 'sso.error.nonce' });
    await expect(verifyIdToken(token({ alg: 'RS256', kid: 'r1' }, { ...claims, aud: 'other' }, rsa.privateKey, 'RS256'), settings, 'n-1', 'https://idp.example.com/jwks', NOW)).rejects.toMatchObject({ key: 'sso.error.audience' });
  });
});

describe('audit export formats', () => {
  const event = { id: 'ckaaa1', at: new Date('2026-12-13T10:20:30.456Z'), kind: 'security.accept', projectId: 'p1', userId: 'u1', detail: { name: 'nats-1', note: 'ş' } };
  const record = toRecord(event, new Map([['p1', 'shop']]), new Map([['u1', 'wizard@example.com']]));

  it('normalises events and writes NDJSON, JSON arrays, Splunk and BigQuery rows', () => {
    expect(record).toEqual({ id: 'ckaaa1', at: '2026-12-13T10:20:30.456Z', kind: 'security.accept', projectId: 'p1', project: 'shop', userId: 'u1', user: 'wizard@example.com', detail: { name: 'nats-1', note: 'ş' } });
    expect(toRecord({ ...event, detail: 'raw', projectId: null, userId: null }, new Map(), new Map())).toMatchObject({ project: null, user: null, detail: { value: 'raw' } });
    expect(ndjson([record, record]).split('\n')).toHaveLength(3);
    expect(JSON.parse(jsonArray([record]))).toEqual([record]);
    expect(webhookPayload([record], 'ndjson').contentType).toBe('application/x-ndjson');
    const splunk = JSON.parse(splunkBody([record], { index: 'security', sourcetype: 'wizmoni:audit', source: 'wizmoni' }, 'mon.example.com'));
    expect(splunk).toMatchObject({ time: Date.parse('2026-12-13T10:20:30.456Z') / 1000, host: 'mon.example.com', index: 'security', event: { id: 'ckaaa1' } });
    expect(bigQueryRows([record])[0]).toEqual({ insertId: 'ckaaa1', json: { id: 'ckaaa1', at: record.at, kind: 'security.accept', project_id: 'p1', project: 'shop', user_id: 'u1', user: 'wizard@example.com', detail: '{"name":"nats-1","note":"ş"}' } });
    expect(objectName('wizmoni/audit', [record])).toBe('wizmoni/audit/2026/12/13/102030-ckaaa1.ndjson');
  });

  it('frames RFC 5424 syslog messages with octet counting', () => {
    const message = syslogMessage(record, { facility: 'audit', appName: 'wizmoni' }, 'mon.example.com', '42');
    expect(message.startsWith('<109>1 2026-12-13T10:20:30.456Z mon.example.com wizmoni 42 security.accept - {')).toBe(true);
    expect(syslogMessage({ ...record, kind: 'auth.sso_failed' }, { facility: 'local0', appName: 'wiz moni' }, 'h', '1').startsWith('<132>1 ')).toBe(true);
    const frame = octetFrame(message);
    expect(Number(frame.split(' ')[0])).toBe(Buffer.byteLength(message));
  });

  it('validates destinations and describes them without secrets', () => {
    expect(auditExportConfigSchema.safeParse({ kind: 'gcs', bucket: 'Bad_Bucket' }).success).toBe(false);
    expect(destinationOf(auditExportConfigSchema.parse({ kind: 'gcs', bucket: 'acme-audit', prefix: '/audit/' }))).toBe('gs://acme-audit/audit/');
    expect(destinationOf(auditExportConfigSchema.parse({ kind: 'bigquery', project: 'acme-sec', dataset: 'audit' }))).toBe('acme-sec.audit.wizmoni_audit');
    expect(destinationOf(auditExportConfigSchema.parse({ kind: 's3', bucket: 'acme-audit', prefix: '' }))).toBe('s3://acme-audit/');
    expect(auditExportConfigSchema.safeParse({ kind: 's3', bucket: 'acme_audit' }).error?.issues[0].message).toBe('auditExport.error.bucket');
    expect(destinationOf(auditExportConfigSchema.parse({ kind: 'azblob', account: 'acmeaudit', container: 'logs' }))).toBe('acmeaudit/logs/wizmoni/audit/');
    expect(auditExportConfigSchema.safeParse({ kind: 'azblob', account: 'acmeaudit.blob.core.windows.net', container: 'logs' }).error?.issues[0].message).toBe('auditExport.error.account');
    expect(auditExportConfigSchema.safeParse({ kind: 'azblob', account: 'acmeaudit', container: 'audit--logs' }).error?.issues[0].message).toBe('auditExport.error.container');
    expect(destinationOf(auditExportConfigSchema.parse({ kind: 'webhook', url: 'https://siem.example.com/in?token=abc' }))).toBe('https://siem.example.com/in');
    expect(auditExportConfigSchema.safeParse({ kind: 'webhook', url: 'http://siem.example.com' }).success).toBe(false);
    expect(auditExportConfigSchema.safeParse({ kind: 'webhook', url: 'http://localhost:9000/in' }).success).toBe(true);
    expect(auditExportConfigSchema.safeParse({ kind: 'webhook', url: 'https://x.example.com', headers: [{ name: 'Authorization', value: 'x' }] }).error?.issues[0].message).toBe('auditExport.error.headerReserved');
    expect(auditExportConfigSchema.parse({ kind: 'webhook', url: 'https://x.example.com', authHeader: 'DD-API-KEY' })).toMatchObject({ authHeader: 'DD-API-KEY', format: 'ndjson' });
    expect(destinationOf(auditExportConfigSchema.parse({ kind: 'syslog', host: 'log.example.com', port: '6514' }))).toBe('tls://log.example.com:6514');
    expect(auditExportInputSchema.safeParse({ name: 'x', config: { kind: 'syslog', host: 'h', port: 601, ca: 'not a cert' } }).error?.issues[0].message).toBe('auditExport.error.ca');
  });

  it('keeps, replaces or clears stored secrets', () => {
    const previous = { token: 'old-sign', auth: 'Bearer old' };
    expect(mergeSecrets('webhook', previous, true, { secret: '', authValue: '', clearSecrets: false })).toEqual(previous);
    expect(mergeSecrets('webhook', previous, true, { secret: 'new', authValue: '', clearSecrets: false })).toEqual({ token: 'new', auth: 'Bearer old' });
    expect(mergeSecrets('webhook', previous, true, { secret: '', authValue: '', clearSecrets: true })).toEqual({});
    expect(mergeSecrets('splunk', previous, false, { secret: '', authValue: 'x', clearSecrets: false })).toEqual({});
    expect(mergeSecrets('gcs', previous, true, { secret: 'x', authValue: 'y', clearSecrets: false })).toEqual({});
  });

  it('backs off failing destinations up to an hour', () => {
    expect([0, 1, 2, 3, 7, 20].map(backoffMs)).toEqual([0, 60_000, 120_000, 240_000, 3_600_000, 3_600_000]);
    expect(isDue({ enabled: true, failures: 0, lastRunAt: new Date(NOW) }, NOW)).toBe(true);
    expect(isDue({ enabled: true, failures: 3, lastRunAt: new Date(NOW - 200_000) }, NOW)).toBe(false);
    expect(isDue({ enabled: true, failures: 3, lastRunAt: new Date(NOW - 240_000) }, NOW)).toBe(true);
    expect(isDue({ enabled: false, failures: 0, lastRunAt: null }, NOW)).toBe(false);
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return files(path);
    return /(?:actions\.ts|route\.ts)$/.test(entry) ? [path] : [];
  });
}

describe('access checks', () => {
  const CONSOLE_WIDE = new Set([
    'src/app/api/claude/choice/route.ts:GET',
    'src/app/api/oncall/route.ts:GET',
    'src/app/api/search/route.ts:GET',
    'src/features/agents/actions.ts:openPairingAction',
    'src/features/agents/actions.ts:cancelPairingAction',
    'src/features/agents/actions.ts:revokeAgentAction',
    'src/features/agents/actions.ts:renameAgentAction',
    'src/features/backups/actions.ts:scanHostKeysAction',
    'src/features/projects/actions.ts:createProjectAction',
    'src/features/settings/actions.ts:saveAssistantAction',
    'src/features/settings/claude-analyses-actions.ts:loadClaudeAnalysesAction',
    'src/features/settings/claude-analyses-actions.ts:saveClaudeAnalysesAction',
    'src/features/settings/actions.ts:setApiKeyAction',
    'src/features/settings/actions.ts:testApiKeyAction',
    'src/features/settings/actions.ts:saveRetentionAction',
    'src/features/settings/actions.ts:saveConsoleAction',
    'src/features/settings/actions.ts:addUserAction',
    'src/features/settings/actions.ts:setUserDisabledAction',
    'src/features/settings/actions.ts:resetPasswordAction',
    'src/features/settings/actions.ts:changePasswordAction',
    'src/features/settings/actions.ts:createInvitationAction',
    'src/features/settings/actions.ts:revokeInvitationAction',
    'src/features/settings/actions.ts:saveBrandingAction',
    'src/features/settings/mail-actions.ts:saveMailAction',
    'src/features/settings/mail-actions.ts:testMailAction',
    'src/features/bots/actions.ts:saveBotAction',
    'src/features/bots/actions.ts:setBotEnabledAction',
    'src/features/bots/actions.ts:duplicateBotAction',
    'src/features/bots/actions.ts:deleteBotAction',
    'src/features/bots/actions.ts:saveGrantsAction',
    'src/features/bots/actions.ts:saveKnowledgeAction',
    'src/features/bots/actions.ts:deleteKnowledgeAction',
    'src/features/bots/actions.ts:moveKnowledgeAction',
    'src/features/bots/actions.ts:saveSlackChannelAction',
    'src/features/bots/actions.ts:testSlackChannelAction',
    'src/features/bots/actions.ts:saveWhatsAppChannelAction',
    'src/features/bots/actions.ts:testWhatsAppChannelAction',
    'src/features/bots/actions.ts:replyConversationAction',
    'src/features/bots/actions.ts:saveMeetChannelAction',
    'src/features/bots/actions.ts:testMeetChannelAction',
    'src/features/bots/meeting-actions.ts:sendToMeetingAction',
    'src/features/bots/meeting-actions.ts:leaveMeetingAction',
    'src/features/bots/meeting-actions.ts:refreshMeetingAction',
    'src/features/bots/meeting-actions.ts:reportMeetingAction',
    'src/features/bots/meeting-actions.ts:setActionItemAction',
    'src/features/bots/meeting-actions.ts:deleteMeetingAction',
    'src/features/bots/actions.ts:setChannelEnabledAction',
    'src/features/bots/actions.ts:deleteChannelAction',
    'src/features/bots/actions.ts:setConversationStatusAction',
    'src/features/bots/actions.ts:deleteConversationAction',
    'src/features/bots/actions.ts:listConversationsAction',
    'src/features/bots/actions.ts:tryBotAction',
    'src/features/bots/actions.ts:designBotAction',
    'src/features/bots/actions.ts:draftBotAction',
    'src/features/bots/actions.ts:applyBotDesignAction',
    'src/features/settings/security-actions.ts:saveSsoAction',
    'src/features/settings/security-actions.ts:testSsoAction',
    'src/features/settings/security-actions.ts:saveAuditExportAction',
    'src/features/settings/security-actions.ts:deleteAuditExportAction',
    'src/features/settings/security-actions.ts:toggleAuditExportAction',
    'src/features/settings/security-actions.ts:runAuditExportAction',
    'src/features/settings/security-actions.ts:testAuditExportAction',
    'src/features/settings/role-actions.ts:saveRoleTemplateAction',
    'src/features/settings/role-actions.ts:resetRoleTemplateAction',
    'src/features/settings/role-actions.ts:saveUserAccessAction',
    'src/features/settings/role-actions.ts:personHistoryAction',
    'src/features/settings/role-actions.ts:adviseAccessAction',
    'src/features/settings/role-actions.ts:saveAssistantTemplateAction',
    'src/features/settings/role-actions.ts:resetAssistantTemplateAction',
    'src/features/settings/search-actions.ts:saveSearchAction',
    'src/features/settings/search-actions.ts:searchViewAction',
    'src/features/settings/search-actions.ts:downloadModelAction',
    'src/features/settings/search-actions.ts:removeModelAction',
    'src/features/settings/search-actions.ts:reindexAction',
    'src/features/settings/search-actions.ts:testSearchAction',
    'src/app/api/claude/files/[id]/route.ts:DELETE',
  ]);

  it('check the project role everywhere except console-wide actions', () => {
    const found: string[] = [];
    for (const file of [...files('src/features'), ...files('src/app/api')]) {
      let current = '';
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        const fn = /export async function (\w+)\s*\(/.exec(line);
        if (fn) current = fn[1];
        if (/\b(?:requirePermission|apiUser)\(\s*(?:'[a-z]+')?\s*\)/.test(line)) found.push(`${file}:${current}`);
      }
    }
    expect(found.length).toBeGreaterThan(20);
    expect(found.filter((entry) => !CONSOLE_WIDE.has(entry))).toEqual([]);
  });

  it('name a project for every permission check except console-wide areas', () => {
    const loose: string[] = [];
    let checked = 0;
    const isConsoleWide = (area: string) => (CONSOLE_AREAS as readonly string[]).includes(area);
    for (const file of [...files('src/features'), ...files('src/app/api')]) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/\b(?:requireAccess|apiAccess)\(\s*'(\w+)',\s*'[a-z]+'\s*(\))?/g)) {
        checked += 1;
        if (match[2] && !isConsoleWide(match[1])) loose.push(`${file}: ${match[0]}`);
      }
      for (const match of text.matchAll(/\b(?:requireFeature|requireAnyFeature|apiFeature)\(\s*(\[[^\]]*\]|'[\w.]+')\s*(\))?/g)) {
        checked += 1;
        const areas = [...match[1].matchAll(/'(\w+)\./g)].map((item) => item[1]);
        if (match[2] && !areas.every(isConsoleWide)) loose.push(`${file}: ${match[0]}`);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(loose).toEqual([]);
  });
});
