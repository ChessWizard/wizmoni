import { clientIp } from '@/core/dashboards/share';
import { envText } from '@/core/environments/dotenv';
import type { EnvFileFormat } from '@/core/environments/model';
import { ENV_FILE_FORMATS } from '@/core/environments/model';
import { PULL_REFUSED } from '@/core/environments/pull';
import { tokenFromHeaders } from '@/core/ingest/tokens';
import { audit } from '@/services/audit/log';
import type { TokenRefusal } from '@/services/environments/tokens';
import { etagOf, markUsed, openEnvToken, pullEntries, pullValues } from '@/services/environments/tokens';

export const dynamic = 'force-dynamic';

const PLAIN = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const REFUSED: Record<TokenRefusal, { status: number; error: string }> = {
  unknown: { status: 401, error: PULL_REFUSED },
  expired: { status: 401, error: 'This environment token has expired.' },
  network: { status: 403, error: 'This environment token is not allowed from this address.' },
};
const REPEAT_MS = 10 * 60_000;
const told = new Map<string, number>();

function firstInWindow(key: string, now = Date.now()): boolean {
  if (now - (told.get(key) ?? 0) < REPEAT_MS) return false;
  if (told.size > 500) told.clear();
  told.set(key, now);
  return true;
}

function matches(header: string | null, etag: string): boolean {
  return (header ?? '').split(',').some((item) => item.trim().replace(/^W\//, '') === etag);
}

export async function GET(request: Request): Promise<Response> {
  const address = clientIp(request.headers);
  const format = new URL(request.url).searchParams.get('format') ?? 'dotenv';
  if (format !== 'json' && !(ENV_FILE_FORMATS as readonly string[]).includes(format)) return Response.json({ error: 'The format must be dotenv, docker, shell or json.' }, { status: 400, headers: PLAIN });
  const opened = await openEnvToken(tokenFromHeaders((name) => request.headers.get(name)), address);
  if ('refused' in opened) {
    if (opened.row && firstInWindow(`${opened.row.id}:${opened.refused}:${address}`)) await audit('env.pull.refused', { token: opened.row.prefix, reason: opened.refused, address }, { projectId: opened.row.projectId });
    return Response.json({ error: REFUSED[opened.refused].error }, { status: REFUSED[opened.refused].status, headers: PLAIN });
  }
  const { row } = opened;
  const asked = request.headers.get('if-none-match');
  const entries = await pullEntries(row);
  if (!row.environment.store && matches(asked, etagOf(entries, format))) {
    await markUsed(row, address);
    return new Response(null, { status: 304, headers: { ...PLAIN, etag: etagOf(entries, format) } });
  }
  try {
    const held = await pullValues(row, entries);
    const etag = etagOf(held.map((item) => item.entry), format);
    await markUsed(row, address);
    if (matches(asked, etag)) return new Response(null, { status: 304, headers: { ...PLAIN, etag } });
    await audit('env.pulled', { environment: row.environment.name, token: row.prefix, keys: held.length, format, address }, { projectId: row.projectId });
    const pairs = held.map((item) => ({ key: item.entry.key, value: item.value }));
    if (format === 'json') return Response.json(Object.fromEntries(pairs.map((pair) => [pair.key, pair.value])), { headers: { ...PLAIN, etag } });
    return new Response(envText(pairs, format as EnvFileFormat), { headers: { ...PLAIN, etag, 'content-type': 'text/plain; charset=utf-8' } });
  } catch {
    return Response.json({ error: 'The values could not be read. Check the secret store in wizmoni.' }, { status: 502, headers: PLAIN });
  }
}
