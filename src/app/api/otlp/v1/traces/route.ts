import { tokenFromHeaders } from '@/core/ingest/tokens';
import { readCapped } from '@/services/ingest/body';
import { tokenOwner } from '@/services/ingest/tokens';
import { IngestError, MAX_BODY_BYTES, decodeRequest, ingestSpans } from '@/services/traces/ingest';
import { traceSettings } from '@/services/traces/settings';

export const dynamic = 'force-dynamic';

function failure(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), { status, headers: { 'content-type': 'application/json' } });
}

export async function POST(request: Request): Promise<Response> {
  const owner = await tokenOwner(tokenFromHeaders((name) => request.headers.get(name)), 'traces');
  if (!owner) return failure(401, 'A valid ingest token with the traces scope is required.');
  if (!(await traceSettings(owner.projectId)).enabled) return failure(403, 'Trace ingest is switched off for this project.');
  const body = await readCapped(request, MAX_BODY_BYTES);
  if (!body) return failure(413, 'The export is larger than 8 MB; lower the batch size.');
  const contentType = request.headers.get('content-type') ?? '';
  try {
    const spans = decodeRequest(body, contentType, request.headers.get('content-encoding') ?? '');
    await ingestSpans(owner.projectId, spans);
  } catch (error) {
    if (error instanceof IngestError) return failure(error.status, error.message);
    return new Response(JSON.stringify({ error: 'The spans could not be stored right now.' }), { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '10' } });
  }
  if (contentType.toLowerCase().includes('json')) return Response.json({});
  return new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'application/x-protobuf' } });
}
