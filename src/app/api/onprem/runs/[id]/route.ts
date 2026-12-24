import { progressSchema } from '@/core/onprem/upgrade';
import { audit } from '@/services/audit/log';
import { failure, jsonBody, refuse, reply, serverOfRequest } from '@/services/onprem/api';
import { upgradeFinished } from '@/services/onprem/notices';
import { recordProgress } from '@/services/onprem/upgrades';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  const body = await jsonBody(request, 16 * 1024);
  if (body instanceof Response) return body;
  const progress = progressSchema.safeParse(body);
  if (!progress.success) return refuse('The progress of the upgrade cannot be read.', 400, 'progress');
  try {
    const { finished } = await recordProgress(server, id, progress.data);
    if (finished) {
      const { upgrade, outcome } = finished;
      await audit(`onprem.upgrade.${outcome}`, { kind: upgrade.kind, from: upgrade.fromVersion, version: upgrade.toVersion, server: server.name, reason: upgrade.error }, { projectId: server.installation.projectId });
      await upgradeFinished({ ...server.installation, version: outcome === 'done' ? upgrade.toVersion : server.installation.version }, upgrade, outcome);
    }
    return reply({ ok: true });
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
