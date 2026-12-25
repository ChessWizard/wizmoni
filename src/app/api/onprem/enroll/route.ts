import { z } from 'zod';
import { reportSchema } from '@/core/onprem/report';
import { audit } from '@/services/audit/log';
import { addressOf, failure, firstInWindow, jsonBody, refuse, reply } from '@/services/onprem/api';
import { enrolServer } from '@/services/onprem/checkin';

export const dynamic = 'force-dynamic';

const enrolSchema = z.object({ code: z.string().min(1).max(60), installation: z.string().max(40).nullable().default(null), report: reportSchema.default(() => reportSchema.parse({})) });

export async function POST(request: Request): Promise<Response> {
  const body = await jsonBody(request);
  if (body instanceof Response) return body;
  const parsed = enrolSchema.safeParse(body);
  if (!parsed.success) return refuse('The code and the report of the server are required.', 400, 'request');
  const address = addressOf(request);
  try {
    const enrolled = await enrolServer(parsed.data.code, parsed.data.report, address, parsed.data.installation);
    if (!enrolled) {
      if (firstInWindow(`enrol:${address}`)) await audit('onprem.server.refused', { address, reason: 'code' });
      return refuse('The connection code is wrong, already used or has expired. Ask your vendor for a new one.', 401, 'code');
    }
    const { server } = enrolled;
    await audit('onprem.server.connected', { server: server.name, prefix: server.prefix, address }, { projectId: server.installation.projectId });
    return reply(enrolled.reply);
  } catch (error) {
    return failure(error);
  }
}
