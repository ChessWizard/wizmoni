import type { NatsConfig } from '@/core/resources/kinds';
import { apiFeature } from '@/services/auth/guard';
import { streamSubjects } from '@/services/nats/client';
import { getResource, natsSecretOf } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiFeature('resources.messages', { resource: id }))) return new Response('unauthorized', { status: 401 });
  const stream = new URL(request.url).searchParams.get('stream');
  const resource = await getResource(id);
  if (!resource || resource.kind !== 'nats' || !stream) return new Response('not found', { status: 404 });
  try {
    const subjects = await streamSubjects(resource.config as NatsConfig, await natsSecretOf(id), stream);
    return Response.json({ subjects: subjects.slice(0, 500), total: subjects.length });
  } catch (error) {
    return Response.json({ error: describeError(error) }, { status: 502 });
  }
}
