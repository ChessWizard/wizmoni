import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { AWS_ROLE } from '@/core/aws/places';
import { parseXml, xmlAt, xmlText } from '@/core/aws/xml';
import type { AwsConnection } from '@/core/providers/registry';
import { awsConnectionSchema } from '@/core/providers/registry';
import { decryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import type { AwsKeys } from './sign';
import { awsSend } from './send';

interface TimedKeys extends AwsKeys {
  expiresAt: number | null;
}

export interface AwsAccess {
  keys: AwsKeys;
  /** The region the connection names, for whatever does not name one itself. */
  region: string;
}

const EARLY_MS = 5 * 60_000;
const LOCAL_MS = 4_000;
const CONTAINER_HOSTS = new Set(['169.254.170.2', '169.254.170.23', '[fd00:ec2::23]', '127.0.0.1', 'localhost', '[::1]']);

const held = new Map<string, { access: AwsAccess; expiresAt: number }>();
const asking = new Map<string, Promise<AwsAccess>>();

interface JsonKeys {
  AccessKeyId?: string;
  SecretAccessKey?: string;
  Token?: string;
  SessionToken?: string;
  Expiration?: string;
}

function fromJson(value: JsonKeys): TimedKeys {
  if (!value.AccessKeyId || !value.SecretAccessKey) throw new Error('The AWS credentials of this machine are not complete.');
  return { accessKeyId: value.AccessKeyId, secretAccessKey: value.SecretAccessKey, sessionToken: value.Token ?? value.SessionToken ?? null, expiresAt: value.Expiration ? Date.parse(value.Expiration) : null };
}

const sessionName = (): string => `monitoring-${randomBytes(4).toString('hex')}`;

async function assumed(keys: AwsKeys | null, region: string, action: 'AssumeRole' | 'AssumeRoleWithWebIdentity', input: Record<string, string>): Promise<TimedKeys> {
  const answer = await awsSend(keys, {
    host: 'sts',
    region,
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body: new URLSearchParams({ Action: action, Version: '2011-06-15', RoleSessionName: sessionName(), ...input }).toString(),
    timeoutMs: 15_000,
  });
  const found = xmlAt(parseXml(new TextDecoder().decode(answer.bytes)), `${action}Response`, `${action}Result`, 'Credentials');
  return fromJson({ AccessKeyId: xmlText(found, 'AccessKeyId'), SecretAccessKey: xmlText(found, 'SecretAccessKey'), SessionToken: xmlText(found, 'SessionToken'), Expiration: xmlText(found, 'Expiration') });
}

async function fromContainer(env: NodeJS.ProcessEnv): Promise<TimedKeys> {
  const address = new URL(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI ? `http://169.254.170.2${env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI}` : env.AWS_CONTAINER_CREDENTIALS_FULL_URI!);
  if (address.protocol !== 'https:' && !CONTAINER_HOSTS.has(address.hostname)) throw new Error('The address for the AWS credentials of this container is not one of its own.');
  const token = env.AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE ? (await readFile(env.AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE, 'utf8')).trim() : env.AWS_CONTAINER_AUTHORIZATION_TOKEN;
  const response = await fetch(address, { headers: token ? { authorization: token } : {}, signal: AbortSignal.timeout(LOCAL_MS) });
  if (!response.ok) throw new Error(`The AWS credentials of this container could not be read: answered ${response.status}`);
  return fromJson((await response.json()) as JsonKeys);
}

async function fromInstance(): Promise<TimedKeys> {
  const base = 'http://169.254.169.254/latest';
  const opened = await fetch(`${base}/api/token`, { method: 'PUT', headers: { 'x-aws-ec2-metadata-token-ttl-seconds': '300' }, signal: AbortSignal.timeout(LOCAL_MS) }).catch(() => null);
  if (!opened?.ok) throw new Error('No AWS credential was found here: no keys in the environment, and this machine has no AWS role.');
  const headers = { 'x-aws-ec2-metadata-token': await opened.text() };
  const read = async (path: string) => {
    const response = await fetch(`${base}/meta-data/iam/security-credentials/${path}`, { headers, signal: AbortSignal.timeout(LOCAL_MS) });
    if (!response.ok) throw new Error('This machine has no AWS role attached.');
    return response.text();
  };
  const role = (await read('')).split('\n')[0].trim();
  return fromJson(JSON.parse(await read(encodeURIComponent(role))) as JsonKeys);
}

/** The keys the environment itself gives, in the order the AWS tools look for them. */
export async function awsDefaultKeys(region: string, env: NodeJS.ProcessEnv = process.env): Promise<TimedKeys> {
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) return { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN || null, expiresAt: null };
  if (env.AWS_WEB_IDENTITY_TOKEN_FILE && env.AWS_ROLE_ARN) {
    const token = (await readFile(env.AWS_WEB_IDENTITY_TOKEN_FILE, 'utf8')).trim();
    return assumed(null, region, 'AssumeRoleWithWebIdentity', { RoleArn: env.AWS_ROLE_ARN, WebIdentityToken: token });
  }
  if (env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI || env.AWS_CONTAINER_CREDENTIALS_FULL_URI) return fromContainer(env);
  return fromInstance();
}

export async function awsKeysFor(connection: AwsConnection, secret: string | null): Promise<TimedKeys> {
  const own = connection.source === 'key' ? { accessKeyId: connection.accessKeyId ?? '', secretAccessKey: secret ?? '', sessionToken: null, expiresAt: null } : await awsDefaultKeys(connection.region);
  if (!own.accessKeyId || !own.secretAccessKey) throw new Error('The stored AWS credential cannot be read. Was AUTH_SECRET changed?');
  if (!connection.roleArn) return own;
  if (!AWS_ROLE.test(connection.roleArn)) throw new Error('The role of the AWS connection is not valid.');
  return assumed(own, connection.region, 'AssumeRole', { RoleArn: connection.roleArn, DurationSeconds: '3600', ...(connection.externalId ? { ExternalId: connection.externalId } : {}) });
}

async function fresh(credentialId: string): Promise<AwsAccess> {
  const row = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!row) throw new Error('The AWS credential no longer exists.');
  if (row.kind !== 'aws-access-key' && row.kind !== 'aws-default') throw new Error('The attached credential is not for AWS.');
  const connection = awsConnectionSchema.parse((row.meta as { aws?: unknown } | null)?.aws);
  const { expiresAt, ...keys } = await awsKeysFor(connection, decryptSecret(row.secret));
  const access: AwsAccess = { keys, region: connection.region };
  held.set(credentialId, { access, expiresAt: (expiresAt ?? Date.now() + 15 * 60_000 + EARLY_MS) - EARLY_MS });
  return access;
}

export async function awsAccess(credentialId: string | null | undefined): Promise<AwsAccess> {
  if (!credentialId) throw new Error('No AWS credential is attached.');
  const known = held.get(credentialId);
  if (known && known.expiresAt > Date.now()) return known.access;
  const running = asking.get(credentialId) ?? fresh(credentialId).finally(() => asking.delete(credentialId));
  asking.set(credentialId, running);
  return running;
}

/** Keys of another role, taken on with those of a connection and narrowed to a policy. */
export async function awsRoleKeys(credentialId: string | null, role: string, policy: object): Promise<AwsKeys> {
  if (!AWS_ROLE.test(role)) throw new Error('The role is not valid.');
  const { keys, region } = await awsAccess(credentialId);
  return assumed(keys, region, 'AssumeRole', { RoleArn: role, DurationSeconds: '3600', Policy: JSON.stringify(policy) });
}

export function forgetAwsKeys(credentialId: string): void {
  held.delete(credentialId);
}
