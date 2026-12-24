import { z } from 'zod';
import { UPGRADE_KINDS } from '@/core/onprem/upgrade';
import { cleanVersion } from '@/core/onprem/version';
import { audit } from '@/services/audit/log';
import { failure, jsonBody, refuse, reply, serverOfRequest } from '@/services/onprem/api';
import { openRun } from '@/services/onprem/upgrades';

export const dynamic = 'force-dynamic';

const runSchema = z.object({ kind: z.enum(UPGRADE_KINDS).default('upgrade'), version: z.string().max(60) });

export async function POST(request: Request): Promise<Response> {
  const server = await serverOfRequest(request);
  if (server instanceof Response) return server;
  const body = await jsonBody(request);
  if (body instanceof Response) return body;
  const parsed = runSchema.safeParse(body);
  const version = parsed.success ? cleanVersion(parsed.data.version) : null;
  if (!parsed.success || !version) return refuse('The version to upgrade to is required.', 400, 'version');
  try {
    const run = await openRun(server, parsed.data.kind, version);
    if (run.turn) await audit('onprem.upgrade.started', { server: server.name, kind: parsed.data.kind, version }, { projectId: server.installation.projectId });
    return reply(run);
  } catch (error) {
    return failure(error, server.installation.language);
  }
}
