import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import type { TargetInput } from '@/core/environments/model';
import type * as SessionModule from '@/services/auth/session';
import type * as NotifyModule from '@/services/notifications/notify';
import type { OutValue, RemoteValue, TargetAdapter } from '@/services/environments/targets/types';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const session = vi.hoisted(() => ({ user: null as unknown }));
const remote = vi.hoisted(() => ({ values: new Map<string, { value: string; kind: 'variable' | 'secret' }>(), applied: [] as string[][], fail: null as string | null, gate: null as Promise<void> | null }));
const sent = vi.hoisted(() => ({ notices: [] as { kind: string; params: Record<string, unknown> }[] }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<typeof SessionModule>()), currentUser: async () => session.user }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/services/notifications/notify', async (original) => ({
  ...(await original<typeof NotifyModule>()),
  notify: async (input: { kind: string; params: Record<string, unknown> }) => {
    sent.notices.push({ kind: input.kind, params: input.params });
  },
}));
vi.mock('@/services/environments/targets', async () => {
  const { printOf } = await import('@/services/environments/prints');
  const adapter: TargetAdapter = {
    read: async () => ({ exists: true, warnings: [], values: [...remote.values].map(([name, item]): RemoteValue => ({ name, kind: item.kind, value: item.value, print: printOf(item.value), updatedAt: null })) }),
    apply: async (_row, input) => {
      if (input.dryRun) return { detail: {}, warnings: [] };
      await remote.gate;
      if (remote.fail) throw new Error(remote.fail);
      remote.applied.push([...input.set.map((item: OutValue) => `set ${item.name}`), ...input.remove.map((item) => `remove ${item.name}`)]);
      for (const item of input.set) remote.values.set(item.name, { value: item.value, kind: item.kind });
      for (const item of input.remove) remote.values.delete(item.name);
      return { detail: { fake: true }, warnings: [] };
    },
  };
  return { adapterFor: () => adapter };
});

interface VaultState {
  documents: Map<string, { version: number; data: Record<string, unknown> }[]>;
  logins: number;
}

function fakeVault(state: VaultState): Server {
  return createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const reply = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      const target = new URL(request.url ?? '/', 'http://vault.local');
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString()) as { role_id?: string; secret_id?: string; options?: { cas?: number }; data?: Record<string, unknown> }) : {};
      if (target.pathname === '/v1/auth/approle/login') {
        state.logins += 1;
        return body.role_id === 'role-1' && body.secret_id === 'approle-secret' ? reply(200, { auth: { client_token: 'vault-token', lease_duration: 600 } }) : reply(400, { errors: ['invalid role or secret ID'] });
      }
      if (request.headers['x-vault-token'] !== 'vault-token') return reply(403, { errors: ['permission denied'] });
      if (target.pathname === '/v1/auth/token/lookup-self') return reply(200, { data: {} });
      const versions = state.documents.get(target.pathname) ?? [];
      if (request.method === 'POST') {
        if (body.options?.cas !== versions.length) return reply(400, { errors: ['check-and-set parameter did not match the current version'] });
        state.documents.set(target.pathname, [...versions, { version: versions.length + 1, data: body.data ?? {} }]);
        return reply(200, { data: { version: versions.length + 1 } });
      }
      const asked = Number(target.searchParams.get('version') ?? versions.length);
      const found = versions.find((item) => item.version === asked);
      return found ? reply(200, { data: { data: found.data, metadata: { version: found.version } } }) : reply(404, { errors: [] });
    });
  });
}

describe.skipIf(!url)('environments on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const domain = 'environments.example.test';
  const slug = 'environments-test';
  const vault: VaultState = { documents: new Map(), logins: 0 };
  let server: Server;
  let vaultUrl = '';

  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    actions: await import('@/features/environments/actions'),
    view: await import('@/services/environments/view'),
    watch: await import('@/services/environments/watch'),
    route: await import('@/app/api/env/pull/route'),
    accessFor: (await import('@/services/auth/claims')).accessFor,
    hashPassword: (await import('@/services/auth/password')).hashPassword,
  });

  const clean = async () => {
    const { prisma } = await load();
    await prisma.appEnvironment.deleteMany({ where: { project: { slug } } });
    await prisma.project.deleteMany({ where: { slug } });
    await prisma.user.deleteMany({ where: { email: { endsWith: domain } } });
  };

  beforeAll(async () => {
    server = fakeVault(vault);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    vaultUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    remote.values.clear();
    remote.applied.length = 0;
    remote.fail = null;
    sent.notices.length = 0;
    vault.documents.clear();
    vault.logins = 0;
    await clean();
  });

  afterAll(async () => {
    await clean();
    await new Promise((resolve) => server.close(resolve));
  });

  const person = async (name: string, role: Role, claims?: Record<string, string>, password = 'x') => {
    const { prisma } = await load();
    return prisma.user.create({ data: { email: `${name}@${domain}`, name, role, passwordHash: password, allProjects: true, ...(claims ? { claims } : {}) } });
  };
  const signIn = (user: { id: string; role: string; claims: unknown; name: string }) => {
    session.user = { id: user.id, role: user.role, claims: user.claims ?? {}, name: user.name, email: '' };
  };

  const setup = async (over: { protected?: boolean; stage?: 'production' | 'staging'; storeId?: string | null; revealable?: boolean } = {}) => {
    const { prisma, actions } = await load();
    const project = await prisma.project.create({ data: { slug, name: 'Environments' } });
    const owner = await person('owner', 'OWNER');
    signIn(owner);
    const made = await actions.saveEnvironmentAction(project.id, null, { name: 'Üretim', stage: over.stage ?? 'production', protected: over.protected ?? false, revealable: over.revealable ?? false, storeId: over.storeId ?? null });
    expect(made).toMatchObject({ ok: 'env.created', key: 'uretim' });
    const environment = await prisma.appEnvironment.findFirstOrThrow({ where: { projectId: project.id } });
    return { prisma, actions, project, owner, environment };
  };
  const save = async (projectId: string, environmentId: string, key: string, type: 'config' | 'token' | 'password' | 'connection', value: string | null, id: string | null = null) => {
    const { actions } = await load();
    return actions.changeEnvironmentAction(projectId, environmentId, { op: 'save', id, input: { key, type, value } });
  };
  const target = async (projectId: string, environmentId: string, over: Partial<TargetInput> = {}) => {
    const { prisma, actions } = await load();
    const credential = await prisma.credential.upsert({ where: { id: 'env-test-credential' }, update: {}, create: { id: 'env-test-credential', projectId, name: 'gh', kind: 'github', meta: {} } });
    const repository = await prisma.codeRepository.create({ data: { projectId, credentialId: credential.id, provider: 'github', owner: 'acme', name: `shop-${Math.random().toString(36).slice(2)}`, externalId: String(Date.now()), defaultBranch: 'main', url: '' } });
    const saved = await actions.saveEnvTargetAction(projectId, environmentId, null, { kind: 'github', name: 'GitHub', repositoryId: repository.id, config: { scope: 'environment', environment: 'production' }, ...over });
    if (!('id' in saved)) throw new Error(JSON.stringify(saved));
    return saved.id;
  };
  const screen = async (user: { id: string; role: string; claims?: unknown }, projectId: string) => {
    const { view, accessFor } = await load();
    const access = await accessFor({ role: user.role as Role, claims: (user.claims ?? {}) as never }, user.role as Role);
    return view.loadEnvironments({ id: projectId, slug, name: 'Environments' }, { id: user.id, role: user.role, access });
  };

  it('stores every value encrypted, shows plain ones and never a secret', async () => {
    const { prisma, project, owner, environment } = await setup();
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'debug-mode-on');
    await save(project.id, environment.id, 'DATABASE_URL', 'connection', 'postgres://app:hunter2secret@db.internal/orders');
    const versions = await prisma.envVersion.findMany();
    expect(JSON.stringify(versions)).not.toMatch(/hunter2secret|debug-mode-on/);
    const data = await screen(owner, project.id);
    expect(data.environments[0].entries).toMatchObject([
      { key: 'DATABASE_URL', kind: 'secret', value: null, hint: 'postgres · db.internal/orders', version: 1 },
      { key: 'LOG_LEVEL', kind: 'variable', value: 'debug-mode-on', version: 1 },
    ]);
    expect(JSON.stringify(data)).not.toContain('hunter2secret');
    expect(JSON.stringify(await prisma.auditEvent.findMany({ where: { projectId: project.id } }))).not.toMatch(/hunter2secret|debug-mode-on/);
    const viewer = await person('viewer', 'VIEWER', { environments: 'view' });
    const limited = await screen(viewer, project.id);
    expect(limited.environments[0]).toMatchObject({ hiddenSecrets: 1 });
    expect(limited.environments[0].entries.map((entry) => entry.key)).toEqual(['LOG_LEVEL']);
    expect(limited.tokens).toEqual([]);
  });

  it('keeps versions, brings one back and erases an old one', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'first-value-123456');
    const entry = await prisma.envEntry.findFirstOrThrow({ where: { key: 'API_TOKEN' } });
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'second-value-123456', entry.id);
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'second-value-123456', entry.id);
    expect(await prisma.envVersion.count({ where: { entryId: entry.id } })).toBe(2);
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'restore', id: entry.id, version: 1 })).toMatchObject({ ok: 'form.saved', detail: { from: 1, version: 3 } });
    const { currentValues } = await import('@/services/environments/values');
    const again = await prisma.envEntry.findFirstOrThrow({ where: { id: entry.id } });
    expect((await currentValues({ ...environment, store: null }, [again]))[0].value).toBe('first-value-123456');
    expect(await actions.retireVersionAction(project.id, environment.id, entry.id, 2)).toEqual({ erased: true });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'restore', id: entry.id, version: 2 })).toMatchObject({ error: 'env.error.retired' });
    expect(await actions.retireVersionAction(project.id, environment.id, entry.id, 3)).toMatchObject({ error: 'env.error.retireCurrent' });
    const history = await actions.entryHistoryAction(project.id, environment.id, entry.id);
    expect(JSON.stringify(history)).not.toContain('value-123456');
  });

  it('asks for the value again before a secret becomes a plain variable, and forgets the old versions', async () => {
    const { prisma, project, environment } = await setup();
    await save(project.id, environment.id, 'REGION', 'token', 'secret-region-value');
    const entry = await prisma.envEntry.findFirstOrThrow({ where: { key: 'REGION' } });
    expect(await save(project.id, environment.id, 'REGION', 'config', null, entry.id)).toMatchObject({ error: 'env.error.kindValue' });
    expect(await save(project.id, environment.id, 'REGION', 'config', 'europe-west1', entry.id)).toMatchObject({ ok: 'form.saved' });
    expect(await prisma.envVersion.findMany({ where: { entryId: entry.id, version: 1 } })).toMatchObject([{ value: null }]);
    expect(await save(project.id, environment.id, 'REGION', 'token', null, entry.id)).toMatchObject({ ok: 'form.saved', detail: { version: 3 } });
  });

  it('previews, delivers, waits after a change, sees a change made outside and removes only its own values', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'info');
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'token-value-1');
    remote.values.set('HANDMADE', { value: 'theirs', kind: 'variable' });
    const id = await target(project.id, environment.id);
    const preview = await actions.previewTargetAction(project.id, id);
    expect('preview' in preview && preview.preview.changes.map((change) => `${change.action} ${change.name}`)).toEqual(['add API_TOKEN', 'add LOG_LEVEL']);
    expect('preview' in preview && preview.preview.unmanaged.map((item) => item.name)).toEqual(['HANDMADE']);
    expect(remote.applied).toEqual([]);
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ ok: 'env.delivered' });
    expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ state: 'synced', waiting: [], drift: [] });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ ok: 'env.alreadyCurrent' });

    const entry = await prisma.envEntry.findFirstOrThrow({ where: { key: 'LOG_LEVEL' } });
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'debug', entry.id);
    expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ state: 'waiting', waiting: ['LOG_LEVEL'] });
    await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id });

    remote.values.set('LOG_LEVEL', { value: 'by hand', kind: 'variable' });
    await prisma.envTarget.update({ where: { id }, data: { checkedAt: new Date(0) } });
    const { watch } = await load();
    await watch.environmentTick();
    await prisma.envTarget.update({ where: { id }, data: { checkedAt: new Date(0) } });
    await watch.environmentTick();
    expect(sent.notices).toEqual([{ kind: 'environment.drift', params: expect.objectContaining({ names: 'LOG_LEVEL', count: 1 }) }]);
    expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ state: 'drift', drift: ['LOG_LEVEL'] });

    await actions.changeEnvironmentAction(project.id, environment.id, { op: 'delete', ids: [entry.id] });
    await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id });
    expect(remote.applied).toEqual([['set API_TOKEN', 'set LOG_LEVEL'], ['set LOG_LEVEL'], ['remove LOG_LEVEL']]);
    expect([...remote.values.keys()].sort()).toEqual(['API_TOKEN', 'HANDMADE']);
  });

  it('records a failed delivery, frees the target and refuses two at once', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'A', 'config', '1');
    const id = await target(project.id, environment.id);
    remote.fail = 'HTTP 502';
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ error: 'env.error.deliver' });
    expect(await prisma.envDelivery.findMany({ where: { targetId: id } })).toMatchObject([{ status: 'FAILED' }]);
    expect(await prisma.envTarget.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'failed', busyUntil: null });
    remote.fail = null;
    await prisma.envTarget.update({ where: { id }, data: { busyUntil: new Date(Date.now() + 60_000) } });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ error: 'env.error.busy' });
  });

  it('answers while a slow target is still working and shows the result on its card', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    const { requestTiming } = await import('@/services/environments/requests');
    const { watch } = await load();
    await save(project.id, environment.id, 'A', 'config', '1');
    const id = await target(project.id, environment.id);
    const patience = requestTiming.answerMs;
    const slow = async (end: () => void) => {
      let open = () => undefined as void;
      remote.gate = new Promise((resolve) => (open = resolve));
      requestTiming.answerMs = 30;
      expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ ok: 'env.delivering', names: [] });
      expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ busy: true });
      expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ error: 'env.error.busy' });
      end();
      open();
      await vi.waitFor(async () => expect((await screen(owner, project.id)).environments[0].targets[0].busy).toBe(false));
    };
    try {
      await slow(() => (remote.fail = 'HTTP 502'));
      expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ state: 'failed', error: 'env.error.deliver|HTTP 502' });
      await vi.waitFor(async () => expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'env.deliver.failed' } })).toBe(2));
      remote.fail = null;
      await slow(() => undefined);
      expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ state: 'synced', error: null });
      await vi.waitFor(async () => expect(await prisma.auditEvent.findFirst({ where: { projectId: project.id, kind: 'env.delivered' } })).toMatchObject({ detail: { names: ['A'], count: 1 } }));
    } finally {
      requestTiming.answerMs = patience;
      remote.gate = null;
      remote.fail = null;
    }
    const lost = await prisma.envDelivery.create({ data: { projectId: project.id, environmentId: environment.id, targetId: id, status: 'RUNNING', changes: [], startedAt: new Date(Date.now() - 20 * 60_000) } });
    await watch.environmentTick();
    expect(await prisma.envDelivery.findUniqueOrThrow({ where: { id: lost.id } })).toMatchObject({ status: 'FAILED', error: 'env.error.interrupted' });
  });

  it('brings values found at a target into the environment', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    remote.values.set('OLD_URL', { value: 'https://old.example.com', kind: 'variable' });
    remote.values.set('OLD_PASSWORD', { value: 'correct-horse-battery', kind: 'variable' });
    const id = await target(project.id, environment.id, { picked: [] });
    const found = await actions.foundValuesAction(project.id, id);
    expect('values' in found && found.values.map((item) => [item.name, item.type, item.known])).toEqual([['OLD_URL', 'config', false], ['OLD_PASSWORD', 'password', false]]);
    expect(JSON.stringify(found)).not.toContain('correct-horse');
    const adopt = { op: 'adopt' as const, targetId: id, picks: [{ name: 'OLD_URL', type: 'config' as const }, { name: 'OLD_PASSWORD', type: 'password' as const }, { name: 'MISSING', type: 'config' as const }] };
    signIn(await person('plain', 'DEVELOPER', { secrets: 'none' }));
    expect(await actions.changeEnvironmentAction(project.id, environment.id, adopt)).toMatchObject({ error: 'env.error.forbidden' });
    signIn(owner);
    expect(await actions.changeEnvironmentAction(project.id, environment.id, adopt)).toMatchObject({ ok: 'env.adopted', names: ['OLD_URL', 'OLD_PASSWORD'] });
    expect((await screen(owner, project.id)).environments[0].targets[0]).toMatchObject({ state: 'synced', picked: ['OLD_URL', 'OLD_PASSWORD'] });
    expect(await prisma.envEntry.count({ where: { environmentId: environment.id } })).toBe(2);
    expect(await actions.changeEnvironmentAction(project.id, environment.id, adopt)).toMatchObject({ ok: 'env.unchanged', names: [] });
  });

  it('takes over the values of a target in a protected environment only after an approval', async () => {
    const { prisma, actions, project, owner, environment } = await setup({ protected: true });
    remote.values.set('OLD_PASSWORD', { value: 'correct-horse-battery', kind: 'variable' });
    const id = await target(project.id, environment.id);
    signIn(await person('admin', 'ADMIN'));
    const asked = await actions.changeEnvironmentAction(project.id, environment.id, { op: 'adopt', targetId: id, picks: [{ name: 'OLD_PASSWORD', type: 'password' }] });
    expect(asked).toHaveProperty('requested');
    expect(await prisma.envEntry.count({ where: { environmentId: environment.id } })).toBe(0);
    signIn(owner);
    const [request] = (await screen(owner, project.id)).requests;
    expect(request).toMatchObject({ decidable: true, summary: { op: 'adopt', names: ['OLD_PASSWORD'], target: 'GitHub', secrets: true } });
    expect(await actions.decideRequestAction(project.id, request.id, true, '')).toEqual({ ok: 'env.request.applied' });
    expect(await prisma.envEntry.findFirstOrThrow({ where: { environmentId: environment.id } })).toMatchObject({ key: 'OLD_PASSWORD', kind: 'secret', version: 1, changedBy: 'admin' });
  });

  it('shows the one who approves what an import or a copy would bring, without its secrets', async () => {
    const { prisma, actions, project, owner, environment } = await setup({ protected: true });
    await actions.saveEnvironmentAction(project.id, null, { name: 'Test', stage: 'staging' });
    const other = await prisma.appEnvironment.findFirstOrThrow({ where: { projectId: project.id, key: 'test' } });
    await save(project.id, other.id, 'LOG_LEVEL', 'config', 'debug');
    await save(project.id, other.id, 'API_TOKEN', 'token', 'token-of-the-test');
    await actions.changeEnvironmentAction(project.id, environment.id, { op: 'save', id: null, input: { key: 'LOG_LEVEL', type: 'config', value: 'info' } }, { direct: true, note: 'ilk kurulum' });
    signIn(await person('admin', 'ADMIN'));
    const entries = [{ key: 'LOG_LEVEL', type: 'config' as const, value: 'warn' }, { key: 'APP_NAME', type: 'config' as const, value: 'x'.repeat(400) }, { key: 'SMTP_PASSWORD', type: 'password' as const, value: 'imported-password' }];
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'import', input: { entries, overwrite: true } })).toHaveProperty('requested');
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'copy', input: { from: other.id, keys: ['API_TOKEN', 'LOG_LEVEL'] } })).toHaveProperty('requested');
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'copy', input: { from: other.id, keys: ['API_TOKEN', 'LOG_LEVEL'], secrets: true, overwrite: true } })).toHaveProperty('requested');
    signIn(owner);
    const shown = async () => (await screen(owner, project.id)).requests.map((request) => request.summary);
    const summaries = await shown();
    expect(summaries.find((summary) => summary.op === 'import')).toMatchObject({ settings: [{ name: 'LOG_LEVEL', value: 'warn' }, { name: 'APP_NAME', value: `${'x'.repeat(300)}…` }], facts: ['overwrites'] });
    expect(summaries.filter((summary) => summary.op === 'copy')).toEqual(expect.arrayContaining([expect.objectContaining({ from: 'Test', settings: [{ name: 'LOG_LEVEL', value: 'debug' }], facts: ['secretNames'] }), expect.objectContaining({ facts: ['overwrites', 'secretValues'] })]));
    expect(JSON.stringify(await prisma.envRequest.findMany({ select: { summary: true, payload: true } }))).not.toMatch(/imported-password|token-of-the-test/);
    const imported = (await screen(owner, project.id)).requests.find((request) => request.summary.op === 'import');
    expect(await actions.decideRequestAction(project.id, imported?.id ?? '', true, '')).toEqual({ ok: 'env.request.applied' });
    expect((await shown()).find((summary) => summary.op === 'import')).toMatchObject({ names: ['LOG_LEVEL', 'APP_NAME', 'SMTP_PASSWORD'], settings: [] });
  });

  it('sends changes of a protected environment to a second person', async () => {
    const { prisma, actions, project, owner, environment } = await setup({ protected: true });
    const admin = await person('admin', 'ADMIN');
    signIn(admin);
    const asked = await actions.changeEnvironmentAction(project.id, environment.id, { op: 'save', id: null, input: { key: 'API_TOKEN', type: 'token', value: 'waiting-secret-value' } }, { note: 'yeni sağlayıcı' });
    expect(asked).toHaveProperty('requested');
    const request = await prisma.envRequest.findFirstOrThrow({ where: { environmentId: environment.id } });
    expect(request.payload).not.toContain('waiting-secret-value');
    expect(await prisma.envEntry.count({ where: { environmentId: environment.id } })).toBe(0);
    expect(sent.notices).toMatchObject([{ kind: 'environment.approval' }]);
    expect(await actions.decideRequestAction(project.id, request.id, true, '')).toMatchObject({ error: 'env.request.error.self' });
    signIn(owner);
    expect((await screen(owner, project.id)).requests).toMatchObject([{ status: 'OPEN', decidable: true, mine: false, summary: { names: ['API_TOKEN'] } }]);
    expect(await actions.decideRequestAction(project.id, request.id, true, 'tamam')).toEqual({ ok: 'env.request.applied' });
    expect(await prisma.envRequest.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({ status: 'APPLIED', payload: null, decidedBy: 'owner' });
    expect(await prisma.envEntry.findFirstOrThrow({ where: { environmentId: environment.id } })).toMatchObject({ version: 1, changedBy: 'admin' });
    expect(await actions.decideRequestAction(project.id, request.id, true, '')).toMatchObject({ error: 'env.request.error.closed' });
  });

  it('lets the owner act at once with a reason, and only the owner', async () => {
    const { prisma, actions, project, owner, environment } = await setup({ protected: true });
    const change = { op: 'save' as const, id: null, input: { key: 'A', type: 'config' as const, value: '1' } };
    expect(await actions.changeEnvironmentAction(project.id, environment.id, change, { direct: true })).toMatchObject({ error: 'env.error.reason' });
    const admin = await person('admin', 'ADMIN');
    signIn(admin);
    expect(await actions.changeEnvironmentAction(project.id, environment.id, change, { direct: true, note: 'acil' })).toHaveProperty('requested');
    signIn(owner);
    expect(await actions.changeEnvironmentAction(project.id, environment.id, change, { direct: true, note: 'kesinti var' })).toMatchObject({ ok: 'form.saved' });
    expect(await prisma.auditEvent.findFirst({ where: { projectId: project.id, kind: 'env.bypassed' } })).toMatchObject({ detail: { reason: 'kesinti var' } });
  });

  it('checks every step against the areas of the person', async () => {
    const { actions, project, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'value-of-token-1');
    const id = await target(project.id, environment.id);
    const plain = await person('plain', 'DEVELOPER', { secrets: 'none' });
    signIn(plain);
    expect(await save(project.id, environment.id, 'A', 'config', '1')).toMatchObject({ ok: 'form.saved' });
    expect(await save(project.id, environment.id, 'B', 'token', '1')).toMatchObject({ error: 'env.error.forbidden' });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ error: 'env.error.forbidden' });
    await expect(actions.createEnvTokenAction(project.id, environment.id, { name: 'x' })).rejects.toThrow('forbidden');
    const dev = await person('dev', 'DEVELOPER');
    signIn(dev);
    expect(await save(project.id, environment.id, 'B', 'token', 'dev-token-value')).toMatchObject({ ok: 'form.saved' });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id })).toMatchObject({ ok: 'env.delivered' });
    await expect(actions.saveEnvTargetAction(project.id, environment.id, null, { kind: 'docker', name: 'x', config: {} })).rejects.toThrow('forbidden');
    signIn(await person('viewer', 'VIEWER'));
    await expect(save(project.id, environment.id, 'C', 'config', '1')).rejects.toThrow('forbidden');
  });

  it('hands values to a server that holds a token, within its limits', async () => {
    const { prisma, actions, project, environment } = await setup();
    const { route } = await load();
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'info');
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'pulled value #1');
    const made = await actions.createEnvTokenAction(project.id, environment.id, { name: 'web-1', networks: ['10.1.0.0/16'], expiresInDays: 30 });
    const token = 'token' in made ? made.token : '';
    expect(token).toMatch(/^wze_/);
    expect(JSON.stringify(await prisma.envToken.findMany())).not.toContain(token);
    const pull = (over: Record<string, string> = {}, query = '') => route.GET(new Request(`http://wizmoni.test/api/env/pull${query}`, { headers: { authorization: `Bearer ${token}`, 'x-real-ip': '10.1.2.3', ...over } }));
    const first = await pull();
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(await first.text()).toBe("API_TOKEN='pulled value #1'\nLOG_LEVEL=info\n");
    expect((await pull({ 'if-none-match': first.headers.get('etag') ?? '' })).status).toBe(304);
    expect(await (await pull({}, '?format=json')).json()).toEqual({ API_TOKEN: 'pulled value #1', LOG_LEVEL: 'info' });
    expect((await pull({}, '?format=yaml')).status).toBe(400);
    expect((await pull({ 'x-real-ip': '192.168.1.1' })).status).toBe(403);
    expect((await pull({ authorization: 'Bearer wze_wrong' })).status).toBe(401);
    const { askPull } = await import('@/features/environments/pull-check');
    expect(await askPull('http://wizmoni.test/api/env/pull', async (address) => route.GET(new Request(String(address))))).toEqual({ state: 'ok' });
    const row = await prisma.envToken.findFirstOrThrow();
    await prisma.envToken.update({ where: { id: row.id }, data: { expiresAt: new Date(0) } });
    expect((await pull()).status).toBe(401);
    await prisma.envToken.update({ where: { id: row.id }, data: { expiresAt: null, keys: ['LOG_LEVEL'] } });
    expect(await (await pull()).text()).toBe('LOG_LEVEL=info\n');
    expect(await actions.revokeEnvTokenAction(project.id, row.id)).toEqual({ ok: 'env.token.revoked' });
    expect((await pull()).status).toBe(401);
    const events = JSON.stringify(await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { startsWith: 'env.pull' } } }));
    expect(events).toContain('env.pull.refused');
    expect(events).not.toContain('pulled value');
  });

  it('shows a secret only when the environment allows it and the password is right', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    const { hashPassword } = await load();
    await prisma.user.update({ where: { id: owner.id }, data: { passwordHash: await hashPassword('doğru-şifre-123') } });
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'visible-once');
    const entry = await prisma.envEntry.findFirstOrThrow({ where: { key: 'API_TOKEN' } });
    expect(await actions.revealValueAction(project.id, environment.id, entry.id, null, 'doğru-şifre-123')).toMatchObject({ error: 'env.reveal.error.off' });
    await prisma.appEnvironment.update({ where: { id: environment.id }, data: { revealable: true } });
    expect(await actions.revealValueAction(project.id, environment.id, entry.id, null, 'doğru-şifre-123')).toEqual({ value: 'visible-once' });
    for (let attempt = 0; attempt < 5; attempt += 1) expect(await actions.revealValueAction(project.id, environment.id, entry.id, null, 'yanlış')).toMatchObject({ error: 'env.reveal.error.password' });
    expect(await actions.revealValueAction(project.id, environment.id, entry.id, null, 'doğru-şifre-123')).toMatchObject({ error: 'env.reveal.error.wait' });
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { in: ['env.revealed', 'env.reveal.refused'] } } });
    expect(events).toHaveLength(6);
    expect(JSON.stringify(events)).not.toContain('visible-once');
  });

  it('keeps secrets in Vault, follows changes made there and moves them back', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'built-in-value');
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'info');
    const config = { address: vaultUrl, mount: 'secret', path: 'apps/shop', auth: 'approle' as const, roleId: 'role-1' };
    expect(await actions.saveStoreAction(project.id, null, { kind: 'vault', name: 'Vault', config, secret: 'wrong' })).toMatchObject({ error: 'env.store.error.check' });
    expect(await prisma.secretStore.count({ where: { projectId: project.id } })).toBe(0);
    expect(await actions.saveStoreAction(project.id, null, { kind: 'vault', name: 'Vault', config, secret: 'approle-secret' })).toEqual({ ok: 'env.store.saved' });
    const store = await prisma.secretStore.findFirstOrThrow({ where: { projectId: project.id } });
    expect(store.secret).not.toContain('approle-secret');
    expect(await actions.saveEnvironmentAction(project.id, environment.id, { name: 'Üretim', stage: 'production', storeId: store.id })).toMatchObject({ moved: 1 });
    const path = '/v1/secret/data/apps/shop/uretim';
    expect(vault.documents.get(path)?.at(-1)?.data).toEqual({ API_TOKEN: 'built-in-value' });
    const entry = await prisma.envEntry.findFirstOrThrow({ where: { key: 'API_TOKEN' } });
    expect(await prisma.envVersion.findFirstOrThrow({ where: { entryId: entry.id, version: entry.version } })).toMatchObject({ value: null, storeId: store.id, reference: 'uretim@1' });

    vault.documents.get(path)?.push({ version: 2, data: { API_TOKEN: 'rotated-in-vault', OTHER: 'kept' } });
    const id = await target(project.id, environment.id);
    await actions.changeEnvironmentAction(project.id, environment.id, { op: 'deliver', targetId: id });
    expect(remote.values.get('API_TOKEN')?.value).toBe('rotated-in-vault');
    expect(await prisma.envEntry.findFirstOrThrow({ where: { key: 'API_TOKEN' } })).toMatchObject({ version: entry.version + 1, changedBy: 'Vault' });
    expect((await screen(owner, project.id)).environments[0].targets[0].state).toBe('synced');

    await save(project.id, environment.id, 'API_TOKEN', 'token', 'written-by-wizmoni', entry.id);
    expect(vault.documents.get(path)?.at(-1)?.data).toEqual({ API_TOKEN: 'written-by-wizmoni', OTHER: 'kept' });
    expect(await actions.deleteStoreAction(project.id, store.id)).toMatchObject({ error: 'env.store.error.used' });
    await actions.saveEnvironmentAction(project.id, environment.id, { name: 'Üretim', stage: 'production', storeId: null });
    expect(await actions.deleteStoreAction(project.id, store.id)).toEqual({ ok: 'env.store.deleted' });
    const back = await prisma.envEntry.findFirstOrThrow({ where: { key: 'API_TOKEN' } });
    const { currentValues } = await import('@/services/environments/values');
    expect((await currentValues({ ...environment, storeId: null, store: null }, [back]))[0].value).toBe('written-by-wizmoni');
    expect(vault.logins).toBeLessThanOrEqual(6);
  });

  it('keeps environment names unique inside a project', async () => {
    const { prisma, actions, project, environment } = await setup();
    expect(await actions.saveEnvironmentAction(project.id, null, { name: ' üretim ', stage: 'staging' })).toEqual({ error: 'env.error.nameTaken' });
    expect(await actions.saveEnvironmentAction(project.id, null, { name: 'Test', stage: 'staging' })).toMatchObject({ ok: 'env.created', key: 'test' });
    const other = await prisma.appEnvironment.findFirstOrThrow({ where: { projectId: project.id, key: 'test' } });
    expect(await actions.saveEnvironmentAction(project.id, other.id, { name: 'Üretim', stage: 'staging' })).toEqual({ error: 'env.error.nameTaken' });
    expect(await actions.saveEnvironmentAction(project.id, other.id, { name: 'TEST', stage: 'staging' })).toMatchObject({ ok: 'form.saved' });
    const together = await Promise.all(['QA', 'QA'].map((name) => actions.saveEnvironmentAction(project.id, null, { name, stage: 'staging' })));
    expect(together.map((item) => ('error' in item ? item.error : item.ok)).sort()).toEqual(['env.created', 'env.error.nameTaken']);
    expect((await prisma.appEnvironment.findMany({ where: { projectId: project.id }, orderBy: { name: 'asc' } })).map((row) => row.key).sort()).toEqual([environment.key, 'qa', 'test'].sort());
  });

  it('imports a file, leaving existing values alone unless told otherwise, and removes everything with the project', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'A', 'config', 'old');
    const entries = [{ key: 'A', type: 'config' as const, value: 'new' }, { key: 'B', type: 'token' as const, value: 'b-secret-value' }];
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'import', input: { entries } })).toMatchObject({ detail: { created: 1, changed: 0, kept: 1 } });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'import', input: { entries, overwrite: true } })).toMatchObject({ detail: { created: 0, changed: 1, kept: 0 } });
    expect(await actions.deleteEnvironmentAction(project.id, environment.id, 'yanlış ad')).toMatchObject({ error: 'env.error.confirmName' });
    await prisma.project.delete({ where: { id: project.id } });
    expect(await prisma.envEntry.count({ where: { projectId: project.id } })).toBe(0);
  });

  const valueOf = async (environmentId: string, key: string) => {
    const { prisma } = await load();
    const { currentValues } = await import('@/services/environments/values');
    const environment = await prisma.appEnvironment.findUniqueOrThrow({ where: { id: environmentId }, include: { store: true } });
    const entry = await prisma.envEntry.findFirstOrThrow({ where: { environmentId, key } });
    return { entry, value: (await currentValues(environment, [entry]))[0]?.value ?? null };
  };

  it('gives an imported value the kind that was chosen for it and forgets its plain past', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'API_KEY', 'config', 'plain-and-visible');
    await save(project.id, environment.id, 'REGION', 'config', 'europe-west1');
    const entries = [{ key: 'API_KEY', type: 'token' as const, value: 'replaced-secret-value' }, { key: 'REGION', type: 'config' as const, value: 'europe-west1' }];
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'import', input: { entries } })).toMatchObject({ ok: 'env.unchanged', names: [] });
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'import', input: { entries, overwrite: true } })).toMatchObject({ ok: 'env.imported', names: ['API_KEY'] });
    const { entry, value } = await valueOf(environment.id, 'API_KEY');
    expect(entry).toMatchObject({ kind: 'secret', type: 'token', version: 2 });
    expect(value).toBe('replaced-secret-value');
    expect(await prisma.envVersion.findMany({ where: { entryId: entry.id, version: 1 } })).toMatchObject([{ value: null }]);
  });

  it('reads the hints again when only the type of a value changes', async () => {
    const { project, environment } = await setup();
    await save(project.id, environment.id, 'MAIN_DB', 'token', 'postgres://app:pw-of-the-app@db.internal/orders');
    const { entry } = await valueOf(environment.id, 'MAIN_DB');
    expect(entry.facts).not.toMatchObject({ hint: 'postgres · db.internal/orders' });
    expect(await save(project.id, environment.id, 'MAIN_DB', 'connection', null, entry.id)).toMatchObject({ ok: 'form.saved' });
    expect((await valueOf(environment.id, 'MAIN_DB')).entry).toMatchObject({ version: 1, type: 'connection', facts: { hint: 'postgres · db.internal/orders' } });
  });

  it('lets nobody touch secrets through an import, a copy or a mixed deletion without the right to them', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'value-of-the-owner');
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'info');
    const made = await actions.saveEnvironmentAction(project.id, null, { name: 'Test', stage: 'staging' });
    expect(made).toMatchObject({ key: 'test' });
    const test = await prisma.appEnvironment.findFirstOrThrow({ where: { key: 'test', projectId: project.id } });
    const ids = (await prisma.envEntry.findMany({ where: { environmentId: environment.id } })).map((entry) => entry.id);
    const forbidden = async (change: Parameters<typeof actions.changeEnvironmentAction>[2], environmentId = environment.id) => expect(await actions.changeEnvironmentAction(project.id, environmentId, change)).toEqual({ error: 'env.error.forbidden' });

    signIn(await person('plain', 'DEVELOPER', { secrets: 'none' }));
    await forbidden({ op: 'import', input: { overwrite: true, entries: [{ key: 'API_TOKEN', type: 'config', value: 'taken-over' }] } });
    await forbidden({ op: 'copy', input: { from: environment.id, keys: ['API_TOKEN', 'LOG_LEVEL'] } }, test.id);
    await forbidden({ op: 'delete', ids });
    expect(await actions.changeEnvironmentAction(project.id, test.id, { op: 'copy', input: { from: environment.id, keys: ['LOG_LEVEL'] } })).toMatchObject({ ok: 'env.copied', names: ['LOG_LEVEL'] });

    signIn(await person('keeper', 'ADMIN', { environments: 'view' }));
    await forbidden({ op: 'delete', ids });
    await forbidden({ op: 'import', input: { overwrite: true, entries: [{ key: 'LOG_LEVEL', type: 'token', value: 'now-a-secret' }] } });

    signIn(owner);
    expect((await valueOf(environment.id, 'API_TOKEN')).value).toBe('value-of-the-owner');
    expect(await actions.changeEnvironmentAction(project.id, environment.id, { op: 'delete', ids })).toMatchObject({ ok: 'env.valuesDeleted', names: ['API_TOKEN', 'LOG_LEVEL'] });
  });

  it('starts an environment from another one: settings with their values, secrets as names that wait', async () => {
    const { prisma, actions, project, owner, environment } = await setup();
    const { route } = await load();
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'info');
    await actions.changeEnvironmentAction(project.id, environment.id, { op: 'save', id: null, input: { key: 'API_TOKEN', type: 'token', value: 'production-token', note: 'Ödeme sağlayıcısı', rotateDays: 90 } });
    expect(await actions.saveEnvironmentAction(project.id, null, { name: 'Test', stage: 'staging' }, { from: environment.id })).toEqual({ ok: 'env.created', key: 'test', copied: 1, waiting: 1 });
    const test = await prisma.appEnvironment.findFirstOrThrow({ where: { key: 'test', projectId: project.id } });
    const shown = async () => (await screen(owner, project.id)).environments.find((item) => item.key === 'test');
    expect((await shown())?.entries).toMatchObject([
      { key: 'API_TOKEN', kind: 'secret', version: 0, note: 'Ödeme sağlayıcısı', rotateDays: 90, warnings: [], age: 'fresh', twins: [] },
      { key: 'LOG_LEVEL', value: 'info', version: 1, twins: ['Üretim'] },
    ]);

    const id = await target(project.id, test.id);
    const preview = await actions.previewTargetAction(project.id, id);
    expect(preview).toMatchObject({ preview: { empty: ['API_TOKEN'], changes: [{ name: 'LOG_LEVEL', action: 'add' }] } });
    await actions.changeEnvironmentAction(project.id, test.id, { op: 'deliver', targetId: id });
    expect(remote.applied).toEqual([['set LOG_LEVEL']]);
    const key = await actions.createEnvTokenAction(project.id, test.id, { name: 'web-1' });
    const pulled = await route.GET(new Request('http://wizmoni.test/api/env/pull', { headers: { authorization: `Bearer ${'token' in key ? key.token : ''}` } }));
    expect(await pulled.text()).toBe('LOG_LEVEL=info\n');

    const waiting = (await shown())?.entries.find((entry) => entry.version === 0);
    expect(await save(project.id, test.id, 'API_TOKEN', 'token', 'token-of-the-test', waiting?.id ?? null)).toMatchObject({ ok: 'form.saved', detail: { version: 1 } });
    const copy = (over: { overwrite?: boolean; secrets?: boolean }) => actions.changeEnvironmentAction(project.id, test.id, { op: 'copy', input: { from: environment.id, keys: ['API_TOKEN', 'LOG_LEVEL'], ...over } });
    expect(await copy({})).toMatchObject({ ok: 'env.unchanged' });
    expect(await copy({ overwrite: true })).toMatchObject({ ok: 'env.unchanged' });
    expect((await valueOf(test.id, 'API_TOKEN')).value).toBe('token-of-the-test');
    expect(await copy({ overwrite: true, secrets: true })).toMatchObject({ ok: 'env.copied', names: ['API_TOKEN'] });
    expect((await valueOf(test.id, 'API_TOKEN')).value).toBe('production-token');
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: 'env.values.copy' } });
    expect(events[0]).toMatchObject({ detail: { environment: 'Test', from: 'Üretim' } });
    expect(JSON.stringify(events)).not.toMatch(/production-token|token-of-the-test/);
  });

  it('keeps the secrets of a protected environment where they are for those who cannot lift the protection', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'production-token');
    await prisma.appEnvironment.update({ where: { id: environment.id }, data: { protected: true } });
    expect(await actions.saveEnvironmentAction(project.id, null, { name: 'Test', stage: 'staging' })).toMatchObject({ key: 'test' });
    const test = await prisma.appEnvironment.findFirstOrThrow({ where: { key: 'test', projectId: project.id } });
    const copy = (secrets: boolean) => actions.changeEnvironmentAction(project.id, test.id, { op: 'copy', input: { from: environment.id, keys: ['API_TOKEN'], secrets } });
    signIn(await person('dev', 'DEVELOPER'));
    expect(await copy(true)).toEqual({ error: 'env.error.forbidden' });
    expect(await copy(false)).toMatchObject({ ok: 'env.copied' });
    expect((await valueOf(test.id, 'API_TOKEN')).value).toBeNull();
    signIn(await person('lead', 'ADMIN', { secrets: 'operate' }));
    expect(await actions.saveEnvironmentAction(project.id, null, { name: 'QA', stage: 'staging' }, { from: environment.id, secrets: true })).toEqual({ error: 'env.error.forbidden' });
    expect(await prisma.appEnvironment.count({ where: { projectId: project.id } })).toBe(2);
    signIn(await person('admin', 'ADMIN'));
    expect(await copy(true)).toMatchObject({ ok: 'env.copied' });
    expect((await valueOf(test.id, 'API_TOKEN')).value).toBe('production-token');
    expect(await actions.changeEnvironmentAction(project.id, test.id, { op: 'copy', input: { from: test.id, keys: ['API_TOKEN'] } })).toEqual({ error: 'env.error.missing' });
    expect(await actions.changeEnvironmentAction(project.id, test.id, { op: 'copy', input: { from: environment.id, keys: ['NOT_THERE'] } })).toEqual({ error: 'env.error.importEmpty' });
  });

  it('creates the environment even when the values of the other one cannot be read, and leaves no half of them behind', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'kept-in-vault');
    await save(project.id, environment.id, 'LOG_LEVEL', 'config', 'info');
    await actions.saveStoreAction(project.id, null, { kind: 'vault', name: 'Vault', config: { address: vaultUrl, mount: 'secret', path: 'apps/shop', auth: 'approle', roleId: 'role-1' }, secret: 'approle-secret' });
    const store = await prisma.secretStore.findFirstOrThrow({ where: { projectId: project.id } });
    await actions.saveEnvironmentAction(project.id, environment.id, { name: 'Üretim', stage: 'production', storeId: store.id });
    vault.documents.clear();
    const made = await actions.saveEnvironmentAction(project.id, null, { name: 'Test', stage: 'staging' }, { from: environment.id, secrets: true });
    expect(made).toMatchObject({ ok: 'env.created', key: 'test', copyFailure: { error: expect.stringMatching(/^env\./) } });
    const test = await prisma.appEnvironment.findFirstOrThrow({ where: { key: 'test', projectId: project.id } });
    expect(await prisma.envEntry.count({ where: { environmentId: test.id } })).toBe(0);
  });

  it('deletes a project whose secrets are kept in a store of its own', async () => {
    const { prisma, actions, project, environment } = await setup();
    await save(project.id, environment.id, 'API_TOKEN', 'token', 'kept-in-vault');
    await actions.saveStoreAction(project.id, null, { kind: 'vault', name: 'Vault', config: { address: vaultUrl, mount: 'secret', path: 'apps/shop', auth: 'approle', roleId: 'role-1' }, secret: 'approle-secret' });
    const store = await prisma.secretStore.findFirstOrThrow({ where: { projectId: project.id } });
    await actions.saveEnvironmentAction(project.id, environment.id, { name: 'Üretim', stage: 'production', storeId: store.id });
    expect(await prisma.envVersion.count({ where: { storeId: store.id } })).toBeGreaterThan(0);
    const { deleteProject } = await import('@/services/projects/repo');
    await deleteProject(project.id);
    expect(await prisma.project.count({ where: { id: project.id } })).toBe(0);
    expect(await prisma.secretStore.count({ where: { id: store.id } })).toBe(0);
    expect(await prisma.envVersion.count({ where: { storeId: store.id } })).toBe(0);
  });
});
