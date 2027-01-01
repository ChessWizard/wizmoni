import { z } from 'zod';
import { IMPORT_BYTES, ImportRefused } from '@/core/security/imports/model';
import { scanReportSchema } from '@/core/security/report-settings';
import { audit } from '@/services/audit/log';
import { apiFeature } from '@/services/auth/guard';
import { readBody, uploadName } from '@/services/files/body';
import { revalidatePath } from '@/services/panel/revalidate';
import { importSource } from '@/services/security/import-file';
import { importResults, previewImport } from '@/services/security/imports';
import '@/services/security/register';

export const dynamic = 'force-dynamic';

const OPTIONS_BYTES = 2 * 1024 * 1024;

const optionsSchema = z.object({
  mapping: z.record(z.string().max(500), z.string().max(60).nullable()).default({}),
  notes: z.boolean().default(false),
  settle: z.boolean().default(false),
  report: scanReportSchema.default(() => scanReportSchema.parse({})),
});

const refused = (status: number, error: string, params: Record<string, string | number> = {}) => Response.json({ error, params }, { status });

function readOptions(line: string): z.output<typeof optionsSchema> | null {
  try {
    return optionsSchema.safeParse(JSON.parse(line)).data ?? null;
  } catch {
    return null;
  }
}

/** Takes a result file of another tool: the first line of the body says how to import it, the rest is the file itself. */
export async function POST(request: Request) {
  const query = new URL(request.url).searchParams;
  const projectId = query.get('project') ?? '';
  const user = projectId ? await apiFeature('security.scans.manage', projectId) : null;
  if (!user) return refused(403, 'security.import.error.forbidden');
  const fileName = uploadName(request).slice(0, 200);
  const body = await readBody(request, IMPORT_BYTES + OPTIONS_BYTES);
  if (!body) return refused(413, 'security.import.error.size', { limit: IMPORT_BYTES / 1_048_576 });
  const end = body.indexOf(10);
  const options = end > 0 && end <= OPTIONS_BYTES ? readOptions(body.subarray(0, end).toString('utf8')) : null;
  if (!options || !fileName) return refused(400, 'form.error.invalid');
  try {
    const source = importSource(body.subarray(end + 1));
    if (query.get('mode') !== 'import') return Response.json({ preview: await previewImport(projectId, source, fileName) });
    const { run, cut } = await importResults(projectId, { source, fileName, ...options, userId: user.id });
    await audit('security.scan.import', { run: run.id, name: run.name, findings: run.failed, resolved: run.passed }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
    return Response.json({ runId: run.id, failed: run.failed, resolved: run.passed, cut });
  } catch (error) {
    if (error instanceof ImportRefused) return refused(422, error.key);
    throw error;
  }
}
