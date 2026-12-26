import { FILE_LIMITS } from '@/core/files/model';
import { isFilePlace } from '@/core/files/places';
import { uploaderFor } from '@/services/files/access';
import { FileRefused, storeUpload } from '@/services/files/store';

export const dynamic = 'force-dynamic';

const refused = (status: number, error: string, params: Record<string, string | number> = {}) => Response.json({ error, params }, { status });

function nameOf(request: Request): string {
  try {
    return decodeURIComponent(request.headers.get('x-file-name') ?? '');
  } catch {
    return '';
  }
}

async function readBody(request: Request, limit: number): Promise<Buffer | null> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) return null;
  if (!request.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function POST(request: Request) {
  const query = new URL(request.url).searchParams;
  const place = query.get('place');
  if (!isFilePlace(place)) return refused(400, 'files.error.place');
  const projectId = query.get('project') || null;
  const user = await uploaderFor(place, projectId);
  if (!user) return refused(403, 'files.error.forbidden');
  const name = nameOf(request);
  if (!name) return refused(400, 'files.error.name');
  const data = await readBody(request, FILE_LIMITS.pdf);
  if (!data) return refused(413, 'files.error.size', { name, limit: Math.floor(FILE_LIMITS.pdf / 1_000_000) });
  try {
    return Response.json({ file: await storeUpload({ place, projectId, ownerId: user.id, name, data }) });
  } catch (error) {
    if (error instanceof FileRefused) return refused(422, error.key, error.params);
    throw error;
  }
}
