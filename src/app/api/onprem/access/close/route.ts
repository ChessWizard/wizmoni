import { audit } from '@/services/audit/log';
import { failure, reply, serverOfRequest } from '@/services/onprem/api';
import { remoteClosed } from '@/services/onprem/notices';
import { endLink } from '@/services/remote/links';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  try {
    const link = await endLink(server.id, null);
    if (link) {
      await audit('onprem.remote.closed', { server: server.name, by: 'customer' }, { projectId: server.installation.projectId });
      await remoteClosed(server.installation, server.name);
    }
    return reply({ closed: link !== null });
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
