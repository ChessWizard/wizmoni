import { parseLogQuery } from '@/core/logs/query';
import { audit } from '@/services/audit/log';
import { apiAccess } from '@/services/auth/guard';
import { readLogs } from '@/services/logs/read';
import { getResource } from '@/services/resources/repo';

export const dynamic = 'force-dynamic';

/** Read a resource's logs from where it runs. Lines can hold anything a program printed, so reading them takes `operate` and is audited. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiAccess('resources', 'operate', { resource: id });
  if (!user) return new Response('unauthorized', { status: 401 });
  const resource = await getResource(id);
  if (!resource) return new Response('not found', { status: 404 });
  const query = parseLogQuery(Object.fromEntries(new URL(request.url).searchParams), Date.now());
  await audit('logs.read', { resource: resource.name, from: new Date(query.from).toISOString(), to: new Date(query.to).toISOString(), level: query.level, text: query.text, source: query.source }, { projectId: resource.projectId, userId: user.id });
  return Response.json(await readLogs(resource, query));
}
