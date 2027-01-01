import { vi } from 'vitest';

export interface CloudCall {
  method: string;
  url: URL;
  headers: Headers;
  body: string;
  /** The operation: from `X-Amz-Target`, from `Action=…`, or empty for the services that go by path. */
  action: string;
  form: URLSearchParams;
  json: Record<string, unknown>;
}

export type CloudAnswer = { status?: number; json?: unknown; xml?: string; text?: string; headers?: Record<string, string> };

/** A `fetch` that stands in for a cloud's API: `answer` sees every request read out, and what it leaves alone is a 404. */
export function fakeCloud(answer: (call: CloudCall) => CloudAnswer | undefined | Promise<CloudAnswer | undefined>) {
  const calls: CloudCall[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init.body instanceof ReadableStream ? await new Response(init.body).text() : '';
    const form = new URLSearchParams(headers.get('content-type')?.includes('form-urlencoded') ? body : '');
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(body) as Record<string, unknown>;
    } catch {
      json = {};
    }
    const call: CloudCall = { method: init.method ?? 'GET', url, headers, body, form, json, action: headers.get('x-amz-target')?.split('.').pop() ?? form.get('Action') ?? url.searchParams.get('Action') ?? '' };
    calls.push(call);
    const said = (await answer(call)) ?? { status: 404, json: { error: { code: 'NotFound', message: `${call.method} ${url.pathname} is not answered here` } } };
    const text = said.xml ?? said.text ?? (said.json === undefined ? '' : JSON.stringify(said.json));
    const status = said.status ?? 200;
    return new Response(status === 204 || status === 304 ? null : text, { status, headers: { 'content-type': said.xml ? 'text/xml' : 'application/json', ...said.headers } });
  });
  return { calls, fetch, of: (action: string) => calls.filter((call) => call.action === action) };
}

/** The way the older services of AWS answer; EC2 leaves the inner element out. */
export const awsXml = (action: string, inner: string): CloudAnswer => ({ xml: `<${action}Response><${action}Result>${inner}</${action}Result></${action}Response>` });
export const ec2Xml = (action: string, inner: string): CloudAnswer => ({ xml: `<${action}Response>${inner}</${action}Response>` });
export const awsXmlError = (code: string, message: string, status = 404): CloudAnswer => ({ status, xml: `<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>` });

interface MetricQuery {
  Id: string;
  MetricStat: { Metric: { Namespace: string; MetricName: string; Dimensions: { Name: string; Value: string }[] }; Stat: string };
}

/** What CloudWatch answers: `valueOf` is asked for each metric by its name and dimensions; several values are minutes, the newest last. */
export function cloudWatch(call: CloudCall, valueOf: (name: string, dims: Record<string, string>, stat: string) => number | number[] | undefined): CloudAnswer | undefined {
  if (call.action !== 'GetMetricData') return undefined;
  const { MetricDataQueries, EndTime } = call.json as { MetricDataQueries: MetricQuery[]; EndTime: number };
  const MetricDataResults = MetricDataQueries.map(({ Id, MetricStat: { Metric, Stat } }) => {
    const Values = [valueOf(Metric.MetricName, Object.fromEntries(Metric.Dimensions.map(({ Name, Value }) => [Name, Value])), Stat) ?? []].flat();
    return { Id, Label: Metric.MetricName, Timestamps: Values.map((_value, index) => EndTime - 60 * (Values.length - index)), Values };
  });
  return { json: { MetricDataResults } };
}

const KEY_START = 'AKIA';
export const AWS_KEYS = { accessKeyId: `${KEY_START}${'EXAMPLE'.repeat(2)}22`, secretAccessKey: 'secret-for-tests', sessionToken: null };

export interface FakeCredential {
  id: string;
  projectId: string;
  name: string;
  kind: string;
  secret: string | null;
  meta: Record<string, unknown>;
  createdAt: Date;
}

export function awsCredential(id: string, over: Record<string, unknown> = {}): FakeCredential {
  return { id, projectId: 'p1', name: 'Shop on AWS', kind: 'aws-access-key', secret: 'secret-for-tests', meta: { aws: { source: 'key', accessKeyId: AWS_KEYS.accessKeyId, region: 'eu-central-1', ...over } }, createdAt: new Date(0) };
}

export const AZURE = { tenant: '11111111-1111-4111-8111-111111111111', client: '22222222-2222-4222-8222-222222222222', subscription: '33333333-3333-4333-8333-333333333333' };

export function azureCredential(id: string, over: Record<string, unknown> = {}): FakeCredential {
  return { id, projectId: 'p1', name: 'Shop on Azure', kind: 'azure-service-principal', secret: 'secret-for-tests', meta: { azure: { source: 'application', cloud: 'public', tenantId: AZURE.tenant, clientId: AZURE.client, subscription: AZURE.subscription, ...over } }, createdAt: new Date(0) };
}

/** The one table a cloud client reads, held in memory. */
export function credentialTable(rows: FakeCredential[]) {
  return {
    credential: {
      findUnique: async ({ where }: { where: { id: string } }) => rows.find((row) => row.id === where.id) ?? null,
      count: async ({ where }: { where: { id: string; projectId?: string } }) => rows.filter((row) => row.id === where.id && (!where.projectId || row.projectId === where.projectId)).length,
      create: async ({ data }: { data: Omit<FakeCredential, 'id' | 'createdAt'> }) => {
        const row = { id: `new-${rows.length}`, createdAt: new Date(0), ...data } as FakeCredential;
        rows.push(row);
        return row;
      },
    },
  };
}

export const isAzureToken = (call: CloudCall): boolean => call.url.pathname.endsWith('/oauth2/v2.0/token');

type Measured = number | number[] | undefined;

/** What Azure Monitor answers: `linesOf` is asked for each metric by its name; a record is one line per value of the dimension that is split by, several values are minutes, the newest last. */
export function azureMonitor(call: CloudCall, linesOf: (name: string, stat: string) => Measured | Record<string, Measured>): CloudAnswer | undefined {
  if (!call.url.pathname.toLowerCase().endsWith('/providers/microsoft.insights/metrics')) return undefined;
  const asked = call.url.searchParams;
  const stat = asked.get('aggregation') ?? '';
  const dimension = /^(\w+) eq/.exec(asked.get('$filter') ?? '')?.[1];
  const end = Date.parse((asked.get('timespan') ?? '').split('/')[1]);
  const line = (measured: Measured, of?: string) => {
    const values = [measured ?? []].flat();
    return { ...(of && dimension ? { metadatavalues: [{ name: { value: dimension.toLowerCase() }, value: of }] } : {}), data: values.map((value, index) => ({ timeStamp: new Date(end - 60_000 * (values.length - index)).toISOString(), [stat]: value })) };
  };
  const value = (asked.get('metricnames') ?? '').split(',').map((name) => {
    const found = linesOf(name, stat);
    return { name: { value: name }, timeseries: found === undefined ? [] : typeof found === 'object' && !Array.isArray(found) ? Object.entries(found).map(([of, measured]) => line(measured, of)) : [line(found)] };
  });
  return { json: { value } };
}

/** A connection of Google that signs in with the metadata server, whose token is asked for at an address that ends in `/token`. */
export function googleCredential(id: string, project = 'acme-shop'): FakeCredential {
  return { id, projectId: 'p1', name: 'Shop on Google', kind: 'gcp-metadata', secret: null, meta: { project }, createdAt: new Date(0) };
}

export const isGoogleToken = (call: CloudCall): boolean => call.url.pathname.endsWith('/token');

/** What Cloud Monitoring answers for the last minutes: `seriesOf` is asked for each metric by its type. */
export function cloudMonitoring(call: CloudCall, seriesOf: (type: string, filter: string) => number | { labels: Record<string, string>; value: number }[] | undefined): CloudAnswer | undefined {
  if (call.url.hostname !== 'monitoring.googleapis.com') return undefined;
  const filter = call.url.searchParams.get('filter') ?? '';
  const found = seriesOf(/metric\.type="([^"]+)"/.exec(filter)?.[1] ?? '', filter);
  const series = found === undefined ? [] : typeof found === 'number' ? [{ labels: {}, value: found }] : found;
  return { json: { timeSeries: series.map(({ labels, value }) => ({ metric: { labels }, points: [{ value: { doubleValue: value } }] })) } };
}
