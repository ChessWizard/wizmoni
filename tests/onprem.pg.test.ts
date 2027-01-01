import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import { dayOf } from '@/core/onprem/dates';
import type { ReleaseManifest } from '@/core/onprem/release';
import type * as SessionModule from '@/services/auth/session';
import type * as MailModule from '@/services/mail/settings';
import type * as NotifyModule from '@/services/notifications/notify';
import type * as StoresModule from '@/services/environments/stores';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const session = vi.hoisted(() => ({ user: null as unknown }));
const sent = vi.hoisted(() => ({ notices: [] as { kind: string; severity: string; titleKey: string; params: Record<string, unknown> }[], mails: [] as { to: string[]; subject: string; text: string }[], ready: true, fail: null as string | null }));
const vault = vi.hoisted(() => ({ values: new Map<string, string>() }));
const later = vi.hoisted(() => ({ work: [] as (() => unknown)[] }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<typeof SessionModule>()), currentUser: async () => session.user }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: (work: () => unknown) => void later.work.push(work) }));
vi.mock('@/services/mail/settings', async (original) => ({
  ...(await original<typeof MailModule>()),
  mailConfigured: async () => sent.ready,
  sendConsoleMail: async (message: { to: string[]; subject: string; text: string }) => {
    if (sent.fail) throw new Error(sent.fail);
    sent.mails.push(message);
  },
}));
vi.mock('@/services/notifications/notify', async (original) => ({
  ...(await original<typeof NotifyModule>()),
  notify: async (input: { kind: string; severity: string; titleKey: string; params: Record<string, unknown> }) => void sent.notices.push({ kind: input.kind, severity: input.severity, titleKey: input.titleKey, params: input.params }),
}));
vi.mock('@/services/environments/stores', async (original) => ({
  ...(await original<typeof StoresModule>()),
  storeClient: () => ({
    write: async (folder: string, values: { key: string; value: string }[]) => new Map(values.map(({ key, value }) => [key, (vault.values.set(`${folder}/${key}`, value), `${folder}#1`)])),
    readAt: async (reference: string, key: string) => vault.values.get(`${reference.split('#')[0]}/${key}`) ?? null,
    remove: async (folder: string, keys: string[]) => void keys.forEach((key) => vault.values.delete(`${folder}/${key}`)),
  }),
}));

const DAY = 86_400_000;
const HOUR = 3_600_000;

interface Signer {
  publicKey: string;
  privateKey: string;
}

const signer = (): Signer => generateKeyPairSync('ec', { namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

describe.skipIf(!url)('on-premises installations on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const domain = 'onprem.example.test';
  const PREFIX = 'onprem-test';
  const release = signer();

  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    onprem: await import('@/features/onprem/actions'),
    products: await import('@/features/products/actions'),
    projects: await import('@/features/projects/actions'),
    view: await import('@/services/onprem/view'),
    watch: await import('@/services/onprem/watch'),
    crypto: await import('@/services/onprem/crypto'),
  });

  const clean = async () => {
    const { prisma } = await load();
    await prisma.project.deleteMany({ where: { slug: { startsWith: PREFIX } } });
    await prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: domain } } });
    await prisma.setting.deleteMany({ where: { key: 'onprem' } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ kind: { startsWith: 'onprem.' } }, { kind: { startsWith: 'product.' } }] } });
  };

  beforeEach(async () => {
    Object.assign(sent, { notices: [], mails: [], ready: true, fail: null });
    vault.values.clear();
    later.work.length = 0;
    await clean();
  });

  afterAll(clean);

  const person = async (name: string, role: Role, claims?: Record<string, string>) => {
    const { prisma } = await load();
    return prisma.user.create({ data: { email: `${name}@${domain}`, name, role, passwordHash: 'x', allProjects: true, ...(claims ? { claims } : {}) } });
  };
  const signIn = (user: { id: string; role: string; claims: unknown; name: string }) => {
    session.user = { id: user.id, role: user.role, claims: user.claims ?? {}, name: user.name, email: '' };
  };
  const settle = async () => {
    for (const work of later.work.splice(0)) await work();
  };

  interface Setup {
    environment?: 'CLOUD' | 'ONPREM' | 'HYBRID';
    access?: 'connected' | 'limited' | 'offline';
    mode?: 'customer' | 'managed' | 'bundle';
    channel?: 'stable' | 'pilot';
    autoMail?: boolean;
    version?: string;
    licence?: boolean;
  }

  const installationInput = (productId: string, over: Setup = {}) => ({
    productId,
    customer: 'Acme',
    contacts: [{ name: 'Wizard', email: 'wizard@customer.example' }],
    language: 'en' as const,
    access: over.access ?? ('connected' as const),
    mode: over.mode ?? ('customer' as const),
    channel: over.channel ?? ('stable' as const),
    autoMail: over.autoMail ?? false,
    notes: '',
    version: over.version ?? '',
  });

  const today = () => dayOf(Date.now());
  const inDays = (days: number) => dayOf(Date.now() + days * DAY);
  const licenceInput = (over: Record<string, unknown> = {}) => ({ plan: 'standard', contract: 'C-1', startsOn: today(), expiresOn: inDays(365), updatesOn: inDays(365), servers: null, serverIds: [], limits: [{ key: 'seats', value: 25 }], features: ['sso'], ...over });

  const start = async (over: Setup = {}) => {
    const loaded = await load();
    const { prisma, onprem, products } = loaded;
    const owner = await person('owner', 'OWNER');
    signIn(owner);
    const made = await products.saveProductAction(null, { name: 'Onprem Test Suite', description: '', supportedLines: 2 });
    if (!('id' in made)) throw new Error(JSON.stringify(made));
    const product = made.id;
    expect(await products.createLicenceKeyAction(product, null)).toMatchObject({ ok: 'products.saved.keyActive' });
    expect(await products.addReleaseKeyAction(product, release.publicKey)).toMatchObject({ ok: 'products.saved.releaseKey' });
    expect(await products.savePlansAction(product, [{ key: 'standard', name: 'Standard', months: 12, updatesMonths: 12, servers: null, limits: [{ key: 'seats', value: 25 }], features: ['sso'] }])).toMatchObject({ ok: 'form.saved' });
    expect(await products.saveServerAddressAction('https://updates.example.com')).toMatchObject({ ok: 'form.saved' });
    const project = await prisma.project.create({ data: { slug: `${PREFIX}-${Math.random().toString(36).slice(2, 8)}`, name: 'Acme On-prem', environment: over.environment ?? 'ONPREM' } });
    const setUp = await onprem.setUpInstallationAction(project.id, installationInput(product, over));
    if (over.licence !== false && setUp && 'ok' in setUp) expect(await onprem.issueLicenceAction(project.id, licenceInput())).toMatchObject({ ok: 'onprem.saved.licence' });
    const installation = await prisma.installation.findUnique({ where: { projectId: project.id }, include: { product: true } });
    return { ...loaded, owner, product, project, setUp, installation: installation as NonNullable<typeof installation>, slug: installation?.product.slug ?? '' };
  };

  const manifest = (product: string, version: string, over: Partial<ReleaseManifest> = {}) => `${JSON.stringify({ format: 1, product, version, kind: 'feature', released: today(), reversible: true, images: [], ...over })}\n`;
  const signed = (text: string, key: Signer = release) => sign('sha256', Buffer.from(text), createPrivateKey(key.privateKey)).toString('base64');
  const publish = async (token: string, text: string, signature = signed(text), bundle: Buffer | null = null) => {
    const { POST } = await import('@/app/api/onprem/releases/route');
    const response = await POST(new Request('https://updates.example.com/api/onprem/releases', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ manifest: Buffer.from(text).toString('base64'), signature, ...(bundle ? { bundle: bundle.toString('base64') } : {}) }) }));
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const released = async (product: string, slug: string, version: string, over: Partial<ReleaseManifest> = {}, to: 'pilot' | 'stable' | null = 'stable') => {
    const { products, prisma } = await load();
    const issued = await products.createPublishTokenAction(product);
    if (!('token' in issued)) throw new Error('no token');
    expect(await publish(issued.token, manifest(slug, version, over))).toMatchObject({ status: 201 });
    const row = await prisma.productRelease.findFirstOrThrow({ where: { productId: product, version } });
    if (to) expect(await products.moveReleaseAction(product, row.id, to, '')).toMatchObject({ ok: `products.saved.${to}` });
    return row.id;
  };

  const api = async (route: string, token: string | null, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const init = { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body ?? {}) };
    const request = new Request(`https://updates.example.com/api/onprem/${route}`, init);
    let response: Response;
    if (route === 'enroll') response = await (await import('@/app/api/onprem/enroll/route')).POST(request);
    else if (route === 'check') response = await (await import('@/app/api/onprem/check/route')).POST(request);
    else if (route === 'registry') response = await (await import('@/app/api/onprem/registry/route')).POST(request);
    else if (route === 'runs') response = await (await import('@/app/api/onprem/runs/route')).POST(request);
    else if (route.startsWith('runs/')) response = await (await import('@/app/api/onprem/runs/[id]/route')).POST(request, { params: Promise.resolve({ id: route.slice(5) }) });
    else throw new Error(route);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const fetched = async (path: string, token: string) => {
    const [version, file] = path.split('/');
    const { GET } = await import('@/app/api/onprem/releases/[version]/[file]/route');
    return GET(new Request('https://updates.example.com/', { headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve({ version, file }) });
  };

  const report = (over: Record<string, unknown> = {}) => ({ tool: '1.0.0', version: '1.5.0', machine: 'a'.repeat(64), managed: false, os: 'Debian 13', arch: 'x86_64', docker: '29.0', compose: '5.0', diskFreeMb: 51200, memoryMb: 16000, services: [{ name: 'api', state: 'running', health: 'healthy', code: null }], ...over });
  const join = async (projectId: string, name: string, over: Record<string, unknown> = {}, position = 0, role = '') => {
    const { onprem } = await load();
    const saved = await onprem.saveServerAction(projectId, null, { name, role, position, version: '' });
    if (!('id' in saved)) throw new Error(JSON.stringify(saved));
    const opened = await onprem.connectServerAction(projectId, saved.id, 24);
    if (!('code' in opened)) throw new Error(JSON.stringify(opened));
    const reply = await api('enroll', null, { code: opened.code, report: report(over) });
    expect(reply.status).toBe(200);
    return { id: saved.id, code: opened.code, token: String(reply.body.token), reply: reply.body };
  };

  const unpacked = (tar: Buffer): Record<string, string> => {
    const files: Record<string, string> = {};
    for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
      const size = Number.parseInt(tar.subarray(at + 124, at + 135).toString().trim(), 8);
      files[tar.subarray(at, at + 100).toString().replace(/\0.*$/s, '')] = tar.subarray(at + 512, at + 512 + size).toString();
      at += 512 + Math.ceil(size / 512) * 512;
    }
    return files;
  };

  it('opens for on-premises and hybrid projects, and keeps the type while an installation exists', async () => {
    const cloud = await start({ environment: 'CLOUD' });
    expect(cloud.setUp).toMatchObject({ error: 'onprem.error.projectType' });
    await clean();
    const hybrid = await start({ environment: 'HYBRID' });
    expect(hybrid.setUp).toMatchObject({ ok: 'onprem.saved.created' });
    const { projects, project, onprem, prisma } = hybrid;
    const input = { name: project.name, description: '', environment: 'CLOUD' as const };
    expect(await projects.updateProjectAction(project.id, input)).toEqual({ error: 'onprem.error.typeInUse' });
    expect(await onprem.setUpInstallationAction(project.id, installationInput(hybrid.product))).toMatchObject({ error: 'onprem.error.exists' });
    expect(await onprem.removeInstallationAction(project.id, 'Someone else')).toMatchObject({ error: 'onprem.error.confirmName' });
    expect(await onprem.removeInstallationAction(project.id, 'Acme')).toMatchObject({ ok: 'onprem.saved.removed' });
    expect(await prisma.licence.count({ where: { installationId: hybrid.installation.id } })).toBe(0);
    expect(await projects.updateProjectAction(project.id, input)).toBeUndefined();
  });

  it('signs a licence anyone can verify with the public key and shows no key anywhere', async () => {
    const { prisma, crypto, view, project, installation, product, owner } = await start();
    const licence = await prisma.licence.findFirstOrThrow({ where: { installationId: installation.id } });
    const key = await prisma.productKey.findFirstOrThrow({ where: { productId: product, purpose: 'licence' } });
    expect(crypto.readLicence(licence.token, [key])).toMatchObject({ iss: installation.product.slug, sub: installation.id, customer: 'Acme', plan: 'standard', contract: 'C-1', limits: { seats: 25 }, features: ['sso'], expires: `${inDays(365)}T23:59:59Z` });
    const [head, body, seal] = licence.token.split('.');
    const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace('"seats":25', '"seats":99')).toString('base64url');
    expect(crypto.readLicence(`${head}.${forged}.${seal}`, [key])).toBeNull();
    expect(crypto.readLicence(licence.token, [{ kid: key.kid, publicKey: signer().publicKey }])).toBeNull();
    await join(project.id, 'app-1');
    const shown = JSON.stringify([await view.onpremView(project), await view.productView(product), await view.fleet({ id: owner.id, role: 'OWNER', claims: {} } as never)]);
    expect(shown).not.toMatch(/PRIVATE KEY|tokenHash|codeHash|approvalHash|publishHash|registrySecret/);
    expect(shown).not.toContain(licence.token);
    expect(key.secret).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(await prisma.auditEvent.findMany({ where: { projectId: project.id } }))).not.toContain(licence.token);
  });

  it('replaces a licence at once when it is renewed, and closes the door when it is withdrawn', async () => {
    const { prisma, onprem, view, project, installation, product, slug } = await start();
    const first = await prisma.licence.findFirstOrThrow({ where: { installationId: installation.id } });
    const server = await join(project.id, 'app-1', { licence: first.serial });
    await released(product, slug, '1.6.0');
    expect(await onprem.issueLicenceAction(project.id, licenceInput({ expiresOn: inDays(730), updatesOn: inDays(730) }))).toMatchObject({ ok: 'onprem.saved.renewed' });
    expect(await prisma.licence.findMany({ where: { installationId: installation.id }, orderBy: { createdAt: 'asc' }, select: { state: true } })).toEqual([{ state: 'replaced' }, { state: 'active' }]);
    const renewed = await api('check', server.token, report({ licence: first.serial }));
    const second = await prisma.licence.findFirstOrThrow({ where: { installationId: installation.id, state: 'active' } });
    expect(renewed.body).toMatchObject({ licence: { serial: second.serial, token: second.token }, withdrawn: false, offer: { version: '1.6.0', blocked: null } });
    expect((await api('check', server.token, report({ licence: second.serial }))).body.licence).toBeNull();
    expect(await prisma.licence.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ deliveredAt: expect.any(Date) as Date, installedAt: expect.any(Date) as Date });
    expect((await fetched('1.6.0/release.json', server.token)).status).toBe(200);

    expect(await onprem.withdrawLicenceAction(project.id, second.id, ' ')).toMatchObject({ error: 'onprem.error.withdrawReason' });
    expect(await onprem.withdrawLicenceAction(project.id, second.id, 'Contract cancelled')).toMatchObject({ ok: 'onprem.saved.withdrawn' });
    const closed = await api('check', server.token, report({ licence: second.serial }));
    expect(closed.body).toMatchObject({ licence: null, withdrawn: true, offer: { version: null, blocked: 'licence' } });
    expect((await fetched('1.6.0/release.json', server.token)).status).toBe(409);
    expect(await api('registry', server.token)).toMatchObject({ status: 409, body: { code: 'licenceNeeded' } });
    expect(await api('runs', server.token, { version: '1.6.0' })).toMatchObject({ status: 409, body: { code: 'versionLicence', detail: '1.6.0' } });
    const shown = (await view.onpremView(project)).installation;
    expect(shown).toMatchObject({ licence: null, withdrawnLicence: second.serial });
    expect(shown?.attention.map((item) => item.key)).toContain('licenceWithdrawn');
  });

  it('covers only versions released before the right to updates ended', async () => {
    const { onprem, project, product, slug } = await start();
    await released(product, slug, '1.6.0', { released: inDays(-40) });
    await released(product, slug, '1.7.0');
    expect(await onprem.issueLicenceAction(project.id, licenceInput({ startsOn: inDays(-300), updatesOn: inDays(-10) }))).toMatchObject({ ok: 'onprem.saved.renewed' });
    const server = await join(project.id, 'app-1');
    expect(server.reply.offer).toMatchObject({ version: '1.6.0', target: '1.6.0', newest: '1.7.0', blocked: 'licence' });
    expect((await fetched('1.6.0/release.json', server.token)).status).toBe(200);
    expect((await fetched('1.7.0/release.json', server.token)).status).toBe(409);
  });

  it('connects a server once with a code and hears only from connected servers', async () => {
    const { prisma, onprem, project, installation } = await start();
    expect(await api('enroll', null, { code: 'AAAA-BBBB-CCCC-DDDD', report: report() })).toMatchObject({ status: 401, body: { code: 'code' } });
    const server = await join(project.id, 'app-1');
    expect(await api('enroll', null, { code: server.code, report: report() })).toMatchObject({ status: 401 });
    expect(server.reply).toMatchObject({ installation: { customer: 'Acme', product: installation.product.slug }, licence: { serial: expect.stringMatching(/^LIC-/) as string }, keys: { licence: [{ kid: expect.stringMatching(/^lk-/) as string }], release: [{ kid: expect.stringMatching(/^rk-/) as string }] }, every: 300 });
    const stored = await prisma.installationServer.findUniqueOrThrow({ where: { id: server.id } });
    expect(stored).toMatchObject({ version: '1.5.0', managed: false, codeHash: null, lastSeenFrom: '203.0.113.7' });
    expect(JSON.stringify(stored)).not.toContain(server.token);
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id } })).toMatchObject({ version: '1.5.0', versionFrom: 'server' });

    expect(await api('check', server.token, report({ machine: 'b'.repeat(64) }))).toMatchObject({ status: 200 });
    expect(sent.notices.map((notice) => notice.kind)).toEqual(['installation.machine']);
    expect(await prisma.installationServer.findUniqueOrThrow({ where: { id: server.id } })).toMatchObject({ machine: 'b'.repeat(64), machineBefore: 'a'.repeat(64) });
    expect(await onprem.acceptMachineAction(project.id, server.id)).toMatchObject({ ok: 'onprem.saved.machine' });

    expect(await api('check', 'wzs_nonsense', report())).toMatchObject({ status: 401, body: { code: 'token' } });
    expect(await api('check', server.token, { machine: 'not hex' })).toMatchObject({ status: 400 });
    expect(await onprem.disconnectServerAction(project.id, server.id)).toMatchObject({ ok: 'onprem.saved.disconnected' });
    expect(await api('check', server.token, report())).toMatchObject({ status: 401 });
  });

  it('takes a release from a pipeline only when a known key signed it, and never changes a signed one', async () => {
    const { prisma, products, product, slug } = await start({ licence: false });
    const issued = await products.createPublishTokenAction(product);
    if (!('token' in issued)) throw new Error('no token');
    const text = manifest(slug, '1.6.0', { steps: [{ name: 'Update the files', do: 'files', roles: [], once: false }], bundle: { sha256: createHash('sha256').update('bundle').digest('hex') } });
    expect(await publish('wzr_wrong', text)).toMatchObject({ status: 401 });
    expect(await publish(issued.token, text, signed(text, signer()), Buffer.from('bundle'))).toMatchObject({ status: 409, body: { code: 'signature' } });
    expect(await publish(issued.token, text)).toMatchObject({ status: 409, body: { code: 'bundleMissing' } });
    expect(await publish(issued.token, text, signed(text), Buffer.from('another'))).toMatchObject({ status: 409, body: { code: 'bundleHash' } });
    expect(await publish(issued.token, manifest('other-product', '1.6.0'))).toMatchObject({ status: 409, body: { code: 'manifestProduct', detail: 'other-product' } });
    expect(await prisma.productRelease.count({ where: { productId: product } })).toBe(0);
    expect(await publish(issued.token, text, signed(text), Buffer.from('bundle'))).toMatchObject({ status: 201, body: { version: '1.6.0', state: 'draft', repeated: false } });
    expect(await publish(issued.token, text, signed(text), Buffer.from('bundle'))).toMatchObject({ status: 200, body: { repeated: true } });
    expect(await publish(issued.token, manifest(slug, '1.6.0', { kind: 'security' }))).toMatchObject({ status: 409, body: { code: 'versionSigned' } });
    expect(await products.revokePublishTokenAction(product)).toMatchObject({ ok: 'products.saved.tokenRevoked' });
    expect(await publish(issued.token, text)).toMatchObject({ status: 401 });
  });

  it('offers a pilot release to pilot customers first and tells the others when it is for everyone', async () => {
    const { prisma, onprem, products, project, product, slug } = await start({ autoMail: true, version: '1.5.0' });
    sent.mails.length = 0;
    const other = await prisma.project.create({ data: { slug: `${PREFIX}-pilot`, name: 'Pilot', environment: 'ONPREM' } });
    expect(await onprem.setUpInstallationAction(other.id, { ...installationInput(product, { channel: 'pilot', version: '1.5.0' }), customer: 'Beta' })).toMatchObject({ ok: 'onprem.saved.created' });
    const id = await released(product, slug, '1.6.0', { notes: { en: 'Faster' } }, 'pilot');
    await settle();
    expect(sent.notices.map((notice) => [notice.kind, notice.params.customer])).toEqual([['release.available', 'Beta']]);
    const { onpremView } = await import('@/services/onprem/view');
    expect((await onpremView(project)).installation?.offer.newest).toBeNull();
    expect((await onpremView(other)).installation?.offer.newest).toBe('1.6.0');
    expect(await products.moveReleaseAction(product, id, 'stable', '')).toMatchObject({ ok: 'products.saved.stable' });
    await settle();
    expect(sent.notices.map((notice) => notice.params.customer)).toEqual(['Beta', 'Acme']);
    expect(sent.mails).toHaveLength(1);
    expect(sent.mails[0]).toMatchObject({ to: ['wizard@customer.example'] });
    expect(sent.mails[0].text).toContain('Faster');
    expect(await products.moveReleaseAction(product, id, 'withdrawn', '')).toMatchObject({ error: 'products.error.withdrawReason' });
    expect(await products.moveReleaseAction(product, id, 'withdrawn', 'Broken search')).toMatchObject({ ok: 'products.saved.withdrawn' });
    expect((await onpremView(project)).installation?.offer.newest).toBeNull();
    expect(await products.deleteReleaseAction(product, id)).toMatchObject({ error: 'products.error.releaseDelete' });
  });

  it('lets the customer upgrade server by server and never past a required stop', async () => {
    const { prisma, project, installation, product, slug } = await start();
    await released(product, slug, '1.6.0', { stop: true });
    await released(product, slug, '1.7.0', { from: '1.5.0' });
    const second = await join(project.id, 'worker-1', {}, 2, 'worker');
    const first = await join(project.id, 'app-1', {}, 1, 'app');
    expect(first.reply.offer).toMatchObject({ version: '1.6.0', target: '1.7.0' });
    expect(await api('runs', first.token, { version: '1.7.0' })).toMatchObject({ status: 409, body: { code: 'versionStop', detail: '1.6.0' } });
    expect(await api('runs', first.token, { version: '1.4.0' })).toMatchObject({ status: 409, body: { code: 'versionOffered' } });

    const early = await api('runs', second.token, { version: '1.6.0' });
    expect(early).toMatchObject({ status: 200, body: { id: null, turn: false, waitFor: 'app-1' } });
    expect(await prisma.upgrade.count({ where: { installationId: installation.id, state: 'running' } })).toBe(0);
    const run = await api('runs', first.token, { version: '1.6.0' });
    expect(run).toMatchObject({ status: 200, body: { turn: true, waitFor: null, before: [] } });
    expect(await api('runs', second.token, { version: '1.6.0' })).toMatchObject({ status: 200, body: { id: run.body.id, turn: false, waitFor: 'app-1', before: ['app'] } });
    const path = `runs/${String(run.body.id)}`;
    expect(await api(path, second.token, { state: 'running', step: 'Images' })).toMatchObject({ status: 409, body: { code: 'notYourTurn', detail: 'app-1' } });
    expect(await api(path, first.token, { state: 'running', step: 'Images', stepState: 'running' })).toMatchObject({ status: 200 });
    expect(await api(path, first.token, { state: 'running', step: 'Images', stepState: 'done', seconds: 12 })).toMatchObject({ status: 200 });
    expect(await api(path, first.token, { state: 'done' })).toMatchObject({ status: 200 });
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id } })).toMatchObject({ version: '1.5.0' });
    expect(await api('runs', second.token, { version: '1.6.0' })).toMatchObject({ body: { turn: true } });
    expect(await api(path, second.token, { state: 'done' })).toMatchObject({ status: 200 });
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id } })).toMatchObject({ version: '1.6.0', versionFrom: 'server' });
    const [row] = await prisma.upgrade.findMany({ where: { installationId: installation.id, mode: 'customer' }, include: { servers: { orderBy: { position: 'asc' } } } });
    expect(row).toMatchObject({ state: 'done', fromVersion: '1.5.0', toVersion: '1.6.0', servers: [{ name: 'app-1', state: 'done', steps: [{ name: 'Images', state: 'done', seconds: 12 }] }, { name: 'worker-1', state: 'done' }] });
    expect(sent.notices.map((notice) => notice.kind)).toEqual(['upgrade.done']);
    expect(sent.mails).toEqual([]);
    expect(await api(path, first.token, { state: 'running' })).toMatchObject({ status: 409, body: { code: 'upgradeClosed' } });
  });

  it('keeps the previous version when a server went back, and says so', async () => {
    const { prisma, project, installation, product, slug } = await start();
    await released(product, slug, '1.6.0');
    const server = await join(project.id, 'app-1');
    const run = await api('runs', server.token, { version: '1.6.0' });
    expect(await api(`runs/${String(run.body.id)}`, server.token, { state: 'rolledback', step: 'Health', stepState: 'failed', reason: 'health' })).toMatchObject({ status: 200 });
    expect(await prisma.upgrade.findUniqueOrThrow({ where: { id: String(run.body.id) } })).toMatchObject({ state: 'rolledback', error: 'health' });
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id } })).toMatchObject({ version: '1.5.0' });
    const { onpremView } = await import('@/services/onprem/view');
    expect((await onpremView(project)).installation?.attention.map((item) => item.key)).toContain('upgradeFailed');
    expect(sent.notices.map((notice) => notice.titleKey)).toEqual(['notif.upgrade.rolledback.title']);
  });

  it('starts an upgrade from here only in a window the customer approved', async () => {
    const { prisma, onprem, project, product, slug, products } = await start({ mode: 'managed', autoMail: true });
    sent.mails.length = 0;
    const id = await released(product, slug, '1.6.0');
    const server = await join(project.id, 'app-1');
    const plan = { version: '1.6.0', startsAt: Date.now() - 60_000, hours: 2, note: 'After closing', ask: true, approvedBy: '' };
    expect(await onprem.planUpgradeAction(project.id, 'upgrade', plan, true)).toMatchObject({ error: 'onprem.error.serverNotManaged', detail: 'app-1' });
    await api('check', server.token, report({ managed: true }));
    expect(await onprem.planUpgradeAction(project.id, 'upgrade', { ...plan, startsAt: Date.now() - 3 * HOUR }, true)).toMatchObject({ error: 'onprem.error.windowPast' });
    const planned = await onprem.planUpgradeAction(project.id, 'upgrade', plan, true);
    if (!('url' in planned) || !planned.url) throw new Error(JSON.stringify(planned));
    expect(planned).toMatchObject({ ok: 'onprem.saved.planned', mail: 'sent' });
    expect(planned.url).toMatch(/^https:\/\/updates\.example\.com\/api\/onprem\/approvals\/[\w-]{40}$/);
    expect(sent.mails[0].text).toContain(planned.url);
    expect(await onprem.planUpgradeAction(project.id, 'upgrade', plan, false)).toMatchObject({ error: 'onprem.error.upgradeOpen' });
    const waiting = (await api('check', server.token, report({ managed: true }))).body;
    const opening = { version: '1.6.0', kind: 'upgrade', startsAt: new Date(plan.startsAt).toISOString(), endsAt: new Date(plan.startsAt + 2 * HOUR).toISOString() };
    expect(waiting).toMatchObject({ task: null, planned: { ...opening, approved: false } });
    expect(JSON.parse(String(waiting.status))).toMatchObject({ version: '1.5.0', maintenance: { ...opening, approved: false } });
    const shape = (value: unknown): unknown => (value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)])) : null);
    const documented = [...readFileSync('docs/en/43-onprem.md', 'utf8').matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]).find((text) => 'checkedAt' in JSON.parse(text)) ?? '';
    expect(shape({ ...(JSON.parse(String(waiting.status)) as object), maintenance: null })).toEqual(shape(JSON.parse(documented)));

    const token = planned.url.split('/').pop() as string;
    const page = await import('@/app/api/onprem/approvals/[token]/route');
    const context = (value: string) => ({ params: Promise.resolve({ token: value }) });
    const answer = (value: string, form: Record<string, string>) => page.POST(new Request(planned.url as string, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }), context(value));
    expect(await (await page.GET(new Request(planned.url), context(token))).text()).toContain('After closing');
    expect((await page.GET(new Request(planned.url), context('x'.repeat(40)))).status).toBe(404);
    expect((await answer(token, { decision: 'approve', name: ' ' })).status).toBe(400);
    expect((await answer(token, { decision: 'approve', name: 'Wizard' })).status).toBe(303);
    expect(sent.notices.at(-1)).toMatchObject({ kind: 'upgrade.approval', params: { name: 'Wizard', version: '1.6.0' } });

    const upgrade = await prisma.upgrade.findFirstOrThrow({ where: { mode: 'managed', installation: { projectId: project.id } } });
    expect(upgrade).toMatchObject({ state: 'approved', approvedBy: 'Wizard' });
    expect((await api('check', server.token, report({ managed: true }))).body).toMatchObject({ task: { id: upgrade.id, kind: 'upgrade', version: '1.6.0' }, planned: { approved: true } });
    expect((await api('check', server.token, report({ managed: false }))).body.task).toBeNull();
    expect(await products.moveReleaseAction(product, id, 'withdrawn', 'A fault was found')).toMatchObject({ ok: 'products.saved.withdrawn' });
    expect((await api('check', server.token, report({ managed: true }))).body.task).toBeNull();
    expect(await products.moveReleaseAction(product, id, 'stable', '')).toMatchObject({ ok: 'products.saved.stable' });
    await prisma.upgrade.update({ where: { id: upgrade.id }, data: { startsAt: new Date(Date.now() + HOUR), endsAt: new Date(Date.now() + 2 * HOUR) } });
    expect((await api('check', server.token, report({ managed: true }))).body.task).toBeNull();
    await prisma.upgrade.update({ where: { id: upgrade.id }, data: { startsAt: new Date(Date.now() - HOUR) } });

    expect(await api('runs', server.token, { version: '1.6.0' })).toMatchObject({ body: { id: upgrade.id, turn: true } });
    expect(await api(`runs/${upgrade.id}`, server.token, { state: 'done' })).toMatchObject({ status: 200 });
    expect((await api('check', server.token, report({ managed: true, version: '1.6.0' }))).body.planned).toBeNull();
    expect(sent.mails.at(-1)?.subject).toContain('1.6.0');
    expect(await prisma.customerMail.findMany({ where: { installation: { projectId: project.id } }, orderBy: { sentAt: 'asc' }, select: { kind: true, sentBy: true } })).toEqual([
      { kind: 'licence', sentBy: null },
      { kind: 'approval', sentBy: 'owner' },
      { kind: 'result', sentBy: null },
    ]);
  });

  it('closes windows nobody used and upgrades nobody hears from', async () => {
    const { prisma, onprem, watch, project, product, slug } = await start({ mode: 'managed' });
    await released(product, slug, '1.6.0');
    const server = await join(project.id, 'app-1', { managed: true });
    const plan = { version: '1.6.0', startsAt: Date.now(), hours: 1, note: '', ask: false, approvedBy: 'Wizard' };
    expect(await onprem.planUpgradeAction(project.id, 'upgrade', plan, false)).toMatchObject({ ok: 'onprem.saved.planned', url: null });
    expect(await watch.closeUpgrades(Date.now())).toBe(0);
    expect(await watch.closeUpgrades(Date.now() + 2 * HOUR)).toBe(1);
    expect(await onprem.planUpgradeAction(project.id, 'upgrade', plan, false)).toMatchObject({ ok: 'onprem.saved.planned' });
    const run = await api('runs', server.token, { version: '1.6.0' });
    const path = `runs/${String(run.body.id)}`;
    await api(path, server.token, { state: 'running', step: 'Images' });
    expect(await watch.closeUpgrades(Date.now() + 3 * HOUR)).toBe(1);
    expect(sent.notices.map((notice) => notice.titleKey)).toEqual(['notif.upgrade.missed.title', 'notif.upgrade.silent.title']);
    expect(await prisma.upgrade.findUniqueOrThrow({ where: { id: String(run.body.id) } })).toMatchObject({ state: 'failed', error: 'silent' });
    expect(await api(path, server.token, { state: 'done' })).toMatchObject({ status: 200 });
    expect(await prisma.upgrade.findUniqueOrThrow({ where: { id: String(run.body.id) } })).toMatchObject({ state: 'done', error: null });
  });

  it('reminds once at each threshold and notices a silent server once', async () => {
    const { prisma, onprem, watch, project, installation } = await start({ autoMail: true });
    sent.mails.length = 0;
    expect(await onprem.issueLicenceAction(project.id, licenceInput({ expiresOn: inDays(90), updatesOn: inDays(90) }))).toMatchObject({ ok: 'onprem.saved.renewed' });
    sent.mails.length = 0;
    const from = Date.now();
    for (const day of [0, 20, 31, 32, 61, 84, 85, 91, 92]) await watch.remindLicences(from + day * DAY);
    expect(sent.notices.map((notice) => [notice.kind, notice.severity])).toEqual([
      ['licence.ending', 'WARN'],
      ['licence.ending', 'WARN'],
      ['licence.ending', 'CRIT'],
      ['licence.ended', 'CRIT'],
    ]);
    expect(sent.mails).toHaveLength(4);
    expect(new Set(sent.mails.map((mail) => mail.subject)).size).toBeGreaterThan(1);

    sent.notices.length = 0;
    await join(project.id, 'app-1');
    expect(await watch.noticeSilence(Date.now() + 23 * HOUR)).toEqual({ silent: [], back: [] });
    expect(await watch.noticeSilence(Date.now() + 25 * HOUR)).toEqual({ silent: [installation.id], back: [] });
    expect(await watch.noticeSilence(Date.now() + 26 * HOUR)).toEqual({ silent: [], back: [] });
    expect(await watch.noticeSilence(Date.now())).toEqual({ silent: [], back: [installation.id] });
    expect(sent.notices.map((notice) => notice.kind)).toEqual(['installation.silent']);
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id } })).toMatchObject({ silentAt: null });
  });

  it('serves a customer without any connection through files', async () => {
    const { prisma, onprem, project, installation, product, slug, owner } = await start({ access: 'offline', mode: 'managed' });
    expect(installation.mode).toBe('bundle');
    const bundle = Buffer.from('bundle');
    const issued = await (await load()).products.createPublishTokenAction(product);
    if (!('token' in issued)) throw new Error('no token');
    const text = manifest(slug, '1.6.0', { steps: [{ name: 'Update the files', do: 'files', roles: [], once: false }], bundle: { sha256: createHash('sha256').update(bundle).digest('hex') } });
    await publish(issued.token, text, signed(text), bundle);
    const row = await prisma.productRelease.findFirstOrThrow({ where: { productId: product } });
    const { GET } = await import('@/app/api/installations/[id]/package/route');
    const context = { params: Promise.resolve({ id: installation.id }) };
    const from = (release: string) => GET(new Request(`https://wizmoni.example.com/api/installations/${installation.id}/package${release}`), context);
    expect((await from(`?release=${row.id}`)).status).toBe(409);
    await (await load()).products.moveReleaseAction(product, row.id, 'stable', '');
    const packed = await from(`?release=${row.id}`);
    expect(packed.headers.get('content-disposition')).toContain(`${slug}-1.6.0.tar`);
    const tar = Buffer.from(await packed.arrayBuffer());
    expect(Object.keys(unpacked(tar))).toEqual(['installation.json', 'onprem.sh', 'licence.jwt', 'release.json', 'release.json.sig', 'bundle.tar.gz', 'README.txt']);
    expect(tar.toString('latin1')).not.toContain('PRIVATE KEY');
    const guide = unpacked(tar)['README.txt'];
    expect(guide).toContain(`sudo sh /opt/${slug}/onprem.sh upgrade --bundle ${slug}-1.6.0.tar\n`);
    expect(guide).not.toMatch(/ pack |-images/);
    const heavy = manifest(slug, '1.7.0', { images: [{ name: 'app', ref: 'registry.example.com/app', tag: '1.7.0', digest: `sha256:${'a'.repeat(64)}`, roles: [] }] });
    await publish(issued.token, heavy, signed(heavy));
    const next = await prisma.productRelease.findFirstOrThrow({ where: { productId: product, version: '1.7.0' } });
    await (await load()).products.moveReleaseAction(product, next.id, 'stable', '');
    expect(unpacked(Buffer.from(await (await from(`?release=${next.id}`)).arrayBuffer()))['README.txt']).toContain(`sh onprem.sh pack ${slug}-1.7.0.tar\n`);

    const saved = await onprem.saveServerAction(project.id, null, { name: 'app-1', role: '', position: 0, version: '1.5.0' });
    if (!('id' in saved)) throw new Error('no server');
    expect(await prisma.upgrade.findMany({ where: { installationId: installation.id }, select: { mode: true, toVersion: true, createdBy: true } })).toEqual([{ mode: 'typed', toVersion: '1.5.0', createdBy: owner.name }]);
    const file = (over: Record<string, unknown> = {}) => JSON.stringify({ kind: 'onprem-report', installation: installation.id, server: saved.id, at: new Date().toISOString(), ...report({ version: '1.6.0' }), ...over });
    expect(await onprem.importReportAction(project.id, 'not a report', null)).toMatchObject({ error: 'onprem.error.reportFile' });
    expect(await onprem.importReportAction(project.id, file({ installation: 'someone-else' }), null)).toMatchObject({ error: 'onprem.error.reportOther' });
    expect(await onprem.importReportAction(project.id, file({ at: '2099-01-01T00:00:00Z' }), null)).toMatchObject({ error: 'onprem.error.reportFuture' });
    expect(await onprem.importReportAction(project.id, file(), null)).toMatchObject({ ok: 'onprem.saved.report', detail: 'app-1' });
    expect(await onprem.importReportAction(project.id, file({ at: '2026-01-01T00:00:00Z' }), null)).toMatchObject({ error: 'onprem.error.reportOld' });
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id } })).toMatchObject({ version: '1.6.0', versionFrom: 'bundle' });
    const { onpremView } = await import('@/services/onprem/view');
    expect((await onpremView(project)).installation?.releases.map(({ version, images }) => [version, images])).toEqual([['1.7.0', 1], ['1.6.0', 0]]);
    await (await load()).products.moveReleaseAction(product, next.id, 'withdrawn', 'only for the package');
    expect((await onpremView(project)).installation).toMatchObject({ attention: [], back: null });

    expect(await onprem.importReportAction(project.id, file({ previous: '1.5.0' }), null)).toMatchObject({ ok: 'onprem.saved.report' });
    expect((await onpremView(project)).installation?.back).toBe('1.5.0');
    const typed = (version: string) => onprem.saveServerAction(project.id, saved.id, { name: 'app-1', role: '', position: 1, version });
    expect(await typed('1.6.0')).toMatchObject({ ok: 'form.saved' });
    expect((await onpremView(project)).installation?.back).toBe('1.5.0');
    await typed('1.5.0');
    await typed('1.6.0');
    expect((await onpremView(project)).installation).toMatchObject({ version: '1.6.0', back: null });
  });

  it('names and places the script as the product says, as one customer needs it, and as each server has it', async () => {
    const { prisma, onprem, products, project, installation, product, slug } = await start();
    const { onpremView, productView } = await load().then(({ view }) => view);
    const { buildPackage } = await import('@/services/onprem/package');
    const { installationOf } = await import('@/services/onprem/installations');
    const view = async () => {
      const { installation: shown } = await onpremView(project);
      if (!shown) throw new Error('no installation');
      return shown;
    };
    const files = async () => unpacked(Buffer.from((await buildPackage(await installationOf(project.id), null)).data));
    const mail = async () => {
      const made = await onprem.previewMailAction(project.id, { kind: 'release', releaseId: (await prisma.productRelease.findFirstOrThrow({ where: { productId: product } })).id });
      if (!('message' in made)) throw new Error(JSON.stringify(made));
      return made.message.code.map(({ text }) => text);
    };
    await released(product, slug, '1.6.0');
    expect(await view()).toMatchObject({ ownPlace: false, place: { script: 'onprem.sh', folder: `/opt/${slug}`, services: [] } });

    expect(await products.savePlaceAction(product, { script: '../x.sh', folder: '' })).toEqual({ error: 'products.error.script' });
    expect(await products.savePlaceAction(product, { script: 'orders.sh', folder: 'srv' })).toEqual({ error: 'products.error.folder' });
    expect(await products.savePlaceAction(product, { script: 'orders.sh', folder: '', services: [{ kind: 'unit', name: 'a b' }] })).toEqual({ error: 'products.error.services' });
    expect(await products.savePlaceAction(product, { script: 'tools/orders.sh', folder: '/srv/orders', services: [{ kind: 'project', name: 'orders' }] })).toMatchObject({ ok: 'form.saved' });
    expect(await productView(product)).toMatchObject({ place: { script: 'tools/orders.sh', folder: '/srv/orders', services: ['project:orders'] } });
    expect((await view()).place).toEqual({ script: 'tools/orders.sh', folder: '/srv/orders', services: ['project:orders'] });
    expect(await mail()).toEqual(['sudo sh /srv/orders/tools/orders.sh upgrade']);

    const server = await join(project.id, 'app-1');
    expect(server.reply.installation).toMatchObject({ tool: 'tools/orders.sh' });
    const packed = await files();
    expect(Object.keys(packed)).toEqual(['installation.json', 'orders.sh', 'licence.jwt', 'README.txt']);
    expect(JSON.parse(packed['installation.json'])).toMatchObject({ kind: 'onprem-setup', installation: { tool: 'tools/orders.sh', version: '1.5.0' }, servers: [{ name: 'app-1', version: '1.5.0' }] });
    expect(packed['README.txt']).toContain(`sudo sh orders.sh setup ${slug}-setup.tar --app /srv/orders --services project:orders\n`);
    expect(packed['README.txt']).toContain('sudo sh /srv/orders/tools/orders.sh report\n');

    expect(await onprem.saveOwnPlaceAction(project.id, { script: 'acme.sh', folder: '/data/acme', services: [{ kind: 'unit', name: 'orders-api' }] })).toMatchObject({ ok: 'form.saved' });
    expect(await view()).toMatchObject({ ownPlace: true, place: { script: 'acme.sh', folder: '/data/acme', services: ['unit:orders-api'] }, product: { place: { script: 'tools/orders.sh' } } });
    expect((await api('check', server.token, report())).body.installation).toMatchObject({ tool: 'acme.sh' });
    expect(await prisma.auditEvent.findFirstOrThrow({ where: { kind: 'onprem.installation.place', projectId: project.id } })).toMatchObject({ detail: { customer: 'Acme', own: true, script: 'acme.sh', folder: '/data/acme' } });

    await api('check', server.token, report({ tool: '1.1.0', file: 'ops/mine.sh', folder: '/home/ops/orders' }));
    await onprem.saveServerAction(project.id, null, { name: 'db-1', role: 'db', position: 1, version: '' });
    expect(await mail()).toEqual(['sudo sh /home/ops/orders/ops/mine.sh upgrade']);
    const both = await files();
    expect(Object.keys(both)).toContain('mine.sh');
    for (const name of ['app-1', 'db-1']) expect(both['README.txt']).toContain(`sudo sh mine.sh setup ${slug}-setup.tar --app /home/ops/orders --server ${name} --services unit:orders-api\n`);

    expect(await onprem.saveOwnPlaceAction(project.id, null)).toMatchObject({ ok: 'form.saved' });
    expect(await view()).toMatchObject({ ownPlace: false, place: { script: 'tools/orders.sh' } });
    expect(await prisma.installation.findUniqueOrThrow({ where: { id: installation.id }, select: { place: true } })).toEqual({ place: null });
  });

  it('hands out the script to who may see the installation and lets only its keepers change where it goes', async () => {
    const { onprem, products, project, product } = await start();
    const place = { script: 'orders.sh', folder: '', services: [] };
    signIn(await person('watcher', 'VIEWER', { onprem: 'view', products: 'view' }));
    const given = await onprem.scriptTextAction(project.id);
    if (!('text' in given)) throw new Error('no script');
    expect(given.text).toBe(readFileSync('public/onprem-server.sh', 'utf8'));
    expect(createHash('sha256').update(given.text).digest('hex')).toBe(given.sha256);
    for (const claims of [{ onprem: 'view', products: 'view' }, { onprem: 'operate', products: 'operate' }]) {
      signIn(await person(`keeper-${claims.onprem}`, 'VIEWER', claims));
      await expect(onprem.saveOwnPlaceAction(project.id, place)).rejects.toThrow();
      await expect(products.savePlaceAction(product, place)).rejects.toThrow();
    }
    signIn(await person('outsider', 'VIEWER', { onprem: 'none', products: 'none' }));
    await expect(onprem.scriptTextAction(project.id)).rejects.toThrow();
  });

  it('shows the steps of an upgrade in the words the release has for them', async () => {
    const { project, product, slug, view } = await start();
    const steps = [{ name: 'Stop the workers', do: 'stop' as const, roles: [], once: false, names: { tr: 'Servisler durduruluyor' } }, { name: 'Start', do: 'up' as const, roles: [], once: false }];
    await released(product, slug, '1.6.0', { steps });
    const server = await join(project.id, 'app-1');
    const run = String((await api('runs', server.token, { version: '1.6.0' })).body.id);
    await api(`runs/${run}`, server.token, { state: 'running', step: 'Stop the workers', stepState: 'running' });
    expect((await view.onpremView(project)).installation?.stepNames).toEqual({ 'Stop the workers': { tr: 'Servisler durduruluyor' } });
  });

  it('keeps a key in a secret store, changes keys without a gap and cleans up with the product', async () => {
    const { prisma, onprem, products, project, installation, product, slug } = await start();
    const store = await prisma.secretStore.create({ data: { projectId: project.id, name: 'vault', kind: 'vault', config: {} } });
    expect(await products.createLicenceKeyAction(product, store.id)).toMatchObject({ ok: 'products.saved.keyNext' });
    const next = await prisma.productKey.findFirstOrThrow({ where: { productId: product, state: 'next' } });
    expect(next).toMatchObject({ secret: null, storeId: store.id });
    expect([...vault.values.values()][0]).toContain('PRIVATE KEY');
    const server = await join(project.id, 'app-1');
    expect((server.reply.keys as { licence: { kid: string }[] }).licence.map((key) => key.kid)).toContain(next.kid);
    const old = await prisma.productKey.findFirstOrThrow({ where: { productId: product, state: 'active', purpose: 'licence' } });
    expect(await products.retireKeyAction(product, old.id)).toMatchObject({ error: 'products.error.keyActive' });
    expect(await products.activateKeyAction(product, next.id)).toMatchObject({ ok: 'products.saved.keyActivated' });
    expect(await products.retireKeyAction(product, old.id)).toMatchObject({ error: 'products.error.keyInUse' });
    expect(await onprem.issueLicenceAction(project.id, licenceInput())).toMatchObject({ ok: 'onprem.saved.renewed' });
    expect(await prisma.licence.findFirstOrThrow({ where: { installationId: installation.id, state: 'active' } })).toMatchObject({ keyId: next.kid });
    expect(await products.retireKeyAction(product, old.id)).toMatchObject({ ok: 'products.saved.keyRetired' });
    expect(await prisma.productKey.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ state: 'retired', secret: null });
    expect(((await api('check', server.token, report())).body.keys as { licence: { kid: string }[] }).licence.map((key) => key.kid)).toEqual([next.kid]);

    const { deleteStore } = await import('@/services/environments/manage');
    await expect(deleteStore(project.id, store.id)).rejects.toMatchObject({ key: 'env.store.error.keys' });
    expect(await products.deleteProductAction(product, 'Onprem Test Suite')).toMatchObject({ error: 'products.error.installed' });
    await released(product, slug, '1.6.0');
    expect(await onprem.removeInstallationAction(project.id, 'Acme')).toMatchObject({ ok: 'onprem.saved.removed' });
    expect(await products.deleteProductAction(product, 'Something else')).toMatchObject({ error: 'products.error.confirmName' });
    expect(await products.deleteProductAction(product, 'Onprem Test Suite')).toMatchObject({ ok: 'products.saved.deleted' });
    expect(vault.values.size).toBe(0);
    expect(await prisma.productRelease.count({ where: { productId: product } })).toBe(0);
  });

  it('gives each person only what their role allows', async () => {
    const { onprem, products, project, product } = await start();
    signIn(await person('watcher', 'VIEWER', { onprem: 'view', products: 'view' }));
    await expect(onprem.saveServerAction(project.id, null, { name: 'x', role: '', position: 0, version: '' })).rejects.toThrow();
    await expect(products.savePlansAction(product, [])).rejects.toThrow();
    signIn(await person('support', 'VIEWER', { onprem: 'operate', products: 'operate' }));
    const saved = await onprem.saveServerAction(project.id, null, { name: 'app-1', role: '', position: 0, version: '' });
    expect(saved).toMatchObject({ ok: 'form.saved' });
    await expect(onprem.issueLicenceAction(project.id, licenceInput())).rejects.toThrow();
    await expect(onprem.removeInstallationAction(project.id, 'Acme')).rejects.toThrow();
    await expect(products.createLicenceKeyAction(product, null)).rejects.toThrow();
    session.user = null;
    await expect(onprem.previewMailAction(project.id, { kind: 'licence' })).rejects.toThrow();
  });

  it('answers the assistant and lists the connections of the servers without giving away a key', async () => {
    const { prisma, project, product, slug, owner, installation } = await start();
    const { consoleTools } = await import('@/services/claude/console-tools');
    const { localInventory } = await import('@/services/security/inventory');
    const server = await join(project.id, 'app-1');
    await released(product, slug, '1.6.0', { kind: 'security' });
    const run = String((await api('runs', server.token, { version: '1.6.0' })).body.id);
    await api(`runs/${run}`, server.token, { state: 'running', step: 'Migrate the data', stepState: 'running' });
    await api(`runs/${run}`, server.token, { state: 'running', step: 'Going back', stepState: 'done', seconds: 4 });
    await api(`runs/${run}`, server.token, { state: 'rolledback', reason: 'interrupted' });
    const chat = await prisma.chatSession.create({ data: { projectId: project.id, title: 'installation', engine: 'api', createdById: owner.id } });
    const licence = await prisma.licence.findFirstOrThrow({ where: { installationId: installation.id } });
    const answer = await consoleTools(project, chat.id, owner.id).run('get_installation', {});
    expect(JSON.parse(answer.content)).toMatchObject({
      customer: 'Acme',
      product: 'Onprem Test Suite',
      installedVersion: '1.5.0',
      nextVersion: '1.6.0',
      securityUpdate: '1.6.0',
      licence: { number: licence.serial, state: 'active', lastDay: inDays(365), limits: { seats: 25 } },
      servers: [{ name: 'app-1', connected: true, version: '1.5.0' }],
      pastUpgrades: [
        { from: '1.5.0', to: '1.6.0', state: 'rolledback', origin: 'Run by the customer', approvedBy: null, reason: 'It was interrupted before the end: the command was stopped, or the server went down.', servers: [{ name: 'app-1', failedStep: 'Migrate the data' }] },
        { from: null, to: '1.5.0', origin: 'Reported by the servers' },
      ],
      page: `/p/${project.slug}/onprem`,
    });
    expect(answer.content).not.toContain(licence.token);
    expect(answer.content).not.toContain('wizard@customer.example');
    const outsider = await person('outsider', 'VIEWER', { onprem: 'none' });
    expect(await consoleTools(project, chat.id, outsider.id).run('get_installation', {})).toMatchObject({ isError: true });

    const items = (await localInventory(project.id)).filter((item) => item.detail.format === 'onprem');
    expect(items).toMatchObject([{ key: `token:onprem:${server.id}`, kind: 'token', account: 'Acme', expiresAt: null, detail: { lastUsedAt: expect.any(Number) as number } }]);
    expect(JSON.stringify(items)).not.toContain(server.token);
    await (await load()).onprem.disconnectServerAction(project.id, server.id);
    expect((await localInventory(project.id)).filter((item) => item.detail.format === 'onprem')).toEqual([]);
  });

  it('says why a mail did not go out and lets it be sent again', async () => {
    const { prisma, onprem, project, installation } = await start();
    sent.ready = false;
    expect(await onprem.sendMailAction(project.id, { kind: 'licence' })).toMatchObject({ error: 'onprem.error.noMail' });
    sent.ready = true;
    sent.fail = 'connection refused';
    expect(await onprem.sendMailAction(project.id, { kind: 'licence' })).toMatchObject({ error: 'onprem.error.mail', detail: 'connection refused' });
    sent.fail = null;
    expect(await onprem.sendMailAction(project.id, { kind: 'licence' })).toMatchObject({ ok: 'onprem.saved.mail' });
    expect(await prisma.customerMail.findMany({ where: { installationId: installation.id }, orderBy: { sentAt: 'asc' }, select: { error: true, sentBy: true } })).toEqual([
      { error: 'connection refused', sentBy: 'owner' },
      { error: null, sentBy: 'owner' },
    ]);
  });
});
