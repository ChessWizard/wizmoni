import { GcpError, gcpFetch } from './auth';

export type BqParam = { name: string; type: 'STRING' | 'INT64' | 'TIMESTAMP'; value: string } | { name: string; type: 'ARRAY'; values: string[] };

interface BqField {
  name: string;
}

interface BqResponse {
  jobComplete?: boolean;
  jobReference?: { projectId: string; jobId: string; location?: string };
  schema?: { fields?: BqField[] };
  rows?: { f: { v: unknown }[] }[];
  pageToken?: string;
  totalBytesProcessed?: string;
  totalBytesBilled?: string;
  cacheHit?: boolean;
}

export interface BqResult {
  rows: Record<string, string | null>[];
  bytesProcessed: number;
  bytesBilled: number;
}

const API = 'https://bigquery.googleapis.com/bigquery/v2/projects';

function parameter(param: BqParam) {
  if (param.type === 'ARRAY') {
    return { name: param.name, parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } }, parameterValue: { arrayValues: param.values.map((value) => ({ value })) } };
  }
  return { name: param.name, parameterType: { type: param.type }, parameterValue: { value: param.value } };
}

function decode(fields: BqField[], rows: BqResponse['rows']): Record<string, string | null>[] {
  return (rows ?? []).map((row) => Object.fromEntries(fields.map((field, index) => [field.name, (row.f[index]?.v ?? null) as string | null])));
}

export async function bigQuery(
  credentialId: string | null,
  jobProject: string,
  sql: string,
  params: BqParam[],
  options: { location?: string; maxBytes?: number; dryRun?: boolean; timeoutMs?: number; maxRows?: number } = {},
): Promise<BqResult> {
  const deadline = Date.now() + (options.timeoutMs ?? 120_000);
  const body: Record<string, unknown> = {
    query: sql,
    useLegacySql: false,
    parameterMode: 'NAMED',
    queryParameters: params.map(parameter),
    timeoutMs: 20_000,
    maxResults: 10_000,
    dryRun: Boolean(options.dryRun),
  };
  if (options.location) body.location = options.location;
  if (options.maxBytes) body.maximumBytesBilled = String(Math.floor(options.maxBytes));
  let page = await gcpFetch<BqResponse>(credentialId, `${API}/${encodeURIComponent(jobProject)}/queries`, { method: 'POST', body, quotaProject: jobProject, timeoutMs: 40_000 });
  const bytesProcessed = Number(page.totalBytesProcessed ?? 0);
  if (options.dryRun) return { rows: [], bytesProcessed, bytesBilled: 0 };
  const reference = page.jobReference;
  const out: Record<string, string | null>[] = [];
  let fields = page.schema?.fields ?? [];
  const limit = options.maxRows ?? 500_000;
  for (;;) {
    if (page.jobComplete === false || (!page.schema && reference)) {
      if (Date.now() > deadline) throw new Error('BigQuery did not finish in time.');
    } else {
      fields = page.schema?.fields ?? fields;
      out.push(...decode(fields, page.rows));
      if (!page.pageToken || out.length >= limit) break;
    }
    if (!reference) break;
    const query = new URLSearchParams({ timeoutMs: '20000', maxResults: '10000' });
    if (reference.location) query.set('location', reference.location);
    if (page.jobComplete !== false && page.pageToken) query.set('pageToken', page.pageToken);
    page = await gcpFetch<BqResponse>(credentialId, `${API}/${encodeURIComponent(reference.projectId)}/queries/${encodeURIComponent(reference.jobId)}?${query.toString()}`, { quotaProject: jobProject, timeoutMs: 40_000 });
  }
  return { rows: out, bytesProcessed: Number(page.totalBytesProcessed ?? bytesProcessed), bytesBilled: Number(page.totalBytesBilled ?? 0) };
}

export interface BqTableField {
  name: string;
  type: string;
  mode: string;
}

export async function ensureTable(credentialId: string | null, project: string, dataset: string, table: string, fields: readonly BqTableField[], partitionField: string): Promise<'exists' | 'created'> {
  const base = `${API}/${encodeURIComponent(project)}/datasets/${encodeURIComponent(dataset)}/tables`;
  try {
    await gcpFetch(credentialId, `${base}/${encodeURIComponent(table)}?selectedFields=id`, { quotaProject: project });
    return 'exists';
  } catch (error) {
    if (!(error instanceof GcpError) || error.status !== 404) throw error;
  }
  try {
    await gcpFetch(credentialId, base, {
      method: 'POST',
      quotaProject: project,
      body: { tableReference: { projectId: project, datasetId: dataset, tableId: table }, schema: { fields }, timePartitioning: { type: 'DAY', field: partitionField } },
    });
    return 'created';
  } catch (error) {
    if (error instanceof GcpError && error.status === 409) return 'exists';
    throw error;
  }
}

export async function insertRows(credentialId: string | null, project: string, dataset: string, table: string, rows: { insertId: string; json: Record<string, unknown> }[]): Promise<void> {
  if (!rows.length) return;
  const url = `${API}/${encodeURIComponent(project)}/datasets/${encodeURIComponent(dataset)}/tables/${encodeURIComponent(table)}/insertAll`;
  const result = await gcpFetch<{ insertErrors?: { index: number; errors?: { reason?: string; message?: string }[] }[] }>(credentialId, url, {
    method: 'POST',
    quotaProject: project,
    timeoutMs: 60_000,
    body: { kind: 'bigquery#tableDataInsertAllRequest', skipInvalidRows: false, ignoreUnknownValues: false, rows },
  });
  const failed = result.insertErrors ?? [];
  if (failed.length) {
    const first = failed[0]?.errors?.[0];
    throw new Error(`BigQuery rejected ${failed.length} of ${rows.length} rows: ${first?.reason ?? 'invalid'} ${first?.message ?? ''}`.trim());
  }
}
