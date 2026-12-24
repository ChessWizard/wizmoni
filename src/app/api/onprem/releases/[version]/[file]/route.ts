import { cleanVersion } from '@/core/onprem/version';
import { API_HEADERS, failure, refuse, serverOfRequest } from '@/services/onprem/api';
import { fileForServer } from '@/services/onprem/checkin';
import type { ReleaseFile } from '@/services/onprem/releases';
import { RELEASE_FILES } from '@/services/onprem/releases';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ version: string; file: string }> }): Promise<Response> {
  const { version: asked, file } = await params;
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  const version = cleanVersion(asked);
  if (!version || !(RELEASE_FILES as readonly string[]).includes(file)) return refuse('There is no such file.', 404, 'file');
  try {
    const data = await fileForServer(server, version, file as ReleaseFile);
    if (!data) return refuse('This release does not have this file.', 404, 'file');
    return new Response(data, { headers: { ...API_HEADERS, 'content-type': 'application/octet-stream', 'content-length': String(data.byteLength) } });
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
