import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditExportInput } from '@/core/audit/export';
import { exportCredentials, saveAuditExport, testAuditExport } from '@/services/audit/export';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import type { CloudAnswer, CloudCall } from './helpers/fake-cloud';
import { awsCredential, azureCredential, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const state = vi.hoisted(() => ({ saved: [] as Record<string, unknown>[] }));
const connections = [awsCredential('aws'), azureCredential('azure'), { ...awsCredential('cluster'), kind: 'kubernetes-cluster' }];
vi.mock('@/services/db/client', () => ({
  prisma: {
    get credential() {
      return { ...credentialTable(connections).credential, findMany: async () => connections.map((row) => ({ ...row, project: { name: 'Acme shop' } })) };
    },
    auditExport: {
      findUnique: async ({ where }: { where: { id: string } }) => state.saved.find((row) => row.id === where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `export-${state.saved.length}`, ...data };
        state.saved.push(row);
        return row;
      },
    },
  },
}));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value, decryptJson: (value: string | null) => (value ? JSON.parse(value) : null), encryptJson: (value: unknown) => JSON.stringify(value) }));

const NOW = Date.UTC(2026, 11, 31, 9, 41, 7);
const s3 = { name: 'Uyumluluk arşivi', config: { kind: 's3', bucket: 'acme-audit', prefix: 'panel' }, credentialId: 'aws' } satisfies AuditExportInput;
const blob = { name: 'archive-azure', config: { kind: 'azblob', account: 'acmeaudit', container: 'logs', prefix: '' }, credentialId: 'azure' } satisfies AuditExportInput;

function cloudWith(answer: (call: CloudCall) => CloudAnswer | undefined) {
  const cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
  return cloud;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  state.saved = [];
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the audit log in the storage of a cloud', () => {
  it('offers the connections of the three clouds, each only where it fits', async () => {
    expect((await exportCredentials()).map(({ id, cloud }) => [id, cloud])).toEqual([['aws', 'aws'], ['azure', 'azure']]);
    for (const credentialId of ['azure', 'cluster', 'gone', null]) await expect(saveAuditExport({ ...s3, credentialId }, null, NOW)).rejects.toMatchObject({ key: 'auditExport.error.credential' });
    await expect(saveAuditExport({ ...blob, credentialId: 'aws' }, null, NOW)).rejects.toMatchObject({ key: 'auditExport.error.credential' });
    expect(state.saved).toEqual([]);
  });

  it('writes a new file to S3 and leaves one that is there alone', async () => {
    let exists = false;
    const cloud = cloudWith((call) => {
      if (call.method === 'HEAD') return { headers: { 'x-amz-bucket-region': 'eu-west-1' } };
      return exists ? { status: 412, xml: '<Error><Code>PreconditionFailed</Code><Message>At least one of the pre-conditions you specified did not hold</Message></Error>' } : {};
    });
    const { id } = await saveAuditExport(s3, null, NOW);
    await testAuditExport(id, 'wizard@example.com', NOW);
    const [written] = cloud.calls.filter((call) => call.method === 'PUT');
    expect(written.url.host).toBe('s3.eu-west-1.amazonaws.com');
    expect(written.url.pathname).toMatch(/^\/acme-audit\/panel\/2026\/12\/31\/094107-test-[a-z0-9]+\.ndjson$/);
    expect(JSON.parse(written.body)).toMatchObject({ kind: 'auditExport.test', user: 'wizard@example.com' });
    expect(written.headers.get('if-none-match')).toBe('*');
    expect(written.headers.get('content-type')).toBe('application/x-ndjson');
    expect(written.headers.get('content-md5')).toBe(createHash('md5').update(written.body).digest('base64'));
    exists = true;
    await expect(testAuditExport(id, null, NOW)).resolves.toBeUndefined();
  });

  it('writes a new blob to Azure and passes on why it could not', async () => {
    let answer: CloudAnswer = { status: 201 };
    const cloud = cloudWith((call) => (isAzureToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer));
    const { id } = await saveAuditExport(blob, null, NOW);
    await testAuditExport(id, null, NOW);
    const [written] = cloud.calls.filter((call) => call.method === 'PUT');
    expect(written.url.href).toMatch(/^https:\/\/acmeaudit\.blob\.core\.windows\.net\/logs\/2026\/12\/31\/094107-test-[a-z0-9]+\.ndjson$/);
    expect(Object.fromEntries(['x-ms-blob-type', 'if-none-match', 'content-type'].map((name) => [name, written.headers.get(name)]))).toEqual({ 'x-ms-blob-type': 'BlockBlob', 'if-none-match': '*', 'content-type': 'application/x-ndjson' });
    answer = { status: 409, xml: '<Error><Code>BlobAlreadyExists</Code><Message>The specified blob already exists.</Message></Error>', headers: { 'x-ms-error-code': 'BlobAlreadyExists' } };
    await expect(testAuditExport(id, null, NOW)).resolves.toBeUndefined();
    answer = { status: 403, xml: '<Error><Code>AuthorizationPermissionMismatch</Code><Message>This request is not authorized to perform this operation.</Message></Error>', headers: { 'x-ms-error-code': 'AuthorizationPermissionMismatch' } };
    await expect(testAuditExport(id, null, NOW)).rejects.toThrow('AuthorizationPermissionMismatch');
  });
});
