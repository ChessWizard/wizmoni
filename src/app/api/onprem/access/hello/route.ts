import { z } from 'zod';
import { REMOTE_PROTOCOL } from '@/core/remote/model';
import { audit } from '@/services/audit/log';
import { addressOf, failure, firstInWindow, jsonBody, refuse, reply } from '@/services/onprem/api';
import { HELLO_MAX, tooManyGreetings } from '@/services/remote/api';
import { greet } from '@/services/remote/links';

export const dynamic = 'force-dynamic';

const helloSchema = z.object({ protocol: z.number().int(), link: z.string().max(60), message: z.string().max(HELLO_MAX) });

const PROBLEMS = {
  unknown: { text: 'This remote access is not known here. Enable it again on the server.', status: 404, code: 'ended' },
  ended: { text: 'This remote access was closed by the vendor. Enable it again on the server if it is still wanted.', status: 410, code: 'ended' },
  closed: { text: 'This installation is set as not connected.', status: 409, code: 'ended' },
  keys: { text: 'The keys do not match. Enable the remote access again on the server.', status: 403, code: 'keys' },
} as const;

export async function POST(request: Request): Promise<Response> {
  const address = addressOf(request);
  if (tooManyGreetings(address)) return refuse('Too many attempts. Try again in a minute.', 429, 'busy');
  const body = await jsonBody(request, HELLO_MAX);
  if (body instanceof Response) return body;
  const parsed = helloSchema.safeParse(body);
  if (!parsed.success) return refuse('The greeting cannot be read.', 400, 'request');
  if (parsed.data.protocol !== REMOTE_PROTOCOL) return refuse('This version of the agent is not supported here. Update it together with the product.', 426, 'protocol');
  try {
    const greeting = await greet(parsed.data.link, parsed.data.message, address);
    if ('message' in greeting) return reply(greeting);
    const problem = PROBLEMS[greeting.problem];
    if (greeting.problem === 'keys' && firstInWindow(`remote:${address}`)) await audit('onprem.remote.refused', { address });
    return refuse(problem.text, problem.status, problem.code);
  } catch (error) {
    return failure(error);
  }
}
