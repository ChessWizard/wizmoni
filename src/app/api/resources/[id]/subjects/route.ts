import type { NatsConfig } from '@/core/resources/kinds';
import { apiUser } from '@/services/auth/guard';
import { streamSubjects } from '@/services/nats/client';
import { getResource, natsSecretOf } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await apiUser('operate'))) return new Response('unauthorized', { status: 401 });
  const { id } = await params;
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
