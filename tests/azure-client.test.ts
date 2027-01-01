import { createVerify, X509Certificate } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { azureId, azurePortal, readAzureId } from '@/core/azure/places';
import { azureConnectionSchema, cloudOfConnection } from '@/core/providers/registry';
import { azureTokenFor, clientAssertion, forgetAzureTokens } from '@/services/azure/auth';
import { azureCall, azureChange, azurePages, azureSubscriptions } from '@/services/azure/client';
import { connectionLabel, createConnection, withConnection } from '@/services/credentials/connections';
import { testConnection } from '@/services/credentials/test';
import { cloudClusters } from '@/services/kubernetes/clouds';
import { makeCert } from './fixtures/x509';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AWS_KEYS, AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => `locked:${value}` }));

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;
const TOKEN: CloudAnswer = { json: { access_token: 'entra-token', expires_in: 3600 } };
const isToken = (call: CloudCall) => call.url.pathname.endsWith('/oauth2/v2.0/token');

beforeEach(() => {
  rows.splice(0, rows.length, azureCredential('az'), awsCredential('aws'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isToken(call) ? TOKEN : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAzureTokens('az');
});

const connection = azureConnectionSchema.parse({ source: 'application', tenantId: AZURE.tenant, clientId: AZURE.client });

describe('signing in to Azure', () => {
  it('exchanges the application secret for a token once and uses it until it runs out', async () => {
    answer = () => ({ json: { value: [{ subscriptionId: AZURE.subscription, displayName: 'Shop', state: 'Enabled' }, { subscriptionId: 'x', state: 'Disabled' }] } });
    expect(await azureSubscriptions('az')).toEqual([{ id: AZURE.subscription, name: 'Shop' }]);
    await azureSubscriptions('az');
    const asked = cloud.calls.filter(isToken);
    expect(asked).toHaveLength(1);
    expect(asked[0].url.href).toBe(`https://login.microsoftonline.com/${AZURE.tenant}/oauth2/v2.0/token`);
    expect(Object.fromEntries(asked[0].form)).toEqual({ grant_type: 'client_credentials', scope: 'https://management.azure.com/.default', client_id: AZURE.client, client_secret: 'secret-for-tests' });
    expect(cloud.calls[1].headers.get('authorization')).toBe('Bearer entra-token');
    expect(cloud.calls[1].url.searchParams.get('api-version')).toBe('2022-12-01');
  });

  it('signs in with a certificate by a statement only its key can make', async () => {
    const made = makeCert({ cn: 'monitoring' });
    const text = clientAssertion({ audience: 'https://login.example/token', clientId: AZURE.client, certificate: made.pem, key: made.keyPem }, 1_800_000_000_000);
    const [head, body, signature] = text.split('.');
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toMatchObject({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toMatchObject({ aud: 'https://login.example/token', iss: AZURE.client, sub: AZURE.client, exp: 1_800_000_600 });
    expect(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(new X509Certificate(made.pem).publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    await azureTokenFor({ ...connection, certificate: made.pem }, made.keyPem, 'https://management.azure.com/.default');
    const [asked] = cloud.calls;
    expect(asked.form.get('client_secret')).toBeNull();
    expect(asked.form.get('client_assertion_type')).toBe('urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
  });

  it('uses the identity of the machine: a federated token, the endpoint of an app, or the metadata service', async () => {
    const own = azureConnectionSchema.parse({ source: 'identity' });
    const folder = mkdtempSync(join(tmpdir(), 'azure-'));
    const file = join(folder, 'token');
    writeFileSync(file, 'proof\n');
    await azureTokenFor(own, null, 'https://management.azure.com/.default', { AZURE_FEDERATED_TOKEN_FILE: file, AZURE_TENANT_ID: AZURE.tenant, AZURE_CLIENT_ID: AZURE.client } as never);
    rmSync(folder, { recursive: true });
    expect(cloud.calls[0].form.get('client_assertion')).toBe('proof');
    answer = () => ({ json: { access_token: 'm', expires_on: String(Math.floor(Date.now() / 1000) + 900) } });
    await azureTokenFor(own, null, 'https://management.azure.com/.default', { IDENTITY_ENDPOINT: 'http://localhost:42356/msi/token', IDENTITY_HEADER: 'h' } as never);
    expect(cloud.calls[1].url.searchParams.get('resource')).toBe('https://management.azure.com');
    expect(cloud.calls[1].headers.get('x-identity-header')).toBe('h');
    await azureTokenFor({ ...own, clientId: AZURE.client }, null, 'https://management.azure.com/.default', {} as never);
    expect(cloud.calls[2].url.hostname).toBe('169.254.169.254');
    expect([cloud.calls[2].headers.get('metadata'), cloud.calls[2].url.searchParams.get('client_id')]).toEqual(['true', AZURE.client]);
  });

  it('repeats the reason Entra gives, on one line', async () => {
    cloud.fetch.mockResolvedValue(new Response(JSON.stringify({ error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x' }), { status: 401 }));
    await expect(azureTokenFor(connection, 'wrong', 'x/.default')).rejects.toThrow('token exchange failed: AADSTS7000215: Invalid client secret provided.');
  });

  it('refuses ids that are none, and knows each cloud by its connection', () => {
    const issue = (value: object) => azureConnectionSchema.safeParse(value).error?.issues[0]?.message;
    expect(issue({ source: 'application', tenantId: 'x y', clientId: AZURE.client })).toBe('connection.error.azureApplication');
    expect(issue({ source: 'application', tenantId: 'shop.onmicrosoft.com', clientId: AZURE.client })).toBeUndefined();
    expect(issue({ source: 'identity', subscription: 'main' })).toBe('connection.error.azureSubscription');
    expect([cloudOfConnection('azure-identity'), cloudOfConnection('aws-default'), cloudOfConnection('gcp-adc'), cloudOfConnection('docker-engine'), cloudOfConnection(null)]).toEqual(['azure', 'aws', 'gcp', null, null]);
  });
});

describe('calls to the management API', () => {
  it('follows every page and stays with the API of the connection’s cloud', async () => {
    answer = (call) => (call.url.searchParams.get('page') === '2' ? { json: { value: [3] } } : { json: { value: [1, 2], nextLink: 'https://management.azure.com/x?api-version=1&page=2' } });
    expect(await azurePages('az', '/x', { version: '1' })).toEqual([1, 2, 3]);
    answer = () => ({ json: { value: [1], nextLink: 'https://evil.example/x' } });
    await expect(azurePages('az', '/x', { version: '1' })).rejects.toThrow('does not belong to the management API');
  });

  it('names an error as Azure does and tells where a slow change can be watched', async () => {
    answer = () => ({ status: 403, json: { error: { code: 'AuthorizationFailed', message: 'The client does not have authorization.\r\nMore' } } });
    await expect(azureCall('az', '/x', { version: '1' })).rejects.toThrow('AuthorizationFailed: The client does not have authorization.');
    answer = () => ({ status: 202, headers: { 'azure-asyncoperation': 'https://management.azure.com/op' } });
    expect(await azureChange('az', '/x', { method: 'PATCH', version: '1', body: { a: 1 } })).toEqual({ status: 202, watch: 'https://management.azure.com/op' });
    expect(cloud.calls.at(-1)?.json).toEqual({ a: 1 });
  });

  it('builds and reads the id of a resource', () => {
    const id = azureId('containerApp', { subscription: AZURE.subscription, group: 'shop-rg', name: 'api' });
    expect(id).toBe(`/subscriptions/${AZURE.subscription}/resourceGroups/shop-rg/providers/Microsoft.App/containerApps/api`);
    expect(readAzureId(id)).toEqual({ subscription: AZURE.subscription, group: 'shop-rg', type: 'Microsoft.App/containerApps', name: 'api' });
    expect(readAzureId(`/subscriptions/x/resourcegroups/a/providers/Microsoft.Web/sites/b/slots/c`)?.name).toBe('b/slots/c');
    expect(azurePortal('public', id)).toBe(`https://portal.azure.com/#@/resource${id}/overview`);
    expect(() => azureId('vm', { subscription: '../x', group: 'a', name: 'b' })).toThrow('not a valid id');
  });
});

describe('cloud connections of a project', () => {
  it('stores the secret encrypted, never in what is shown, and keeps nothing for an identity', async () => {
    await createConnection('p1', { kind: 'aws', name: 'aws', aws: { source: 'key', accessKeyId: AWS_KEYS.accessKeyId, region: 'eu-central-1', roleArn: 'arn:aws:iam::123456789012:role/monitoring' }, secret: ' very-secret ' });
    await createConnection('p1', { kind: 'azure', name: 'az', azure: azureConnectionSchema.parse({ source: 'identity', subscription: AZURE.subscription }), secret: 'ignored' });
    const [aws, azure] = rows.slice(-2);
    expect([aws.kind, aws.secret, JSON.stringify(aws.meta).includes('very-secret')]).toEqual(['aws-access-key', 'locked:very-secret', false]);
    expect(aws.meta.label).toBe(`${AWS_KEYS.accessKeyId} · monitoring · eu-central-1`);
    expect([azure.kind, azure.secret, azure.meta.project]).toEqual(['azure-identity', null, AZURE.subscription]);
    expect(connectionLabel('azure-service-principal', azureCredential('x').meta)).toBe(`${AZURE.tenant} · ${AZURE.client}`);
    await expect(createConnection('p1', { kind: 'aws', name: 'aws2', aws: { source: 'key', accessKeyId: AWS_KEYS.accessKeyId, region: 'eu-central-1' } })).rejects.toThrow('connection.error.noSecret');
  });

  it('proves a connection by asking who it is and what it sees', async () => {
    answer = (call) => {
      if (call.action === 'GetCallerIdentity') return { xml: '<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::1:user/w</Arn><Account>1</Account></GetCallerIdentityResult></GetCallerIdentityResponse>' };
      return { json: { value: [] } };
    };
    expect(await testConnection('aws')).toEqual({ ok: true, detail: '1 · arn:aws:iam::1:user/w' });
    expect(await testConnection('az')).toMatchObject({ ok: false, detail: expect.stringContaining('sees no subscription') });
    answer = () => ({ json: { value: [{ subscriptionId: AZURE.subscription, displayName: 'Shop' }] } });
    expect(await testConnection('az')).toEqual({ ok: true, detail: `Shop (${AZURE.subscription})` });
  });

  it('lists managed clusters with the address and the CA the form fills in', async () => {
    const config = Buffer.from('apiVersion: v1\nclusters:\n- cluster:\n    certificate-authority-data: Q0E=\n    server: https://shop.hcp.westeurope.azmk8s.io:443\n  name: shop\nusers:\n- name: u\n  user:\n    token: user-token\n').toString('base64');
    answer = (call) => {
      if (call.url.pathname === '/clusters') return { json: { clusters: ['shop'] } };
      if (call.url.pathname === '/clusters/shop') return { json: { cluster: { name: 'shop', version: '1.33', status: 'ACTIVE', endpoint: 'https://x.eks.amazonaws.com', certificateAuthority: { data: 'Q0E=' } } } };
      if (call.url.pathname.endsWith('/managedClusters')) return { json: { value: [{ id: `/subscriptions/${AZURE.subscription}/resourceGroups/shop-rg/providers/Microsoft.ContainerService/managedClusters/shop`, properties: { currentKubernetesVersion: '1.32.1', fqdn: 'shop.hcp.example', powerState: { code: 'Running' } } }] } };
      if (call.url.pathname.endsWith('/listClusterUserCredential')) return { json: { kubeconfigs: [{ name: 'clusterUser', value: config }] } };
      if (call.url.pathname.endsWith('/managedClusters/shop')) return { json: { properties: { aadProfile: null } } };
      return undefined;
    };
    expect(await cloudClusters('aws')).toEqual([{ provider: 'aws', name: 'shop', place: 'eu-central-1', account: '', version: '1.33', state: 'ACTIVE', apiUrl: 'https://x.eks.amazonaws.com', ca: 'CA' }]);
    expect(await cloudClusters('az')).toEqual([{ provider: 'azure', name: 'shop', place: 'shop-rg', account: AZURE.subscription, version: '1.32.1', state: 'Running', apiUrl: 'https://shop.hcp.westeurope.azmk8s.io:443', ca: 'CA' }]);

    const through = { credentialId: 'az', provider: 'azure' as const, place: 'shop-rg', cluster: 'shop', account: AZURE.subscription };
    const made = await createConnection('p1', { kind: 'kubernetes-cluster', name: 'aks', kubernetes: { apiUrl: 'https://shop.hcp.westeurope.azmk8s.io:443', through } });
    const target = { platform: 'kubernetes', kubernetes: { apiUrl: '', namespace: 'default', workload: 'deployment', name: 'api', container: '', tls: { ca: '', cert: '', serverName: '', insecure: false } } } as never;
    const used = await withConnection(target, made.id, {});
    expect(used.secret.kubeToken).toBe('user-token');
    await expect(createConnection('p2', { kind: 'kubernetes-cluster', name: 'aks', kubernetes: { apiUrl: 'https://x', through } })).rejects.toThrow('connection.error.otherProject');
  });
});
