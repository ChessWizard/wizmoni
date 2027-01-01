import type { SecretStore } from '@prisma/client';
import type { GcpStoreConfig, VaultStoreConfig } from '@/core/environments/model';
import { awsStoreSchema, azureStoreSchema, gcpStoreSchema, vaultStoreSchema } from '@/core/environments/model';
import { decryptSecret } from '@/services/auth/crypto';
import { pool } from '@/services/delivery/providers/http';
import { GcpError, gcpFetch } from '@/services/gcp/auth';
import { HttpError, httpJson } from '@/services/net/http';
import { awsStore, azureStore } from './cloud-stores';
import { EnvError } from './errors';

export interface StoredRef {
  value: string;
  reference: string;
}

export interface StoreClient {
  check(): Promise<void>;
  read(environment: string, keys: readonly string[]): Promise<Map<string, StoredRef>>;
  write(environment: string, pairs: readonly { key: string; value: string }[]): Promise<Map<string, string>>;
  readAt(reference: string, key: string): Promise<string | null>;
  retire(reference: string): Promise<boolean>;
  remove(environment: string, keys: readonly string[]): Promise<void>;
}

const SECRET_MANAGER = 'https://secretmanager.googleapis.com/v1';

export function secretId(prefix: string, environment: string, key: string): string {
  return `${prefix}${environment}-${key}`;
}

export function gcpStore(credentialId: string | null, config: GcpStoreConfig): StoreClient {
  const call = <T,>(path: string, init: { method?: string; body?: unknown } = {}) => gcpFetch<T>(credentialId, `${SECRET_MANAGER}/${path}`, { ...init, quotaProject: config.project });
  const nameOf = (environment: string, key: string) => `projects/${config.project}/secrets/${secretId(config.prefix, environment, key)}`;
  const own = (name: string) => name.replace(/^projects\/[^/]+/, `projects/${config.project}`);
  const access = async (name: string): Promise<StoredRef | null> => {
    try {
      const reply = await call<{ name: string; payload?: { data?: string } }>(`${name}:access`);
      return { value: Buffer.from(reply.payload?.data ?? '', 'base64').toString('utf8'), reference: own(reply.name) };
    } catch (error) {
      if (error instanceof GcpError && (error.status === 404 || error.status === 400)) return null;
      throw error;
    }
  };
  const create = (environment: string, key: string) =>
    call(`projects/${config.project}/secrets?secretId=${encodeURIComponent(secretId(config.prefix, environment, key))}`, {
      method: 'POST',
      body: {
        replication: config.locations.length ? { userManaged: { replicas: config.locations.map((location) => ({ location })) } } : { automatic: {} },
        labels: { 'managed-by': 'wizmoni', environment },
      },
    });
  return {
    async check() {
      await call(`projects/${config.project}/secrets?pageSize=1`);
    },
    async read(environment, keys) {
      const found = await pool(keys, 6, (key) => access(`${nameOf(environment, key)}/versions/latest`));
      return new Map(keys.flatMap((key, index) => (found[index] ? [[key, found[index]] as const] : [])));
    },
    async write(environment, pairs) {
      const references = await pool(pairs, 4, async (pair) => {
        const add = () => call<{ name: string }>(`${nameOf(environment, pair.key)}:addVersion`, { method: 'POST', body: { payload: { data: Buffer.from(pair.value, 'utf8').toString('base64') } } });
        try {
          return own((await add()).name);
        } catch (error) {
          if (!(error instanceof GcpError) || error.status !== 404) throw error;
          await create(environment, pair.key);
          return own((await add()).name);
        }
      });
      return new Map(pairs.map((pair, index) => [pair.key, references[index]]));
    },
    async readAt(reference) {
      return (await access(reference))?.value ?? null;
    },
    async retire(reference) {
      await call(`${reference}:destroy`, { method: 'POST', body: {} });
      return true;
    },
    async remove(environment, keys) {
      await pool(keys, 4, async (key) => {
        try {
          await call(nameOf(environment, key), { method: 'DELETE' });
        } catch (error) {
          if (!(error instanceof GcpError) || error.status !== 404) throw error;
        }
      });
    },
  };
}

interface VaultDocument {
  data: Record<string, unknown>;
  version: number;
}

const vaultTokens = new Map<string, { token: string; until: number }>();

export function forgetVaultToken(storeId: string): void {
  vaultTokens.delete(storeId);
}

export function vaultStore(storeId: string, config: VaultStoreConfig, secret: string): StoreClient {
  const base = `${config.address.replace(/\/+$/, '')}/v1`;
  const mount = config.mount.replace(/^\/+|\/+$/g, '');
  const root = config.path.replace(/^\/+|\/+$/g, '');
  const tls = config.ca ? { ca: config.ca } : undefined;
  const shared: Record<string, string> = config.namespace ? { 'x-vault-namespace': config.namespace } : {};
  const token = async (): Promise<string> => {
    if (config.auth === 'token') return secret;
    const cached = vaultTokens.get(storeId);
    if (cached && cached.until > Date.now()) return cached.token;
    const reply = await httpJson<{ auth?: { client_token?: string; lease_duration?: number } }>(`${base}/auth/approle/login`, { method: 'POST', headers: { ...shared, 'content-type': 'application/json' }, body: JSON.stringify({ role_id: config.roleId, secret_id: secret }), tls });
    const value = reply.auth?.client_token;
    if (!value) throw new EnvError('env.store.error.login');
    vaultTokens.set(storeId, { token: value, until: Date.now() + Math.max(5, Math.min(600, (reply.auth?.lease_duration ?? 60) - 30)) * 1000 });
    return value;
  };
  const call = async <T,>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> =>
    httpJson<T>(`${base}/${path}`, { method: init.method ?? 'GET', headers: { ...shared, 'x-vault-token': await token(), ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) }, body: init.body === undefined ? undefined : JSON.stringify(init.body), tls });
  const documentOf = async (environment: string, version?: number): Promise<VaultDocument> => {
    try {
      const reply = await call<{ data?: { data?: Record<string, unknown> | null; metadata?: { version?: number } } }>(`${mount}/data/${root}/${environment}${version ? `?version=${version}` : ''}`);
      return { data: reply.data?.data ?? {}, version: reply.data?.metadata?.version ?? 0 };
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
      const left = JSON.parse(error.body || '{}') as { data?: { metadata?: { version?: number } } | null };
      return { data: {}, version: left.data?.metadata?.version ?? 0 };
    }
  };
  const save = async (environment: string, change: (data: Record<string, unknown>) => Record<string, unknown>): Promise<number> => {
    for (let attempt = 0; ; attempt += 1) {
      const current = await documentOf(environment);
      try {
        const reply = await call<{ data?: { version?: number } }>(`${mount}/data/${root}/${environment}`, { method: 'POST', body: { options: { cas: current.version }, data: change(current.data) } });
        return reply.data?.version ?? current.version + 1;
      } catch (error) {
        if (attempt >= 2 || !(error instanceof HttpError) || error.status !== 400 || !/check-and-set/i.test(error.message)) throw error;
      }
    }
  };
  const referenceOf = (environment: string, version: number) => `${environment}@${version}`;
  const textOf = (value: unknown): string | null => (value === undefined || value === null ? null : typeof value === 'string' ? value : JSON.stringify(value));
  return {
    async check() {
      await call('auth/token/lookup-self');
    },
    async read(environment, keys) {
      const document = await documentOf(environment);
      return new Map(keys.flatMap((key) => {
        const value = textOf(document.data[key]);
        return value === null ? [] : [[key, { value, reference: referenceOf(environment, document.version) }] as const];
      }));
    },
    async write(environment, pairs) {
      const version = await save(environment, (data) => ({ ...data, ...Object.fromEntries(pairs.map((pair) => [pair.key, pair.value])) }));
      return new Map(pairs.map((pair) => [pair.key, referenceOf(environment, version)]));
    },
    async readAt(reference, key) {
      const at = reference.lastIndexOf('@');
      const document = await documentOf(reference.slice(0, at), Number(reference.slice(at + 1)));
      return textOf(document.data[key]);
    },
    async retire() {
      return false;
    },
    async remove(environment, keys) {
      const gone = new Set(keys);
      await save(environment, (data) => Object.fromEntries(Object.entries(data).filter(([key]) => !gone.has(key))));
    },
  };
}

export function storeClient(store: Pick<SecretStore, 'id' | 'kind' | 'config' | 'secret' | 'credentialId'>): StoreClient {
  if (store.kind === 'gcp') return gcpStore(store.credentialId, gcpStoreSchema.parse(store.config));
  if (store.kind === 'aws') return awsStore(store.credentialId, awsStoreSchema.parse(store.config));
  if (store.kind === 'azure') return azureStore(store.credentialId, azureStoreSchema.parse(store.config));
  const secret = decryptSecret(store.secret);
  if (!secret) throw new EnvError('env.store.error.secret');
  return vaultStore(store.id, vaultStoreSchema.parse(store.config), secret);
}
