import { stat } from 'node:fs/promises';
import { AZURE_API } from '@/core/azure/places';
import { parseXml, xmlList, xmlNumber, xmlText } from '@/core/aws/xml';
import type { FilePart } from '@/services/aws/s3';
import { digestOf, partsOf, streamOf } from '@/services/aws/s3';
import { azureAccess } from './auth';
import { azureErrorOf } from './client';

export interface BlobPlace {
  account: string;
  container: string;
}

interface BlobCall {
  name?: string;
  method?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string | FilePart;
  timeoutMs?: number;
}

const SCOPE = 'https://storage.azure.com/.default';
const UPLOAD_MS = 60 * 60_000;
const RETRIES = 2;
const ACCOUNT = /^[a-z0-9]{3,24}$/;

export async function blobRoot(credentialId: string | null, place: BlobPlace): Promise<string> {
  if (!ACCOUNT.test(place.account)) throw new Error('The name of the storage account is not valid.');
  const { hosts } = await azureAccess(credentialId, SCOPE);
  return `https://${place.account}.blob.${hosts.storage}/${encodeURIComponent(place.container)}`;
}

function errorOf(response: Response, text: string): Error {
  const code = response.headers.get('x-ms-error-code');
  const message = /<Message>([^<\r\n]*)/.exec(text)?.[1];
  return code ? Object.assign(new Error(message ? `${code}: ${message}` : code), { status: response.status, code }) : azureErrorOf(response.status, text);
}

async function send(credentialId: string | null, place: BlobPlace, call: BlobCall): Promise<Response> {
  const { token } = await azureAccess(credentialId, SCOPE);
  const name = call.name ?? '';
  if (name.split('/').some((segment) => segment === '.' || segment === '..')) throw new Error('The name of a blob cannot go up a folder.');
  const url = new URL(`${await blobRoot(credentialId, place)}${name ? `/${name.split('/').map(encodeURIComponent).join('/')}` : ''}`);
  for (const [key, value] of Object.entries(call.query ?? {})) url.searchParams.set(key, value);
  const method = call.method ?? 'GET';
  const part = typeof call.body === 'object' ? call.body : null;
  const print = part ? await digestOf(part, 'md5', 'base64') : null;
  for (let turn = 0; ; turn += 1) {
    const response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'x-ms-version': AZURE_API.blob,
        'x-ms-date': new Date().toUTCString(),
        ...call.headers,
        ...(part ? { 'content-length': String(part.end - part.start), 'content-md5': print! } : {}),
      },
      body: part ? streamOf(part) : (call.body as string | undefined),
      ...(part ? { duplex: 'half' } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(call.timeoutMs ?? 30_000),
    } as RequestInit);
    if (response.ok) return response;
    const text = await response.text();
    const again = response.status === 429 || response.status >= 500;
    if (!again || turn >= RETRIES) throw errorOf(response, text);
    await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** turn + Math.random() * 150));
  }
}

export async function blobUpload(credentialId: string | null, place: BlobPlace, name: string, path: string): Promise<{ bytes: number }> {
  const { size } = await stat(path);
  const parts = partsOf(path, size);
  if (parts.length === 1) {
    await send(credentialId, place, { name, method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': 'application/octet-stream' }, body: parts[0], timeoutMs: UPLOAD_MS });
    return { bytes: size };
  }
  const ids = parts.map((_, index) => Buffer.from(String(index).padStart(8, '0')).toString('base64'));
  for (const [index, body] of parts.entries()) await send(credentialId, place, { name, method: 'PUT', query: { comp: 'block', blockid: ids[index] }, body, timeoutMs: UPLOAD_MS });
  const list = `<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map((id) => `<Latest>${id}</Latest>`).join('')}</BlockList>`;
  await send(credentialId, place, { name, method: 'PUT', query: { comp: 'blocklist' }, headers: { 'content-type': 'application/xml', 'x-ms-blob-content-type': 'application/octet-stream' }, body: list, timeoutMs: UPLOAD_MS });
  return { bytes: size };
}

/** Writes a short text as a new blob; one that is there already stays as it is. */
export async function blobCreate(credentialId: string | null, place: BlobPlace, name: string, text: string, contentType: string): Promise<{ existed: boolean }> {
  try {
    await send(credentialId, place, { name, method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': contentType, 'if-none-match': '*' }, body: text, timeoutMs: 60_000 });
    return { existed: false };
  } catch (error) {
    const { status, code } = error as { status?: number; code?: string };
    if (status === 412 || code === 'BlobAlreadyExists') return { existed: true };
    throw error;
  }
}

export async function blobList(credentialId: string | null, place: BlobPlace, prefix: string): Promise<{ name: string; size: number }[]> {
  const out: { name: string; size: number }[] = [];
  let marker = '';
  do {
    const page = parseXml((await (await send(credentialId, place, { query: { restype: 'container', comp: 'list', prefix, ...(marker ? { marker } : {}) } })).text()).replace(/^\uFEFF/, ''));
    for (const item of xmlList(page, 'EnumerationResults', 'Blobs')) out.push({ name: xmlText(item, 'Name'), size: xmlNumber(item, 'Properties', 'Content-Length') ?? 0 });
    marker = xmlText(page, 'EnumerationResults', 'NextMarker');
  } while (marker);
  return out;
}

export async function blobDelete(credentialId: string | null, place: BlobPlace, name: string): Promise<void> {
  await send(credentialId, place, { name, method: 'DELETE' });
}
