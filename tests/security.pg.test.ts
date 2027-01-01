import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as BigQueryModule from '@/services/gcp/bigquery';
import type * as SessionModule from '@/services/auth/session';
import type * as StorageModule from '@/services/gcp/storage';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'EDITOR' | 'SUPPORT' | 'VIEWER'; locale: string | null; claims?: Record<string, string> | null },
  sessions: [] as string[],
  firewalls: new Map<string, unknown[] | string>(),
  instances: new Map<string, unknown[]>(),
  keys: new Map<string, { validAfterTime?: string; validBeforeTime?: string; disabled?: boolean; keyType?: string }>(),
  uploads: [] as { bucket: string; name: string; text: string }[],
  tables: [] as string[],
  rows: [] as { insertId: string; json: Record<string, unknown> }[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
  createSession: vi.fn(async (userId: string) => {
    fake.sessions.push(userId);
  }),
}));

vi.mock('@/services/gcp/security', () => ({
  listFirewalls: vi.fn(async (_credentialId: string | null, project: string) => {
    const value = fake.firewalls.get(project);
    if (typeof value === 'string') throw new Error(value);
    return value ?? [];
  }),
  listInstances: vi.fn(async (_credentialId: string | null, project: string) => fake.instances.get(project) ?? []),
  serviceAccountKey: vi.fn(async (_credentialId: string, _email: string, keyId: string) => {
    const info = fake.keys.get(keyId);
    if (!info) throw new Error('Permission iam.serviceAccountKeys.get denied');
    return info;
  }),
}));

vi.mock('@/services/gcp/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof StorageModule>()),
  uploadText: vi.fn(async (_credentialId: string | null, bucket: string, name: string, text: string) => {
    fake.uploads.push({ bucket, name, text });
    return { bytes: text.length, existed: false };
  }),
}));

vi.mock('@/services/gcp/bigquery', async (importOriginal) => ({
  ...(await importOriginal<typeof BigQueryModule>()),
  ensureTable: vi.fn(async (_credentialId: string | null, project: string, dataset: string, table: string) => {
    fake.tables.push(`${project}.${dataset}.${table}`);
    return 'created';
  }),
  insertRows: vi.fn(async (_credentialId: string | null, _project: string, _dataset: string, _table: string, rows: { insertId: string; json: Record<string, unknown> }[]) => {
    fake.rows.push(...rows);
  }),
}));

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-13T12:00:00Z');
const SECRET = 'security-test-secret-long-enough-for-wizmoni';

function serviceKey(email: string, keyId: string, project: string): string {
  return JSON.stringify({ type: 'service_account', project_id: project, private_key_id: keyId, private_key: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n', client_email: email, client_id: '1' });
}

describe.skipIf(!url)('security on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;

  async function project(name: string): Promise<{ id: string; slug: string }> {
    const created = await prisma.project.create({ data: { slug: `sec-${name}-${suffix}`, name: `security ${name}` } });
    projects.push(created.id);
    return { id: created.id, slug: created.slug };
  }

  async function user(name: string, role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'EDITOR' | 'SUPPORT' | 'VIEWER') {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    process.env.AUTH_SECRET = originalSecret;
    if (!prisma) return;
    await prisma.auditExport.deleteMany({ where: { name: { endsWith: suffix } } });
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `-${suffix}@example.test` } } });
    await prisma.auditEvent.deleteMany({ where: { kind: { startsWith: `test.${suffix}.` } } });
    await prisma.setting.deleteMany({ where: { key: 'sso' } });
    await prisma.$disconnect();
  });

  it('limits editors and support to their areas, follows role templates and personal exceptions', async () => {
    const { requireAccess } = await import('@/services/auth/guard');
    const { saveRoleTemplate, resetRoleTemplate, saveUserClaims, forgetRoleTemplates } = await import('@/services/auth/claims');
    const { DEFAULT_CLAIMS } = await import('@/core/auth/claims');
    const { setProjectRole } = await import('@/services/auth/access');
    const a = await project('claims');
    const editor = await user('editor', 'EDITOR');
    const support = await user('support', 'SUPPORT');
    try {
      fake.user = editor;
      await expect(requireAccess('help', 'configure', a.id)).resolves.toMatchObject({ role: 'EDITOR' });
      await expect(requireAccess('dashboards', 'configure', a.id)).resolves.toBeTruthy();
      await expect(requireAccess('resources', 'view', a.id)).rejects.toThrow();
      await expect(requireAccess('bots', 'view')).rejects.toThrow();

      fake.user = support;
      await expect(requireAccess('incidents', 'operate', a.id)).resolves.toBeTruthy();
      await expect(requireAccess('help', 'configure', a.id)).rejects.toThrow();
      await expect(requireAccess('bots', 'operate')).resolves.toBeTruthy();
      await expect(requireAccess('bots', 'configure')).rejects.toThrow();

      await saveRoleTemplate('EDITOR', { ...DEFAULT_CLAIMS.EDITOR, resources: 'view' }, null);
      fake.user = editor;
      await expect(requireAccess('resources', 'view', a.id)).resolves.toBeTruthy();
      await expect(requireAccess('resources', 'operate', a.id)).rejects.toThrow();

      const overrides = await saveUserClaims(editor.id, 'EDITOR', { ...DEFAULT_CLAIMS.EDITOR, resources: 'view', help: 'view' });
      expect(overrides).toEqual({ help: 'view' });
      fake.user = { ...editor, claims: overrides };
      await expect(requireAccess('help', 'operate', a.id)).rejects.toThrow();
      await expect(requireAccess('help', 'view', a.id)).resolves.toBeTruthy();

      await setProjectRole(a.id, editor.id, 'DEVELOPER', 'owner');
      await expect(requireAccess('resources', 'operate', a.id)).resolves.toMatchObject({ role: 'DEVELOPER' });
      await setProjectRole(a.id, editor.id, 'NONE', 'owner');
      await expect(requireAccess('help', 'view', a.id)).rejects.toThrow();
    } finally {
      await resetRoleTemplate('EDITOR');
      forgetRoleTemplates();
    }
  });

  it('enforces project roles, restricted projects and cross-project ownership', async () => {
    const { requireAccess } = await import('@/services/auth/guard');
    const { setProjectRole, setProjectRestricted, visibleProjectIds, projectMembers, projectRoleOf } = await import('@/services/auth/access');
    const a = await project('a');
    const b = await project('b');
    const credA = await prisma.credential.create({ data: { projectId: a.id, kind: 'gcp-adc', name: 'a' } });
    const credB = await prisma.credential.create({ data: { projectId: b.id, kind: 'gcp-adc', name: 'b' } });
    const owner = await user('owner', 'OWNER');
    const admin = await user('admin', 'ADMIN');
    const op = await user('op', 'DEVELOPER');
    const viewer = await user('viewer', 'VIEWER');

    fake.user = op;
    await expect(requireAccess('settings', 'configure', a.id)).rejects.toThrow();
    await expect(requireAccess('resources', 'operate', a.id)).resolves.toMatchObject({ id: op.id, role: 'DEVELOPER' });
    await setProjectRole(a.id, op.id, 'ADMIN', 'owner');
    await expect(requireAccess('settings', 'configure', a.id)).resolves.toMatchObject({ role: 'ADMIN' });
    await expect(requireAccess('settings', 'configure', { credential: credA.id })).resolves.toMatchObject({ role: 'ADMIN' });
    await expect(requireAccess('settings', 'configure', b.id)).rejects.toThrow();
    await expect(requireAccess('settings', 'configure', a.id, { credential: credB.id })).rejects.toThrow();
    await expect(requireAccess('settings', 'configure', a.id, { credential: credA.id })).resolves.toBeTruthy();

    fake.user = admin;
    await setProjectRole(a.id, admin.id, 'NONE', 'owner');
    await expect(requireAccess('settings', 'view', a.id)).rejects.toThrow();
    expect(await projectRoleOf(admin, a.id)).toBeNull();
    const adminSees = await visibleProjectIds(admin);
    expect(adminSees).toContain(b.id);
    expect(adminSees).not.toContain(a.id);

    await setProjectRestricted(b.id, true);
    expect(await visibleProjectIds(viewer)).not.toContain(b.id);
    await setProjectRole(b.id, viewer.id, 'VIEWER', 'owner');
    expect(await visibleProjectIds(viewer)).toContain(b.id);
    const ownerSees = await visibleProjectIds(owner);
    expect(ownerSees).toEqual(expect.arrayContaining([a.id, b.id]));
    fake.user = owner;
    await expect(requireAccess('settings', 'configure', b.id)).resolves.toMatchObject({ role: 'OWNER' });

    const members = await projectMembers(a.id);
    const byId = new Map(members.members.map((row) => [row.userId, row]));
    expect(byId.get(op.id)).toMatchObject({ projectRole: 'ADMIN', effective: 'ADMIN' });
    expect(byId.get(admin.id)).toMatchObject({ projectRole: 'NONE', effective: null });
    expect(byId.get(owner.id)).toMatchObject({ effective: 'OWNER' });
    await setProjectRole(a.id, op.id, null, 'owner');
    expect(await projectRoleOf(op, a.id)).toBe('DEVELOPER');
    fake.user = null;
  });

  it('finds open ports and old keys, accepts the risk and keeps rows of projects it could not read', async () => {
    const { scanSecurity, securityRows, acceptSecurityItem, reopenSecurityItem } = await import('@/services/security/scan');
    const { id: projectId } = await project('scan');
    const credential = await prisma.credential.create({
      data: { projectId, kind: 'gcp-service-account', name: 'monitoring', meta: { label: 'mon@acme-prod.iam.gserviceaccount.com', project: 'acme-prod' }, secret: (await import('@/services/auth/crypto')).encryptSecret(serviceKey('mon@acme-prod.iam.gserviceaccount.com', 'key-1111aaaa', 'acme-prod')) },
    });
    const nats = await prisma.resource.create({ data: { projectId, kind: 'nats', name: 'nats-1', credentialId: credential.id, config: { host: 'gce', gce: { project: 'acme-prod', zone: 'europe-west4-a', instance: 'nats-1', disks: [] }, monitorUrl: 'http://10.0.0.5:8222' } } });
    fake.firewalls.set('acme-prod', [
      { name: 'allow-admin', network: 'global/networks/default', direction: 'INGRESS', priority: 1000, sourceRanges: ['0.0.0.0/0'], targetTags: ['nats'], allowed: [{ IPProtocol: 'tcp', ports: ['22', '8222'] }] },
      { name: 'allow-web', network: 'global/networks/default', direction: 'INGRESS', priority: 1000, sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: 'tcp', ports: ['443'] }] },
    ]);
    fake.instances.set('acme-prod', [{ name: 'nats-1', zone: 'zones/europe-west4-a', status: 'RUNNING', tags: { items: ['nats'] }, networkInterfaces: [{ network: 'global/networks/default', accessConfigs: [{ natIP: '34.90.1.2' }] }] }]);
    fake.keys.set('key-1111aaaa', { validAfterTime: new Date(NOW - 120 * DAY).toISOString(), validBeforeTime: '9999-12-31T23:59:59Z', keyType: 'USER_MANAGED' });

    const outcome = await scanSecurity(projectId, NOW);
    expect(outcome).toMatchObject({ accounts: 1, errors: [] });
    const rows = await securityRows(projectId, NOW);
    const port = rows.find((row) => row.kind === 'open-port');
    const key = rows.find((row) => row.kind === 'sa-key');
    expect(port).toMatchObject({ name: 'nats-1', account: 'acme-prod', state: 'exposed', severity: 'CRIT', resourceId: nats.id });
    expect((port?.detail.ports as { from: number; service: string }[]).map((item) => `${item.from}:${item.service}`)).toEqual(expect.arrayContaining(['22:ssh', '8222:natsMonitor']));
    expect(key).toMatchObject({ state: 'rotation', ageDays: 120, limitDays: 90 });
    expect(key?.detail.source).toBe('iam');

    const findings = await prisma.finding.findMany({ where: { projectId, source: 'security', status: 'OPEN' } });
    expect(findings.map((finding) => finding.ruleKey).sort()).toEqual(['security.exposure', 'security.rotation']);

    await acceptSecurityItem(projectId, port!.id, 'wizard', 'Bastion behind IAP', NOW + 30 * DAY, NOW);
    const open = await prisma.finding.findMany({ where: { projectId, source: 'security', status: 'OPEN' } });
    expect(open.map((finding) => finding.ruleKey)).toEqual(['security.rotation']);
    expect((await securityRows(projectId, NOW)).find((row) => row.id === port!.id)).toMatchObject({ accepted: true, acceptedBy: 'wizard' });

    fake.firewalls.set('acme-prod', 'compute.firewalls.list denied');
    const failed = await scanSecurity(projectId, NOW + DAY);
    expect(failed?.errors).toEqual([{ account: 'acme-prod', error: expect.stringContaining('denied') }]);
    expect(await prisma.securityItem.count({ where: { projectId, kind: 'open-port' } })).toBe(1);

    fake.firewalls.set('acme-prod', []);
    await scanSecurity(projectId, NOW + 2 * DAY);
    expect(await prisma.securityItem.count({ where: { projectId, kind: 'open-port' } })).toBe(0);

    await reopenSecurityItem(projectId, key!.id, NOW + 2 * DAY);
    fake.keys.delete('key-1111aaaa');
    await scanSecurity(projectId, NOW + 3 * DAY);
    const stored = (await securityRows(projectId, NOW + 3 * DAY)).find((row) => row.kind === 'sa-key');
    expect(String(stored?.detail.iamError)).toContain('denied');
  });

  it('tracks the expiry of CI/CD provider tokens', async () => {
    const { scanSecurity, securityRows } = await import('@/services/security/scan');
    const { id: projectId } = await project('provider-tokens');
    await prisma.credential.create({ data: { projectId, kind: 'gitlab', name: 'gitlab', meta: { login: 'deploy-bot', expiresAt: new Date(NOW + 5 * DAY).toISOString() } } });
    await prisma.credential.create({ data: { projectId, kind: 'argocd', name: 'argocd', meta: { username: 'ci', expiresAt: new Date(NOW - DAY).toISOString() } } });
    await prisma.credential.create({ data: { projectId, kind: 'github', name: 'github', meta: { login: 'octocat', expiresAt: null } } });
    await prisma.credential.create({ data: { projectId, kind: 'cloudbuild', name: 'cloudbuild', meta: { project: 'acme-prod' } } });

    await scanSecurity(projectId, NOW);
    const rows = (await securityRows(projectId, NOW)).filter((row) => row.kind === 'token');
    expect(rows.map((row) => [row.name, row.account, row.state, row.detail.format, row.detail.provider]).sort()).toEqual([
      ['argocd › token', 'ci', 'expired', 'provider', 'argocd'],
      ['github › token', 'octocat', 'ok', 'provider', 'github'],
      ['gitlab › token', 'deploy-bot', 'expiring', 'provider', 'gitlab'],
    ]);
    const findings = await prisma.finding.findMany({ where: { projectId, source: 'security', status: 'OPEN' }, select: { ruleKey: true } });
    expect(findings.map((finding) => finding.ruleKey)).toEqual(['security.expiry', 'security.expiry']);
  });

  it('rotates ingest tokens with a grace period and replaces service account keys safely', async () => {
    const { rotateIngestToken, replaceServiceAccountKey } = await import('@/services/security/rotate');
    const { createIngestToken } = await import('@/services/ingest/tokens');
    const { encryptSecret } = await import('@/services/auth/crypto');
    const { id: projectId } = await project('rotate');
    const { row } = await createIngestToken(projectId, { name: 'ci', scopes: ['deploys'], expiresInDays: 90 }, null, NOW - 80 * DAY);
    await prisma.ingestToken.update({ where: { id: row.id }, data: { createdAt: new Date(NOW - 80 * DAY) } });
    const rotated = await rotateIngestToken(projectId, row.id, null, NOW);
    expect(rotated?.graceUntil).toBe(NOW + DAY);
    expect(rotated?.row).toMatchObject({ name: 'ci', scopes: ['deploys'] });
    expect(rotated?.row.expiresAt?.getTime()).toBe(NOW + 90 * DAY);
    expect((await prisma.ingestToken.findUnique({ where: { id: row.id } }))?.expiresAt?.getTime()).toBe(NOW + DAY);
    expect(await rotateIngestToken(projectId, 'missing', null, NOW)).toBeNull();

    const email = 'mon@acme-prod.iam.gserviceaccount.com';
    const credential = await prisma.credential.create({ data: { projectId, kind: 'gcp-service-account', name: 'gcp', meta: { label: email, project: 'acme-prod' }, secret: encryptSecret(serviceKey(email, 'old-key', 'acme-prod')) } });
    expect(await replaceServiceAccountKey(projectId, credential.id, 'not json', NOW)).toEqual({ error: 'security.rotate.error.file' });
    expect(await replaceServiceAccountKey(projectId, credential.id, serviceKey('other@acme-prod.iam.gserviceaccount.com', 'x', 'acme-prod'), NOW)).toEqual({ error: 'security.rotate.error.account' });
    expect(await replaceServiceAccountKey(projectId, credential.id, serviceKey(email, 'old-key', 'acme-prod'), NOW)).toEqual({ error: 'security.rotate.error.same' });
    expect(await replaceServiceAccountKey(projectId, credential.id, serviceKey(email, 'new-key', 'acme-prod'), NOW)).toEqual({ ok: true, email });
    const updated = await prisma.credential.findUnique({ where: { id: credential.id } });
    expect(updated?.secretChangedAt?.getTime()).toBe(NOW);
    const other = await project('rotate-other');
    expect(await replaceServiceAccountKey(other.id, credential.id, serviceKey(email, 'newer', 'acme-prod'), NOW)).toEqual({ error: 'security.rotate.error.missing' });
  });

  describe('audit export', () => {
    const base = Date.parse('2099-03-01T00:00:00Z') + Math.floor(Math.random() * 300) * DAY;
    const kind = (name: string) => `test.${suffix}.${name}`;

    async function events(count: number, at: number, name = 'event', projectId: string | null = null, userId: string | null = null) {
      await prisma.auditEvent.createMany({ data: Array.from({ length: count }, (_, index) => ({ kind: kind(name), detail: { index }, at: new Date(at), projectId, userId })) });
    }

    async function startAt(id: string, at: number) {
      await prisma.auditExport.update({ where: { id }, data: { cursorAt: new Date(at), cursorId: null } });
    }

    it('signs webhook batches, keeps its position and backs off when the destination fails', async () => {
      const { saveAuditExport, runAuditExport, testAuditExport, listAuditExports, AuditExportError } = await import('@/services/audit/export');
      const { id: projectId, slug } = await project('export');
      const who = await user('auditor', 'ADMIN');
      const requests: { url: string; headers: Record<string, string>; body: string }[] = [];
      let status = 200;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (target: string, init: RequestInit) => {
          requests.push({ url: String(target), headers: init.headers as Record<string, string>, body: String(init.body) });
          return new Response('ok', { status });
        }),
      );
      const { id } = await saveAuditExport({ name: `hook-${suffix}`, config: { kind: 'webhook', url: 'https://siem.example.com/in', format: 'ndjson', headers: [{ name: 'X-Source', value: 'wizmoni' }], authHeader: 'Authorization' }, secret: 'sign-me', authValue: 'Bearer abc', start: 'now' }, null, base);
      await expect(saveAuditExport({ name: `hook-${suffix}`, config: { kind: 'webhook', url: 'https://siem.example.com/in' } }, null, base)).rejects.toBeInstanceOf(AuditExportError);
      await startAt(id, base);
      await events(3, base + 1000, 'event', projectId, who.id);

      const first = await runAuditExport(id, base + 60_000);
      expect(first).toEqual({ sent: 3, batches: 1 });
      const [request] = requests;
      expect(request.url).toBe('https://siem.example.com/in');
      expect(request.headers).toMatchObject({ 'content-type': 'application/x-ndjson', 'x-wizmoni-event': 'audit', authorization: 'Bearer abc', 'x-source': 'wizmoni' });
      expect(request.headers['x-wizmoni-signature']).toBe(`sha256=${createHmac('sha256', 'sign-me').update(`${request.headers['x-wizmoni-timestamp']}.${request.body}`).digest('hex')}`);
      const lines = request.body.trim().split('\n').map((line) => JSON.parse(line) as { kind: string; project: string; user: string });
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatchObject({ kind: kind('event'), project: slug, user: who.email });

      expect(await runAuditExport(id, base + 120_000)).toEqual({ sent: 0, batches: 0 });
      expect(requests).toHaveLength(1);

      await events(2, base + 130_000);
      status = 500;
      const failing = await runAuditExport(id, base + 180_000);
      expect(failing.error).toContain('HTTP 500');
      let row = await prisma.auditExport.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ failures: 1, exported: 3 });
      status = 200;
      expect(await runAuditExport(id, base + 240_000)).toEqual({ sent: 2, batches: 1 });
      row = await prisma.auditExport.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ failures: 0, exported: 5, lastError: null });

      await saveAuditExport({ name: `hook-${suffix}`, config: { kind: 'webhook', url: 'https://siem.example.com/v2', format: 'json', authHeader: 'Authorization' } }, id, base);
      await testAuditExport(id, who.email, base + 300_000);
      const test = requests[requests.length - 1];
      expect(test.url).toBe('https://siem.example.com/v2');
      expect(test.headers).toMatchObject({ 'content-type': 'application/json', authorization: 'Bearer abc' });
      expect(test.headers['x-wizmoni-signature']).toMatch(/^sha256=/);
      expect(JSON.parse(test.body)).toEqual([expect.objectContaining({ kind: 'auditExport.test', user: who.email })]);
      expect((await prisma.auditExport.findUniqueOrThrow({ where: { id } })).exported).toBe(5);

      status = 503;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await events(1, base + 400_000 + attempt * 10_000);
        await runAuditExport(id, base + 500_000 + attempt * 3_600_000);
      }
      expect(await prisma.auditEvent.count({ where: { kind: 'auditExport.failing', detail: { path: ['name'], equals: `hook-${suffix}` } } })).toBe(1);
      const listed = (await listAuditExports(base + 900_000)).find((item) => item.id === id);
      expect(listed).toMatchObject({ failures: 5, secrets: { token: true, auth: true }, destination: 'https://siem.example.com/v2' });
      expect(listed?.pending).toBeGreaterThanOrEqual(5);
      await prisma.auditEvent.deleteMany({ where: { kind: 'auditExport.failing', detail: { path: ['name'], equals: `hook-${suffix}` } } });
    });

    it('walks large batches with equal timestamps into Cloud Storage and BigQuery without gaps', async () => {
      const { saveAuditExport, runAuditExport } = await import('@/services/audit/export');
      const { id: projectId } = await project('bulk');
      const credential = await prisma.credential.create({ data: { projectId, kind: 'gcp-metadata', name: 'vm' } });
      const at = base + 5 * DAY;
      await events(1200, at, 'bulk');
      const gcs = await saveAuditExport({ name: `gcs-${suffix}`, config: { kind: 'gcs', bucket: 'acme-audit', prefix: 'wizmoni/audit' }, credentialId: credential.id, start: 'now' }, null, at);
      const bq = await saveAuditExport({ name: `bq-${suffix}`, config: { kind: 'bigquery', project: 'acme-security', dataset: 'audit', table: 'wizmoni_audit' }, credentialId: credential.id, start: 'now' }, null, at);
      await startAt(gcs.id, at - 1);
      await startAt(bq.id, at - 1);
      fake.uploads.length = 0;
      fake.rows.length = 0;
      fake.tables.length = 0;

      expect(await runAuditExport(gcs.id, at + DAY)).toEqual({ sent: 1200, batches: 3 });
      const ids = fake.uploads.flatMap((upload) => upload.text.trim().split('\n').map((line) => (JSON.parse(line) as { id: string }).id));
      expect(new Set(ids).size).toBe(1200);
      expect(fake.uploads[0]).toMatchObject({ bucket: 'acme-audit', name: expect.stringMatching(/^wizmoni\/audit\/\d{4}\/\d{2}\/\d{2}\/\d{6}-.+\.ndjson$/) });

      expect(await runAuditExport(bq.id, at + DAY)).toEqual({ sent: 1200, batches: 3 });
      await events(5, at + 1000, 'bulk');
      expect(await runAuditExport(bq.id, at + DAY)).toEqual({ sent: 5, batches: 1 });
      expect(fake.tables).toEqual(['acme-security.audit.wizmoni_audit']);
      expect(new Set(fake.rows.map((row) => row.insertId)).size).toBe(1205);
      expect(typeof fake.rows[0].json.detail).toBe('string');
    });

    it('sends to Splunk and to a syslog server with octet-counted frames', async () => {
      const { saveAuditExport, runAuditExport, AuditExportError } = await import('@/services/audit/export');
      const at = base + 10 * DAY;
      await events(2, at, 'siem');
      await expect(saveAuditExport({ name: `splunk-${suffix}`, config: { kind: 'splunk', url: 'https://splunk.example.com:8088' } }, null, at)).rejects.toBeInstanceOf(AuditExportError);
      const splunk = await saveAuditExport({ name: `splunk-${suffix}`, config: { kind: 'splunk', url: 'https://splunk.example.com:8088', index: 'security' }, secret: 'hec-token', start: 'now' }, null, at);
      await startAt(splunk.id, at - 1);
      const requests: { url: string; headers: Record<string, string>; body: string }[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (target: string, init: RequestInit) => {
          requests.push({ url: String(target), headers: init.headers as Record<string, string>, body: String(init.body) });
          return new Response(JSON.stringify({ text: 'Success', code: 0 }), { status: 200 });
        }),
      );
      expect(await runAuditExport(splunk.id, at + DAY)).toEqual({ sent: 2, batches: 1 });
      expect(requests[0].url).toBe('https://splunk.example.com:8088/services/collector/event');
      expect(requests[0].headers.authorization).toBe('Splunk hec-token');
      expect(requests[0].body.split('\n').map((line) => JSON.parse(line) as { index: string; sourcetype: string })[0]).toMatchObject({ index: 'security', sourcetype: 'wizmoni:audit' });

      const received: Buffer[] = [];
      const server = createServer((socket) => socket.on('data', (chunk) => received.push(chunk)));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;
      try {
        const syslog = await saveAuditExport({ name: `syslog-${suffix}`, config: { kind: 'syslog', host: '127.0.0.1', port, tls: false, facility: 'local4', appName: 'wizmoni' }, start: 'now' }, null, at);
        await startAt(syslog.id, at - 1);
        expect(await runAuditExport(syslog.id, at + DAY)).toEqual({ sent: 2, batches: 1 });
        await new Promise((resolve) => setTimeout(resolve, 100));
        let text = Buffer.concat(received).toString('utf8');
        const frames: string[] = [];
        while (text.length) {
          const space = text.indexOf(' ');
          const length = Number(text.slice(0, space));
          const bytes = Buffer.from(text.slice(space + 1), 'utf8');
          frames.push(bytes.subarray(0, length).toString('utf8'));
          text = bytes.subarray(length).toString('utf8');
        }
        expect(frames).toHaveLength(2);
        expect(frames[0]).toMatch(/^<165>1 \d{4}-\d{2}-\d{2}T[\d:.]+Z \S+ wizmoni \d+ test\./);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  it('signs people in with OpenID Connect, PKCE and the allowed domains', async () => {
    const { saveSsoSettings, beginSso, finishSso, ssoLogin, forgetSsoCache, SsoError, returnUrl, homeUrl } = await import('@/services/auth/sso');
    const { ssoInputSchema } = await import('@/core/auth/sso');
    forgetSsoCache();
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const issuer = 'https://idp.example.test';
    let claims: Record<string, unknown> = {};
    const tokenRequests: URLSearchParams[] = [];
    const signed = (payload: Record<string, unknown>) => {
      const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
      const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), rsa.privateKey).toString('base64url')}`;
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init?: RequestInit) => {
        const address = String(target);
        if (address === `${issuer}/.well-known/openid-configuration`) return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` });
        if (address === `${issuer}/jwks`) return Response.json({ keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig' }] });
        if (address === `${issuer}/token`) {
          tokenRequests.push(new URLSearchParams(String(init?.body)));
          return Response.json({ id_token: signed(claims), access_token: 'x' });
        }
        return new Response('not found', { status: 404 });
      }),
    );
    const input = ssoInputSchema.parse({ enabled: true, provider: 'oidc', issuer: `${issuer}/`, clientId: 'wizmoni', clientSecret: 'client-secret', domains: 'example.test', autoCreate: true, defaultRole: 'VIEWER', roleClaim: 'groups', roleMap: 'wiz-admins=ADMIN', syncRoles: false, passwordLogin: 'owner', label: '' });
    const saved = await saveSsoSettings(input);
    expect(saved.issuer).toBe(issuer);
    expect(saved.clientSecret).not.toContain('client-secret');
    expect(await ssoLogin()).toMatchObject({ enabled: true, provider: 'oidc', passwordLogin: 'owner' });

    const signIn = async (extra: Record<string, unknown>, next: string | null = null) => {
      const started = await beginSso('http://localhost:3200', NOW, next);
      const query = new URL(started.url).searchParams;
      expect(started.url.startsWith(`${issuer}/authorize?`)).toBe(true);
      expect(query.get('code_challenge_method')).toBe('S256');
      expect(query.get('redirect_uri')).toMatch(/\/api\/auth\/sso\/callback$/);
      claims = { iss: issuer, aud: 'wizmoni', sub: `sub-${suffix}`, exp: NOW / 1000 + 300, iat: NOW / 1000, nonce: query.get('nonce'), email: `sso-${suffix}@example.test`, email_verified: true, name: 'Wizard', groups: ['wiz-admins'], ...extra };
      const result = await finishSso({ code: 'code-1', state: query.get('state'), error: null, cookie: started.flow, origin: 'http://localhost:3200' }, NOW);
      const request = tokenRequests[tokenRequests.length - 1];
      expect(createHash('sha256').update(request.get('code_verifier') ?? '').digest('base64url')).toBe(query.get('code_challenge'));
      expect(request.get('client_secret')).toBe('client-secret');
      return result;
    };

    expect(await signIn({})).toEqual({ email: `sso-${suffix}@example.test`, created: true, next: null });
    const created = await prisma.user.findUniqueOrThrow({ where: { email: `sso-${suffix}@example.test` } });
    users.push(created.id);
    expect(created).toMatchObject({ role: 'ADMIN', externalId: `${issuer}|sub-${suffix}` });
    expect(created.passwordHash.startsWith('sso$')).toBe(true);
    expect(fake.sessions).toContain(created.id);
    expect(await signIn({ groups: [] })).toEqual({ email: `sso-${suffix}@example.test`, created: false, next: null });
    expect(await signIn({ groups: [] }, '/oncall?tab=mine')).toEqual({ email: `sso-${suffix}@example.test`, created: false, next: '/oncall?tab=mine' });
    expect((await signIn({ groups: [] }, '//evil.example')).next).toBeNull();
    expect((await signIn({ groups: [] }, '/api/oncall')).next).toBeNull();
    expect(returnUrl('http://localhost:3200', '/oncall')).toBe(`http://localhost:3200${process.env.NEXT_PUBLIC_WIZMONI_BASE_PATH ?? ''}/oncall`);
    expect(returnUrl('http://localhost:3200', 'https://evil.example')).toBe(homeUrl('http://localhost:3200'));
    expect(returnUrl('http://localhost:3200', null)).toBe(homeUrl('http://localhost:3200'));
    vi.stubEnv('WIZMONI_URL', 'https://mon.example.test');
    expect(returnUrl('http://localhost:3200', '/p/pay/incidents/12')).toMatch(/^https:\/\/mon\.example\.test(\/[A-Za-z0-9._~-]+)*\/p\/pay\/incidents\/12$/);
    vi.unstubAllEnvs();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: created.id } })).role).toBe('ADMIN');

    await expect(signIn({ email: `x-${suffix}@other.test`, sub: 'other' })).rejects.toMatchObject({ key: 'sso.error.domain' });
    await expect(signIn({ email_verified: false, sub: 'unverified' })).rejects.toMatchObject({ key: 'sso.error.unverified' });
    const started = await beginSso('http://localhost:3200', NOW);
    await expect(finishSso({ code: 'c', state: 'forged', error: null, cookie: started.flow, origin: 'http://localhost:3200' }, NOW)).rejects.toBeInstanceOf(SsoError);
    await expect(finishSso({ code: 'c', state: new URL(started.url).searchParams.get('state'), error: null, cookie: started.flow, origin: 'http://localhost:3200' }, NOW + 11 * 60_000)).rejects.toMatchObject({ key: 'sso.error.state' });
    await expect(finishSso({ code: null, state: null, error: 'access_denied', cookie: undefined, origin: 'http://localhost:3200' }, NOW)).rejects.toMatchObject({ key: 'sso.error.denied' });

    await saveSsoSettings({ ...input, autoCreate: false, clientSecret: '' });
    await expect(signIn({ email: `new-${suffix}@example.test`, sub: 'new' })).rejects.toMatchObject({ key: 'sso.error.notInvited' });
    await prisma.user.update({ where: { id: created.id }, data: { disabled: true } });
    await expect(signIn({})).rejects.toMatchObject({ key: 'sso.error.disabledUser' });
  });
});
