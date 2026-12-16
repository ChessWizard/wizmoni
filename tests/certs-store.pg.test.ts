import type { AddressInfo, Server } from 'node:net';
import { createServer as createNetServer } from 'node:net';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type { ResourceRecord } from '@/services/resources/repo';
import { DAY, makeCa, makeCert } from './fixtures/x509';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'certs-test-secret-long-enough-for-wizmoni';
const TLS = { ca: '', cert: '', serverName: '', insecure: false };
const fast = { retryDelayMs: 20, natsInfoWaitMs: 300, timeoutMs: 3_000, closeWaitMs: 500, force: true };

describe.skipIf(!url)('certificates on PostgreSQL', () => {
  let prisma: typeof Client;
  let server: Server;
  let port = 0;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;
  const ca = makeCa('Store Root');
  const leaf = makeCert({ cn: 'nats-1', ips: ['127.0.0.1'], issuer: ca });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    ({ prisma } = await import('@/services/db/client'));
    server = createNetServer((socket) => {
      socket.on('error', () => undefined);
      socket.write('INFO {"server_id":"S","tls_required":true}\r\n');
      const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext({ key: leaf.keyPem, cert: leaf.pem }) });
      secure.on('error', () => undefined);
      secure.on('data', () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    process.env.AUTH_SECRET = originalSecret;
    await new Promise((resolve) => server?.close(() => resolve(null)));
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  async function setup(name: string): Promise<{ projectId: string; resource: ResourceRecord }> {
    const project = await prisma.project.create({ data: { slug: `certs-${name}-${suffix}`, name: `certs ${name}` } });
    projects.push(project.id);
    const config = { serverUrl: `tls://127.0.0.1:${port}`, monitorUrl: 'http://127.0.0.1:1', clientTls: TLS, monitorTls: TLS };
    const row = await prisma.resource.create({ data: { projectId: project.id, kind: 'nats', name: `nats-${name}`, config } });
    return { projectId: project.id, resource: { id: row.id, projectId: project.id, kind: 'nats', name: row.name, config, clusterId: null } as unknown as ResourceRecord };
  }

  it('clears an untrusted reading once an uploaded CA is assigned to the resource', async () => {
    const { checkResourceCertificates } = await import('@/services/certs/check');
    const { listCertificates, saveUpload } = await import('@/services/certs/store');
    const { projectId, resource } = await setup('trust');
    const [before] = await checkResourceCertificates(resource, fast);
    expect(before.problems.map((problem) => problem.code)).toEqual(['untrusted']);
    expect(before.confirmed).toBe(true);
    const saved = await saveUpload(projectId, { name: 'Store Root', kind: 'ca', pem: ca.pem }, [resource.id], 'tester', null);
    expect('id' in saved).toBe(true);
    const [after] = await checkResourceCertificates(resource, fast);
    expect(after.status).toBe('valid');
    expect(after.trust).toBe('configured');
    const rows = await listCertificates(projectId);
    const discovered = rows.find((row) => row.source === 'discovered');
    const uploaded = rows.find((row) => row.source === 'uploaded');
    expect(discovered?.lastCheck?.status).toBe('valid');
    expect(discovered?.leaf?.ipAddresses).toEqual(['127.0.0.1']);
    expect(uploaded?.usage.map((item) => item.id)).toEqual([resource.id]);
    expect(uploaded?.notAfter).toBe(Date.parse(ca.x509.validTo));
  });

  it('keeps a per-certificate alert across checks and serves only public parts', async () => {
    const { checkResourceCertificates } = await import('@/services/certs/check');
    const { listCertificates, publicPem, saveUpload, setAlert, removeUpload } = await import('@/services/certs/store');
    const { projectId, resource } = await setup('alert');
    await checkResourceCertificates(resource, fast);
    const [discovered] = await listCertificates(projectId);
    await setAlert(projectId, discovered.id, { mode: 'off' });
    const [check] = await checkResourceCertificates(resource, fast);
    expect(check.alert).toEqual({ mode: 'off' });
    const client = makeCert({ cn: 'client', dns: ['client'], issuer: ca });
    const saved = await saveUpload(projectId, { name: 'client', kind: 'client', pem: client.pem, key: client.keyPem }, [], 'tester', null);
    if (!('id' in saved)) throw new Error(saved.error);
    const pem = await publicPem(projectId, saved.id);
    expect(pem?.pem).toContain('BEGIN CERTIFICATE');
    expect(pem?.pem).not.toContain('PRIVATE KEY');
    const stored = await prisma.certificate.findUnique({ where: { id: saved.id } });
    expect(stored?.material).not.toContain('PRIVATE KEY');
    expect(stored?.hasKey).toBe(true);
    expect(await publicPem('another-project', saved.id)).toBeNull();
    expect(await removeUpload(projectId, saved.id)).toMatchObject({ name: 'client' });
  });

  it('raises the expiry rule for an uploaded certificate with the project steps', async () => {
    const { saveUpload, setAlert } = await import('@/services/certs/store');
    const { evaluateSecurity } = await import('@/services/security/scan');
    const { projectId } = await setup('expiry');
    const soon = makeCert({ cn: 'soon', dns: ['soon.test'], issuer: ca, notAfter: new Date(Date.now() + 5 * DAY) });
    const saved = await saveUpload(projectId, { name: 'soon', kind: 'server', pem: soon.pem }, [], 'tester', null);
    if (!('id' in saved)) throw new Error(saved.error);
    await evaluateSecurity(projectId);
    const finding = await prisma.finding.findFirst({ where: { projectId, ruleKey: 'cert.expiry', subject: `certificate:${saved.id}` } });
    expect(finding?.severity).toBe('CRIT');
    await setAlert(projectId, saved.id, { mode: 'off' });
    await evaluateSecurity(projectId);
    const quiet = await prisma.finding.findUnique({ where: { id: finding?.id ?? '' } });
    expect(quiet?.missed).toBeGreaterThanOrEqual(1);
  });
});
