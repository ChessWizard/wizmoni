import { z } from 'zod';
import { HELP_LANGUAGES } from '@/core/help/model';
import { audit } from '@/services/audit/log';
import { apiFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { translateHelpItem } from '@/services/help/writer';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const jobSchema = z.object({
  item: z.union([z.object({ kind: z.literal('page'), pageId: z.string().trim().min(1).max(64) }), z.object({ kind: z.literal('texts') })]),
  language: z.enum(HELP_LANGUAGES),
  publish: z.boolean().default(false),
});

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string; centerId: string }> }) {
  const { slug, centerId } = await params;
  if (!sameOrigin(request)) return new Response('forbidden', { status: 403 });
  const user = await apiFeature('help.translate', { helpCenter: centerId });
  if (!user) return new Response('unauthorized', { status: 401 });
  const center = await prisma.helpCenter.findUnique({ where: { id: centerId }, select: { projectId: true, project: { select: { slug: true } } } });
  if (!center || center.project.slug !== slug) return new Response('not found', { status: 404 });
  const body = jobSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: 'form.error.invalid' }, { status: 400 });
  const result = await translateHelpItem({ centerId, userId: user.id, item: body.data.item, language: body.data.language, publish: body.data.publish });
  if (result.ok) await audit('help.translated', { item: body.data.item, language: body.data.language, publish: body.data.publish, analysisId: result.analysisId }, { projectId: center.projectId, userId: user.id });
  return Response.json(result);
}
