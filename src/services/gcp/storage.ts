import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { gcpAuth, gcpFetch } from './auth';

/** Cloud Storage: stream a file into a bucket, list and delete objects. */
export async function uploadFile(
  credentialId: string | null,
  bucket: string,
  objectName: string,
  path: string,
): Promise<{ bytes: number }> {
  const auth = await gcpAuth(credentialId);
  const { size } = await stat(path);
  const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=media&name=${encodeURIComponent(objectName)}`;
  const headers: Record<string, string> = {
    authorization: `Bearer ${auth.token}`,
    'content-type': 'application/octet-stream',
    'content-length': String(size),
  };
  if (auth.quotaProject) headers['x-goog-user-project'] = auth.quotaProject;
  const body = Readable.toWeb(createReadStream(path)) as unknown as BodyInit;
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
    duplex: 'half',
    signal: AbortSignal.timeout(60 * 60_000),
  } as RequestInit & { duplex: 'half' });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`upload of ${objectName} failed: ${response.status} ${text.slice(0, 300)}`);
  }
  return { bytes: size };
}

export async function listObjects(credentialId: string | null, bucket: string, prefix: string): Promise<{ name: string; size: number }[]> {
  const out: { name: string; size: number }[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ prefix });
    if (pageToken) params.set('pageToken', pageToken);
    const page = await gcpFetch<{ items?: { name: string; size: string }[]; nextPageToken?: string }>(
      credentialId,
      `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o?${params.toString()}`,
    );
    for (const item of page.items ?? []) out.push({ name: item.name, size: Number(item.size) });
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

export async function deleteObject(credentialId: string | null, bucket: string, name: string): Promise<void> {
  await gcpFetch(credentialId, `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
}
