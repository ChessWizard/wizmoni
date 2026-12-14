import { describe, expect, it, vi } from 'vitest';

const calls: { url: string; body?: unknown }[] = [];
const responses: unknown[] = [];

vi.mock('@/services/gcp/auth', () => ({
  gcpFetch: vi.fn(async (_credential: string, url: string, init: { body?: unknown } = {}) => {
    calls.push({ url, body: init.body });
    return responses.shift();
  }),
}));

const { bigQuery } = await import('@/services/gcp/bigquery');

describe('BigQuery client', () => {
  it('polls an unfinished job, then pages through every row', async () => {
    calls.length = 0;
    const schema = { fields: [{ name: 'day' }, { name: 'cost' }] };
    responses.push(
      { jobComplete: false, jobReference: { projectId: 'job-proj', jobId: 'j1', location: 'EU' } },
      { jobComplete: true, schema, rows: [{ f: [{ v: '2026-12-01' }, { v: '1.5' }] }], pageToken: 'next', jobReference: { projectId: 'job-proj', jobId: 'j1', location: 'EU' } },
      { jobComplete: true, schema, rows: [{ f: [{ v: '2026-12-02' }, { v: null }] }], totalBytesProcessed: '2048', totalBytesBilled: '10485760' },
    );
    const result = await bigQuery('cred', 'job-proj', 'SELECT 1', [{ name: 'projects', type: 'ARRAY', values: ['a'] }], { maxBytes: 1024, location: 'EU' });
    expect(result.rows).toEqual([
      { day: '2026-12-01', cost: '1.5' },
      { day: '2026-12-02', cost: null },
    ]);
    expect(result.bytesBilled).toBe(10485760);
    expect(calls[0].url).toBe('https://bigquery.googleapis.com/bigquery/v2/projects/job-proj/queries');
    expect(calls[0].body).toMatchObject({ useLegacySql: false, parameterMode: 'NAMED', maximumBytesBilled: '1024', location: 'EU', queryParameters: [{ name: 'projects', parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } }, parameterValue: { arrayValues: [{ value: 'a' }] } }] });
    expect(calls[1].url).toContain('/queries/j1?');
    expect(calls[1].url).not.toContain('pageToken');
    expect(calls[2].url).toContain('pageToken=next');
    expect(calls[2].url).toContain('location=EU');
  });

  it('only reports the bytes of a dry run', async () => {
    calls.length = 0;
    responses.push({ totalBytesProcessed: '5368709120', jobComplete: true });
    const result = await bigQuery('cred', 'job-proj', 'SELECT 1', [], { dryRun: true });
    expect(result).toEqual({ rows: [], bytesProcessed: 5368709120, bytesBilled: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ dryRun: true });
  });
});
