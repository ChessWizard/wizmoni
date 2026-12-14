import { deployInputSchema } from '@/core/deploys/model';
import { tokenFromHeaders } from '@/core/ingest/tokens';
import { audit } from '@/services/audit/log';
import { recordDeploy, resolveResource } from '@/services/deploys/record';
import { readCapped } from '@/services/ingest/body';
import { tokenOwner } from '@/services/ingest/tokens';

const MAX_BODY_BYTES = 64 * 1024;

function json(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
}

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const owner = await tokenOwner(tokenFromHeaders((name) => request.headers.get(name)), 'deploys');
  if (!owner) return Response.json({ error: 'A valid ingest token with the deploys scope is required.' }, { status: 401 });
  const body = await readCapped(request, MAX_BODY_BYTES);
  if (!body) return Response.json({ error: 'The body is larger than 64 KB.' }, { status: 413 });
  const parsed = deployInputSchema.safeParse(json(body));
  if (!parsed.success) return Response.json({ error: 'The body must be JSON with optional resource, version, revision, image, description, link, author and at fields.' }, { status: 400 });
  const input = parsed.data;
  if (!input.version && !input.revision && !input.image && !input.description) return Response.json({ error: 'Give at least a version, a revision, an image or a description.' }, { status: 400 });
  const resource = await resolveResource(owner.projectId, input.resource);
  if (resource === 'missing') return Response.json({ error: `No resource named ${input.resource} in this project.` }, { status: 404 });
  const marker = await recordDeploy({
    projectId: owner.projectId,
    resourceId: resource?.id ?? null,
    source: 'api',
    at: input.at ? new Date(input.at) : undefined,
    version: input.version,
    revision: input.revision,
    image: input.image,
    description: input.description,
    link: input.link,
    author: input.author,
  });
  await audit('deploy.recorded', { id: marker.id, resourceId: marker.resourceId, version: marker.version, token: owner.prefix }, { projectId: owner.projectId });
  return Response.json({ ok: true, id: marker.id, at: marker.at.toISOString() }, { status: 201 });
}
