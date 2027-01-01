import type { Product } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { registryLogin } from '@/services/onprem/registry';
import type { CloudAnswer, CloudCall } from './helpers/fake-cloud';
import { AWS_KEYS, awsCredential, awsXml, azureCredential, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

vi.mock('@/services/db/client', () => ({ prisma: { get credential() { return credentialTable([awsCredential('aws'), azureCredential('azure')]).credential; } } }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const NOW = Date.UTC(2026, 11, 31, 9, 0, 0);
const ROLE = 'arn:aws:iam::111122223333:role/image-reader';
const product = (registry: object, credentialId: string) => ({ registry, registrySecret: null, credentialId }) as unknown as Product;
const ecr = product({ kind: 'aws', host: '111122223333.dkr.ecr.eu-west-1.amazonaws.com', account: ROLE }, 'aws');
const acr = product({ kind: 'azure', host: 'acmeshop.azurecr.io' }, 'azure');

function cloudWith(answer: (call: CloudCall) => CloudAnswer | undefined) {
  const cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
  return cloud;
}

const tokenWith = (claims: object) => ['header', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'signature'].join('.');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the login of a server for the images', () => {
  it('comes from Amazon through a role that is narrowed to reading', async () => {
    const cloud = cloudWith((call) => {
      if (call.action === 'AssumeRole') return awsXml('AssumeRole', '<Credentials><AccessKeyId>ASIAREADER</AccessKeyId><SecretAccessKey>reader-secret</SecretAccessKey><SessionToken>reader-session</SessionToken><Expiration>2026-12-31T10:00:00Z</Expiration></Credentials>');
      if (call.action === 'GetAuthorizationToken') return { json: { authorizationData: [{ authorizationToken: Buffer.from('AWS:part-one:part-two').toString('base64'), expiresAt: NOW / 1000 + 43_200 }] } };
      return undefined;
    });
    expect(await registryLogin(ecr)).toEqual({ host: '111122223333.dkr.ecr.eu-west-1.amazonaws.com', username: 'AWS', password: 'part-one:part-two', expiresAt: '2026-12-31T21:00:00.000Z' });
    const [role] = cloud.of('AssumeRole');
    expect(role.url.host).toBe('sts.eu-central-1.amazonaws.com');
    expect(role.headers.get('authorization')).toContain(AWS_KEYS.accessKeyId);
    expect(Object.fromEntries(role.form)).toMatchObject({ RoleArn: ROLE, DurationSeconds: '3600' });
    const allowed = (JSON.parse(role.form.get('Policy') ?? '') as { Statement: { Effect: string; Action: string[] }[] }).Statement;
    expect(allowed).toHaveLength(1);
    expect(allowed[0].Action.filter((action) => !/^ecr:(Get|Batch(Get|Check|ImportUpstream))/.test(action))).toEqual([]);
    const [asked] = cloud.of('GetAuthorizationToken');
    expect(asked.url.host).toBe('api.ecr.eu-west-1.amazonaws.com');
    expect(asked.headers.get('authorization')).toMatch(/Credential=ASIAREADER\/20261231\/eu-west-1\/ecr\/aws4_request/);
    expect(asked.headers.get('x-amz-security-token')).toBe('reader-session');
  });

  it('comes from Azure with the rights of the connection, which may only read', async () => {
    let actions: string[] | undefined = ['read', 'metadata/read'];
    const cloud = cloudWith((call) => {
      if (isAzureToken(call)) return { json: { access_token: 'entra-token', expires_in: 3600 } };
      if (call.url.pathname === '/oauth2/exchange') return { json: { refresh_token: tokenWith({ exp: NOW / 1000 + 10_800, permissions: { Actions: actions, NotActions: null } }) } };
      return undefined;
    });
    expect(await registryLogin(acr)).toEqual({ host: 'acmeshop.azurecr.io', username: '00000000-0000-0000-0000-000000000000', password: expect.stringMatching(/^header\./), expiresAt: '2026-12-31T12:00:00.000Z' });
    expect(cloud.calls[0].form.get('scope')).toBe('https://containerregistry.azure.net/.default');
    expect(cloud.calls[1].url.href).toBe('https://acmeshop.azurecr.io/oauth2/exchange');
    expect(Object.fromEntries(cloud.calls[1].form)).toEqual({ grant_type: 'access_token', service: 'acmeshop.azurecr.io', access_token: 'entra-token' });
    for (const wide of [['read', 'write'], ['*']]) {
      actions = wide;
      await expect(registryLogin(acr)).rejects.toMatchObject({ key: 'products.error.registryWide' });
    }
    actions = undefined;
    expect(await registryLogin(acr)).toMatchObject({ host: 'acmeshop.azurecr.io' });
  });

  it('says why there is none', async () => {
    cloudWith((call) => {
      if (isAzureToken(call)) return { json: { access_token: 'entra-token', expires_in: 3600 } };
      if (call.url.pathname === '/oauth2/exchange') return { status: 401, json: { errors: [{ code: 'UNAUTHORIZED', message: 'authentication required' }] } };
      return call.action === 'AssumeRole' ? { status: 403, xml: '<ErrorResponse><Error><Code>AccessDenied</Code><Message>not authorized to perform sts:AssumeRole</Message></Error></ErrorResponse>' } : undefined;
    });
    await expect(registryLogin(acr)).rejects.toThrow('The registry refused the sign-in: UNAUTHORIZED: authentication required');
    await expect(registryLogin(ecr)).rejects.toThrow('not authorized to perform sts:AssumeRole');
  });
});
