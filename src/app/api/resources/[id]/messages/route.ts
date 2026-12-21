import type { NatsConfig } from '@/core/resources/kinds';
import { apiAccess } from '@/services/auth/guard';
import { peekMessages } from '@/services/nats/client';
import { getResource, natsSecretOf } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('resources', 'operate', { resource: id }))) return new Response('unauthorized', { status: 401 });
  const url = new URL(request.url);
  const stream = url.searchParams.get('stream');
  const count = Math.min(25, Math.max(1, Number(url.searchParams.get('count') ?? 10)));
  const resource = await getResource(id);
  if (!resource || resource.kind !== 'nats' || !stream) return new Response('not found', { status: 404 });
  try {
    return Response.json({ messages: await peekMessages(resource.config as NatsConfig, await natsSecretOf(id), stream, count) });
  } catch (error) {
    return Response.json({ error: describeError(error) }, { status: 502 });
  }
}
