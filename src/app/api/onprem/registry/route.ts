import { audit } from '@/services/audit/log';
import { failure, reply, serverOfRequest } from '@/services/onprem/api';
import { loginForServer } from '@/services/onprem/checkin';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  try {
    const login = await loginForServer(server);
    if (login) await audit('onprem.registry.login', { server: server.name, host: login.host, expiresAt: login.expiresAt }, { projectId: server.installation.projectId });
    return reply({ login });
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
