import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret } from '@/services/auth/crypto';
import { providerOf } from '@/services/delivery/providers';
import type { ProviderRepository } from '@/services/delivery/providers/types';

const ORIGINAL = process.env.AUTH_SECRET;

function repository(provider: 'github' | 'gitlab'): ProviderRepository {
  return {
    id: 'r1',
    projectId: 'p1',
    credentialId: 'c1',
    provider,
    owner: 'acme',
    name: 'orders',
    defaultBranch: 'main',
    credential: { id: 'c1', projectId: 'p1', kind: provider, name: provider, secret: encryptSecret('token-for-tests'), meta: provider === 'gitlab' ? { baseUrl: 'https://gitlab.example.test' } : {} },
  } as unknown as ProviderRepository;
}

describe('release change providers', () => {
  const asked: string[] = [];

  beforeEach(() => {
    process.env.AUTH_SECRET = 'test-secret-that-is-long-enough-for-wizmoni';
    asked.length = 0;
  });
  afterEach(() => {
    process.env.AUTH_SECRET = ORIGINAL;
    vi.unstubAllGlobals();
  });

  const stub = (body: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        asked.push(String(input));
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );

  it('reads commits and patches from a GitHub compare', async () => {
    stub({
      total_commits: 120,
      commits: [
        { sha: 's1', commit: { message: 'Add refunds\n\nlong body', author: { name: 'Dev One' } }, author: null },
        { sha: 's2', commit: { message: 'Fix totals', author: { name: 'Dev Two' } }, author: { login: 'dev2' } },
      ],
      files: [{ filename: 'migrations/1.sql', status: 'added', additions: 3, deletions: 0, patch: '+CREATE TABLE refunds' }],
    });
    const provider = providerOf(repository('github'));
    const changes = await provider.changes?.(repository('github'), 'aaa', 'main');
    expect(asked[0]).toContain('/repos/acme/orders/compare/aaa...main');
    expect(changes).toEqual({
      commits: [
        { sha: 's1', title: 'Add refunds', author: 'Dev One' },
        { sha: 's2', title: 'Fix totals', author: 'dev2' },
      ],
      files: [{ filename: 'migrations/1.sql', status: 'added', additions: 3, deletions: 0, patch: '+CREATE TABLE refunds' }],
      totalCommits: 120,
      truncated: true,
    });
  });

  it('reads commits and counts diff lines from a GitLab compare', async () => {
    stub({
      commits: [{ id: 'g1', title: 'Add refunds', author_name: 'Dev' }],
      diffs: [{ new_path: 'api/openapi.yaml', diff: '--- a\n+++ b\n+paths:\n-old\n+new', new_file: false }],
    });
    const changes = await providerOf(repository('gitlab')).changes?.(repository('gitlab'), 'aaa', 'main');
    expect(asked[0]).toContain('/repository/compare');
    expect(asked[0]).toContain('from=aaa');
    expect(changes?.commits).toEqual([{ sha: 'g1', title: 'Add refunds', author: 'Dev' }]);
    expect(changes?.files[0]).toMatchObject({ filename: 'api/openapi.yaml', status: 'modified', additions: 2, deletions: 1 });
  });
});
