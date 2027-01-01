import { createHash, createHmac } from 'node:crypto';

export interface AwsKeys {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string | null;
}

export interface AwsRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  /** The SHA-256 of a body that is sent as a stream. */
  payload?: string;
  service: string;
  region: string;
  keys: AwsKeys;
  at?: Date;
}

const sha = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
const mac = (key: string | Buffer, value: string): Buffer => createHmac('sha256', key).update(value, 'utf8').digest();

/** Everything but letters, digits and `-_.~` written as `%XX`, the only form AWS signs. */
export const awsEncode = (value: string): string => encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

function pathOf(url: URL, service: string): string {
  const path = url.pathname || '/';
  return service === 's3' ? path : path.split('/').map(awsEncode).join('/');
}

export function awsQueryOf(url: URL): string {
  return [...url.searchParams]
    .map(([name, value]) => [awsEncode(name), awsEncode(value)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

function canonical(request: AwsRequest, headers: Record<string, string>, payload: string): { text: string; names: string } {
  const list = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/ +/g, ' ')])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const names = list.map(([name]) => name).join(';');
  return { names, text: [request.method, pathOf(request.url, request.service), awsQueryOf(request.url), ...list.map(([name, value]) => `${name}:${value}`), '', names, payload].join('\n') };
}

function signature(request: AwsRequest, text: string, stamp: string): string {
  const day = stamp.slice(0, 8);
  const scope = `${day}/${request.region}/${request.service}/aws4_request`;
  const key = mac(mac(mac(mac(`AWS4${request.keys.secretAccessKey}`, day), request.region), request.service), 'aws4_request');
  return mac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha(text)].join('\n')).toString('hex');
}

const stampOf = (at: Date): string => at.toISOString().replace(/[-:]|\.\d{3}/g, '');

/** The headers of a request to AWS, signed with Signature Version 4. */
export function signAws(request: AwsRequest): Record<string, string> {
  const stamp = stampOf(request.at ?? new Date());
  const payload = request.payload ?? sha(request.body ?? '');
  const headers: Record<string, string> = {
    ...request.headers,
    host: request.url.host,
    'x-amz-date': stamp,
    ...(request.service === 's3' ? { 'x-amz-content-sha256': payload } : {}),
    ...(request.keys.sessionToken ? { 'x-amz-security-token': request.keys.sessionToken } : {}),
  };
  const { names, text } = canonical(request, headers, payload);
  const credential = `${request.keys.accessKeyId}/${stamp.slice(0, 8)}/${request.region}/${request.service}/aws4_request`;
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${credential}, SignedHeaders=${names}, Signature=${signature(request, text, stamp)}` };
}

/** An address that carries its own signature, for a download or a login token. */
export function presignAws(request: AwsRequest & { expiresSec: number }): string {
  const stamp = stampOf(request.at ?? new Date());
  const headers = { ...request.headers, host: request.url.host };
  const url = new URL(request.url);
  url.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  url.searchParams.set('X-Amz-Credential', `${request.keys.accessKeyId}/${stamp.slice(0, 8)}/${request.region}/${request.service}/aws4_request`);
  url.searchParams.set('X-Amz-Date', stamp);
  url.searchParams.set('X-Amz-Expires', String(request.expiresSec));
  if (request.keys.sessionToken) url.searchParams.set('X-Amz-Security-Token', request.keys.sessionToken);
  url.searchParams.set('X-Amz-SignedHeaders', Object.keys(headers).map((name) => name.toLowerCase()).sort().join(';'));
  const { text } = canonical({ ...request, url }, headers, request.service === 's3' ? 'UNSIGNED-PAYLOAD' : sha(request.body ?? ''));
  return `${url.origin}${url.pathname}?${awsQueryOf(url)}&X-Amz-Signature=${signature(request, text, stamp)}`;
}
