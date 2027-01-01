import { randomUUID } from 'node:crypto';
import { vaultSecretName } from '@/core/environments/clouds';
import type { AwsStoreConfig, AzureStoreConfig } from '@/core/environments/model';
import { byteLength } from '@/core/environments/model';
import { AZURE_API } from '@/core/azure/places';
import { AwsError } from '@/services/aws/send';
import type { AwsPlace } from '@/services/aws/client';
import { awsJson } from '@/services/aws/client';
import { azureAccess } from '@/services/azure/auth';
import { AzureError, azureSend } from '@/services/azure/client';
import { pool } from '@/services/delivery/providers/http';
import type { StoreClient, StoredRef } from './stores';

const RECOVERY_DAYS = 30;
const PARAMETERS = 10;
const STANDARD_BYTES = 4096;

const refusedAs = (error: unknown, ...codes: string[]): boolean => error instanceof AwsError && codes.includes(error.code);
const parts = <T,>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

interface SecretValue {
  ARN?: string;
  VersionId?: string;
  SecretString?: string;
}

function secretsManager(place: AwsPlace, config: AwsStoreConfig): StoreClient {
  const nameOf = (environment: string, key: string) => `${config.prefix}${environment}/${key}`;
  const referenceOf = (found: SecretValue) => `${found.ARN}:::${found.VersionId}`;
  const access = async (body: { SecretId: string; VersionId?: string }): Promise<StoredRef | null> => {
    try {
      const found = await awsJson<SecretValue>(place, 'secrets', 'GetSecretValue', body);
      return { value: found.SecretString ?? '', reference: referenceOf(found) };
    } catch (error) {
      if (refusedAs(error, 'ResourceNotFoundException') || (refusedAs(error, 'InvalidRequestException') && /deletion/i.test((error as Error).message))) return null;
      throw error;
    }
  };
  const put = (id: string, value: string) => awsJson<SecretValue>(place, 'secrets', 'PutSecretValue', { SecretId: id, SecretString: value, ClientRequestToken: randomUUID() });
  return {
    async check() {
      await awsJson(place, 'secrets', 'ListSecrets', { MaxResults: 1 });
    },
    async read(environment, keys) {
      const found = await pool(keys, 6, (key) => access({ SecretId: nameOf(environment, key) }));
      return new Map(keys.flatMap((key, index) => (found[index] ? [[key, found[index]] as const] : [])));
    },
    async write(environment, pairs) {
      const references = await pool(pairs, 4, async ({ key, value }) => {
        const id = nameOf(environment, key);
        try {
          return referenceOf(await put(id, value));
        } catch (error) {
          if (refusedAs(error, 'ResourceNotFoundException')) {
            const body = { Name: id, SecretString: value, ClientRequestToken: randomUUID(), Tags: [{ Key: 'managed-by', Value: 'wizmoni' }, { Key: 'environment', Value: environment }], ...(config.kmsKeyId ? { KmsKeyId: config.kmsKeyId } : {}) };
            return referenceOf(await awsJson<SecretValue>(place, 'secrets', 'CreateSecret', body));
          }
          if (!refusedAs(error, 'InvalidRequestException') || !/deletion/i.test((error as Error).message)) throw error;
          await awsJson(place, 'secrets', 'RestoreSecret', { SecretId: id });
          return referenceOf(await put(id, value));
        }
      });
      return new Map(pairs.map((pair, index) => [pair.key, references[index]]));
    },
    async readAt(reference) {
      const [id, version] = reference.split(':::');
      return (await access({ SecretId: id, ...(version ? { VersionId: version } : {}) }))?.value ?? null;
    },
    async retire() {
      return false;
    },
    async remove(environment, keys) {
      await pool(keys, 4, async (key) => {
        await awsJson(place, 'secrets', 'DeleteSecret', { SecretId: nameOf(environment, key), RecoveryWindowInDays: RECOVERY_DAYS }).catch((error: unknown) => {
          if (!refusedAs(error, 'ResourceNotFoundException')) throw error;
        });
      });
    },
  };
}

interface Parameter {
  Name?: string;
  Value?: string;
  Version?: number;
  ARN?: string;
}

function parameterStore(place: AwsPlace, config: AwsStoreConfig): StoreClient {
  const nameOf = (environment: string, key: string) => `/${config.prefix.replace(/^\/+/, '')}${environment}/${key}`;
  const list = async (names: readonly string[], decrypt: boolean): Promise<Map<string, Parameter>> => {
    const pages = await pool(parts(names, PARAMETERS), 3, (some) => awsJson<{ Parameters?: Parameter[] }>(place, 'ssm', 'GetParameters', { Names: some, WithDecryption: decrypt }));
    return new Map(pages.flatMap((page) => page.Parameters ?? []).map((item) => [item.Name ?? '', item]));
  };
  const referenceOf = (item: Parameter) => `${item.ARN}:${item.Version}`;
  return {
    async check() {
      await awsJson(place, 'ssm', 'DescribeParameters', { MaxResults: 1 });
    },
    async read(environment, keys) {
      const found = await list(keys.map((key) => nameOf(environment, key)), true);
      return new Map(keys.flatMap((key) => {
        const item = found.get(nameOf(environment, key));
        return item ? [[key, { value: item.Value ?? '', reference: referenceOf(item) }] as const] : [];
      }));
    },
    async write(environment, pairs) {
      await pool(pairs, 3, ({ key, value }) =>
        awsJson(place, 'ssm', 'PutParameter', { Name: nameOf(environment, key), Value: value, Type: 'SecureString', Overwrite: true, Tier: byteLength(value) > STANDARD_BYTES ? 'Advanced' : 'Standard', ...(config.kmsKeyId ? { KeyId: config.kmsKeyId } : {}) }),
      );
      const found = await list(pairs.map((pair) => nameOf(environment, pair.key)), false);
      return new Map(pairs.map((pair) => [pair.key, referenceOf(found.get(nameOf(environment, pair.key)) ?? {})]));
    },
    async readAt(reference) {
      const [, name, version] = /:parameter(\/.+):(\d+)$/.exec(reference) ?? [];
      if (!name) return null;
      try {
        return (await awsJson<{ Parameter?: Parameter }>(place, 'ssm', 'GetParameter', { Name: `${name}:${version}`, WithDecryption: true })).Parameter?.Value ?? null;
      } catch (error) {
        if (refusedAs(error, 'ParameterNotFound', 'ParameterVersionNotFound')) return null;
        throw error;
      }
    },
    async retire() {
      return false;
    },
    async remove(environment, keys) {
      await pool(parts(keys.map((key) => nameOf(environment, key)), PARAMETERS), 2, (names) => awsJson(place, 'ssm', 'DeleteParameters', { Names: names }));
    },
  };
}

export function awsStore(credentialId: string | null, config: AwsStoreConfig): StoreClient {
  const place = { credentialId, region: config.region };
  return config.service === 'ssm' ? parameterStore(place, config) : secretsManager(place, config);
}

const RECOVER_TURNS = 20;

export function azureStore(credentialId: string | null, config: AzureStoreConfig): StoreClient {
  const call = async <T,>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const { hosts } = await azureAccess(credentialId);
    const { token } = await azureAccess(credentialId, `https://${hosts.vault}/.default`);
    const url = new URL(`https://${config.vault}.${hosts.vault}/${path}`);
    url.searchParams.set('api-version', AZURE_API.vault);
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    const text = await (await azureSend(url.href, token, { method: init.method ?? 'GET', body, headers: body ? { 'content-type': 'application/json' } : {} })).text();
    return (text ? JSON.parse(text) : {}) as T;
  };
  const nameOf = (environment: string, key: string) => vaultSecretName(config.prefix, environment, key);
  const ownPath = (reference: string): string | null => /^https:\/\/[^/]+\/(secrets\/[0-9A-Za-z-]+\/[0-9a-f]{32})$/.exec(reference)?.[1] ?? null;
  const access = async (path: string): Promise<StoredRef | null> => {
    try {
      const found = await call<{ value?: string; id?: string }>(path);
      return { value: found.value ?? '', reference: found.id ?? '' };
    } catch (error) {
      if (error instanceof AzureError && error.status === 404) return null;
      throw error;
    }
  };
  const recover = async (name: string): Promise<void> => {
    await call(`deletedsecrets/${name}/recover`, { method: 'POST' });
    for (let turn = 0; turn < RECOVER_TURNS && !(await access(`secrets/${name}`)); turn += 1) await new Promise((resolve) => setTimeout(resolve, 1_000));
  };
  return {
    async check() {
      await call('secrets?maxresults=1');
    },
    async read(environment, keys) {
      const found = await pool(keys, 6, (key) => access(`secrets/${nameOf(environment, key)}`));
      return new Map(keys.flatMap((key, index) => (found[index] ? [[key, found[index]] as const] : [])));
    },
    async write(environment, pairs) {
      const references = await pool(pairs, 4, async ({ key, value }) => {
        const name = nameOf(environment, key);
        const put = async () => (await call<{ id?: string }>(`secrets/${name}`, { method: 'PUT', body: { value, tags: { 'managed-by': 'wizmoni', environment } } })).id ?? '';
        try {
          return await put();
        } catch (error) {
          if (!(error instanceof AzureError) || error.status !== 409) throw error;
          await recover(name);
          return put();
        }
      });
      return new Map(pairs.map((pair, index) => [pair.key, references[index]]));
    },
    async readAt(reference) {
      const path = ownPath(reference);
      return path ? ((await access(path))?.value ?? null) : null;
    },
    async retire(reference) {
      const path = ownPath(reference);
      if (path) await call(path, { method: 'PATCH', body: { attributes: { enabled: false } } });
      return path !== null;
    },
    async remove(environment, keys) {
      await pool(keys, 4, async (key) => {
        await call(`secrets/${nameOf(environment, key)}`, { method: 'DELETE' }).catch((error: unknown) => {
          if (!(error instanceof AzureError) || error.status !== 404) throw error;
        });
      });
    },
  };
}
