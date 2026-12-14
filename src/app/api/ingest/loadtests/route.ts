import { tokenFromHeaders } from '@/core/ingest/tokens';
import { LoadTestError, MAX_SUMMARY_BYTES, loadImportSchema } from '@/core/planning/loadtest';
import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import { readCapped } from '@/services/ingest/body';
import { tokenOwner } from '@/services/ingest/tokens';
import { publicUrl } from '@/services/paths';
import { importLoadTest, resolveLoadResource } from '@/services/planning/loadtests';

const MESSAGES: Record<string, string> = {
  'loadtest.error.json': 'The body must be a JSON object.',
  'loadtest.error.format': 'The body is not a k6 summary: send the file from --summary-export, the data object of handleSummary(), or the machine-readable summary.',
  'loadtest.error.empty': 'The summary has no http_reqs or iterations metric.',
  'loadtest.error.window': 'The test window is not usable: give startedAt and endedAt, or a summary with its duration; a test may last up to 24 hours and cannot end in the future.',
  'loadtest.error.kind': 'Load tests attach to an API or a worker.',
  'loadtest.error.resource': 'No resource with that name in this project.',
};

function parseTime(value: string | null): number | null {
  if (!value) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && /^\d+$/.test(value)) return numeric < 1e12 ? numeric * 1000 : numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const owner = await tokenOwner(tokenFromHeaders((name) => request.headers.get(name)), 'loadtests');
  if (!owner) return Response.json({ error: 'A valid ingest token with the loadtests scope is required.' }, { status: 401 });
  const url = new URL(request.url);
  const startedAt = parseTime(url.searchParams.get('startedAt'));
  const endedAt = parseTime(url.searchParams.get('endedAt'));
  if (Number.isNaN(startedAt) || Number.isNaN(endedAt)) return Response.json({ error: 'startedAt and endedAt must be ISO times or epoch milliseconds.' }, { status: 400 });
  const instancesText = url.searchParams.get('instances');
  const instances = instancesText ? Number(instancesText) : null;
  const body = await readCapped(request, MAX_SUMMARY_BYTES);
  if (!body) return Response.json({ error: 'The body is larger than 2 MB.' }, { status: 413 });
  let summary: unknown;
  try {
    summary = JSON.parse(body.toString('utf8'));
  } catch {
    return Response.json({ error: MESSAGES['loadtest.error.json'] }, { status: 400 });
  }
  const resource = await resolveLoadResource(owner.projectId, url.searchParams.get('resource'));
  if (resource === 'missing') return Response.json({ error: MESSAGES['loadtest.error.resource'] }, { status: 404 });
  const input = loadImportSchema.safeParse({
    name: url.searchParams.get('name') || `k6 ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    resourceId: resource,
    startedAt,
    endedAt,
    instances,
  });
  if (!input.success) return Response.json({ error: 'name must be 1–120 characters and instances a whole number from 1 to 10000.' }, { status: 400 });
  try {
    const row = await importLoadTest(owner.projectId, input.data, summary, 'api', null);
    const project = await prisma.project.findUnique({ where: { id: owner.projectId }, select: { slug: true } });
    await audit('loadtest.imported', { id: row.id, name: row.name, resourceId: row.resourceId, token: owner.prefix }, { projectId: owner.projectId });
    return Response.json(
      {
        ok: true,
        id: row.id,
        url: project ? publicUrl(`/p/${project.slug}/planning/loadtests/${row.id}`) : null,
        startedAt: new Date(row.startedAt).toISOString(),
        endedAt: new Date(row.endedAt).toISOString(),
        requestRate: row.summary.requestRate,
        saturated: row.analysis.saturated,
        signals: row.analysis.signals,
        perInstanceRate: row.analysis.perInstanceRate,
        capacityKind: row.analysis.capacityKind,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof LoadTestError) return Response.json({ error: MESSAGES[error.message] ?? error.message }, { status: 400 });
    throw error;
  }
}
