import { failure, reply, serverOfRequest } from '@/services/onprem/api';
import { licenceForServer } from '@/services/onprem/checkin';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  try {
    return reply(await licenceForServer(server));
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
