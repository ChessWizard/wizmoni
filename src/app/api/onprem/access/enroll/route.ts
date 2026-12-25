import { z } from 'zod';
import { addressOf, failure, jsonBody, refuse, reply, serverOfRequest } from '@/services/onprem/api';
import { openLink } from '@/services/remote/links';

export const dynamic = 'force-dynamic';

const enrollSchema = z.object({ key: z.string().min(1).max(64) });

export async function POST(request: Request): Promise<Response> {
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  const body = await jsonBody(request);
  if (body instanceof Response) return body;
  const parsed = enrollSchema.safeParse(body);
  if (!parsed.success) return refuse('The key of the agent is required.', 400, 'request');
  try {
    return reply(await openLink(server, parsed.data.key, addressOf(request)));
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
