import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { XmlElement } from '@/core/aws/xml';
import { parseXml, xmlAll, xmlAt, xmlList, xmlNumber, xmlText } from '@/core/aws/xml';
import { omit } from '@/core/objects/omit';
import type { AwsAccess } from './auth';
import { awsAccess } from './auth';
import { AwsError, awsErrorOf, awsUrl } from './send';
import { awsEncode, signAws } from './sign';

export interface FilePart {
  path: string;
  start: number;
  /** The first byte that no longer belongs to it. */
  end: number;
}

export interface S3Call {
  bucket?: string;
  key?: string;
  method?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string | FilePart;
  timeoutMs?: number;
}

const MIB = 1024 * 1024;
const WHOLE_BYTES = 1024 * MIB;
const PART_BYTES = 256 * MIB;
const MOST_PARTS = 9_000;
const UPLOAD_MS = 60 * 60_000;
const RETRIES = 2;
const regions = new Map<string, string>();

export function digestOf(part: FilePart, algorithm: 'sha256' | 'md5', encoding: 'hex' | 'base64'): Promise<string> {
  if (part.end <= part.start) return Promise.resolve(createHash(algorithm).digest(encoding));
  return new Promise((resolve, reject) => {
    const hash = createHash(algorithm);
    createReadStream(part.path, { start: part.start, end: part.end - 1 })
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest(encoding)));
  });
}

export function streamOf(part: FilePart): BodyInit | undefined {
  return part.end > part.start ? (Readable.toWeb(createReadStream(part.path, { start: part.start, end: part.end - 1 })) as unknown as BodyInit) : undefined;
}

/** The pieces a file is sent in: whole when it is small, equal parts otherwise. */
export function partsOf(path: string, size: number, whole = WHOLE_BYTES, part = PART_BYTES, most = MOST_PARTS): FilePart[] {
  if (size <= whole) return [{ path, start: 0, end: size }];
  const step = Math.max(part, Math.ceil(size / most));
  return Array.from({ length: Math.ceil(size / step) }, (_, index) => ({ path, start: index * step, end: Math.min(size, (index + 1) * step) }));
}

function pathOf(call: S3Call): string {
  const key = call.key ?? '';
  if (key.split('/').some((segment) => segment === '.' || segment === '..')) throw new Error('A key in a bucket cannot go up a folder.');
  return `/${call.bucket ? awsEncode(call.bucket) : ''}${key ? `/${key.split('/').map(awsEncode).join('/')}` : ''}`;
}

async function ask(access: AwsAccess, region: string, call: S3Call): Promise<Response> {
  const url = awsUrl({ host: 's3', region, path: pathOf(call), query: call.query });
  const method = call.method ?? 'GET';
  const part = typeof call.body === 'object' ? call.body : null;
  const [payload, print] = part
    ? await Promise.all([digestOf(part, 'sha256', 'hex'), digestOf(part, 'md5', 'base64')])
    : [undefined, typeof call.body === 'string' && method === 'PUT' ? createHash('md5').update(call.body).digest('base64') : null];
  const asked = print ? { ...call.headers, 'content-md5': print } : (call.headers ?? {});
  for (let turn = 0; ; turn += 1) {
    const signed = omit(signAws({ method, url, headers: asked, body: part ? undefined : (call.body as string | undefined), payload, service: 's3', region, keys: access.keys }), 'host');
    const headers: Record<string, string> = part ? { ...signed, 'content-length': String(part.end - part.start) } : signed;
    const response = await fetch(url, {
      method,
      headers,
      body: part ? streamOf(part) : (call.body as string | undefined),
      ...(part ? { duplex: 'half' } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(call.timeoutMs ?? 30_000),
    } as RequestInit);
    if (response.ok || method === 'HEAD') return response;
    const text = await response.text();
    const again = response.status === 429 || response.status === 503 || (response.status >= 500 && method !== 'POST');
    if (!again || turn >= RETRIES) throw awsErrorOf(response.status, response.headers, text);
    await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** turn + Math.random() * 150));
  }
}

/** A bucket answers only in its own region, which S3 tells whoever asks for the bucket in any other. */
export async function bucketRegion(credentialId: string | null, bucket: string): Promise<string> {
  const key = `${credentialId} ${bucket}`;
  const known = regions.get(key);
  if (known) return known;
  const access = await awsAccess(credentialId);
  const response = await ask(access, access.region, { bucket, method: 'HEAD' });
  const found = response.headers.get('x-amz-bucket-region');
  if (!found && response.status === 404) throw new Error(`The bucket ${bucket} does not exist.`);
  const region = found ?? access.region;
  regions.set(key, region);
  return region;
}

export async function s3Send(credentialId: string | null, call: S3Call): Promise<Response> {
  const access = await awsAccess(credentialId);
  return ask(access, call.bucket ? await bucketRegion(credentialId, call.bucket) : access.region, call);
}

async function xmlOf(credentialId: string | null, call: S3Call): Promise<XmlElement> {
  return parseXml(await (await s3Send(credentialId, call)).text());
}

export async function s3Upload(credentialId: string | null, bucket: string, key: string, path: string, cut = partsOf): Promise<{ bytes: number }> {
  const { size } = await stat(path);
  const parts = cut(path, size);
  const headers = { 'content-type': 'application/octet-stream' };
  if (parts.length === 1) {
    await s3Send(credentialId, { bucket, key, method: 'PUT', headers, body: parts[0], timeoutMs: UPLOAD_MS });
    return { bytes: size };
  }
  const uploadId = xmlText(await xmlOf(credentialId, { bucket, key, method: 'POST', query: { uploads: '' }, headers }), 'InitiateMultipartUploadResult', 'UploadId');
  try {
    const tags: string[] = [];
    for (const [index, body] of parts.entries()) {
      const answer = await s3Send(credentialId, { bucket, key, method: 'PUT', query: { partNumber: String(index + 1), uploadId }, body, timeoutMs: UPLOAD_MS });
      tags.push(answer.headers.get('etag') ?? '');
    }
    const list = tags.map((tag, index) => `<Part><PartNumber>${index + 1}</PartNumber><ETag>${tag.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`).join('');
    const done = await xmlOf(credentialId, { bucket, key, method: 'POST', query: { uploadId }, headers: { 'content-type': 'application/xml' }, body: `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${list}</CompleteMultipartUpload>`, timeoutMs: UPLOAD_MS });
    const failed = xmlAt(done, 'Error');
    if (failed) throw new Error(`${xmlText(failed, 'Code')}: ${xmlText(failed, 'Message')}`);
  } catch (error) {
    await s3Send(credentialId, { bucket, key, method: 'DELETE', query: { uploadId } }).catch(() => undefined);
    throw error;
  }
  return { bytes: size };
}

/** Writes a short text as a new object; one that is there already stays as it is. */
export async function s3Create(credentialId: string | null, bucket: string, key: string, text: string, contentType: string): Promise<{ existed: boolean }> {
  try {
    await s3Send(credentialId, { bucket, key, method: 'PUT', headers: { 'content-type': contentType, 'if-none-match': '*' }, body: text, timeoutMs: 60_000 });
    return { existed: false };
  } catch (error) {
    if (error instanceof AwsError && error.status === 412) return { existed: true };
    throw error;
  }
}

export async function s3List(credentialId: string | null, bucket: string, prefix: string): Promise<{ name: string; size: number }[]> {
  const out: { name: string; size: number }[] = [];
  let token = '';
  do {
    const page = await xmlOf(credentialId, { bucket, query: { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) } });
    for (const item of xmlAll(page, 'ListBucketResult', 'Contents')) out.push({ name: xmlText(item, 'Key'), size: xmlNumber(item, 'Size') ?? 0 });
    token = xmlText(page, 'ListBucketResult', 'NextContinuationToken');
  } while (token);
  return out;
}

export async function s3Delete(credentialId: string | null, bucket: string, key: string): Promise<void> {
  await s3Send(credentialId, { bucket, key, method: 'DELETE' });
}

export async function s3Buckets(credentialId: string | null): Promise<{ name: string; region: string }[]> {
  const found = await xmlOf(credentialId, {});
  return xmlList(found, 'ListAllMyBucketsResult', 'Buckets').map((item) => ({ name: xmlText(item, 'Name'), region: xmlText(item, 'BucketRegion') }));
}
