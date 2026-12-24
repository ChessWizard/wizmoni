import { reportSchema } from '@/core/onprem/report';
import { addressOf, failure, jsonBody, refuse, reply, serverOfRequest } from '@/services/onprem/api';
import { checkIn } from '@/services/onprem/checkin';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  const body = await jsonBody(request);
  if (body instanceof Response) return body;
  const report = reportSchema.safeParse(body);
  if (!report.success) return refuse('The report of the server cannot be read.', 400, 'report');
  try {
    return reply(await checkIn(server, report.data, addressOf(request)));
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
