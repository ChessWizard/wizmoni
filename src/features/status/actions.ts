'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import type { z } from 'zod';
import { reportIncidentSchema, statusDisplaySchema, statusPageInputSchema, statusPreviewSchema, statusResolveSchema, statusUpdateSchema } from '@/core/status/model';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import type { DomainCheck } from '@/services/status/domains';
import { checkStatusDomain } from '@/services/status/domains';
import { StatusIncidentError, postStatusUpdate, reportStatusIncident, resolveStatusIncident, setStatusDisplay } from '@/services/status/incidents';
import type { StatusPreview } from '@/services/status/page';
import { StatusError, saveStatusPage, statusPreview } from '@/services/status/page';

type Result = { ok: true } | { error: string };

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function refresh(): void {
  revalidatePath('/p', 'layout');
  revalidatePath('/status', 'layout');
}

async function guarded(run: () => Promise<void>): Promise<Result> {
  try {
    await run();
  } catch (error) {
    if (error instanceof StatusError || error instanceof StatusIncidentError) return { error: error.message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function saveStatusPageAction(projectId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.statusPage.manage', projectId);
  const parsed = statusPageInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveStatusPage(projectId, parsed.data);
    await audit(
      'statusPage.saved',
      {
        slug: saved.slug,
        enabled: saved.enabled,
        components: parsed.data.components.length,
        domain: saved.domain,
        theme: saved.theme,
        layout: saved.layout,
        autoIncidents: saved.autoIncidents,
      },
      { projectId, userId: user.id },
    );
  });
}

export async function explainStatusAction(projectId: string, input: unknown): Promise<StatusPreview | { error: string }> {
  await requireFeature('reliability.statusPage', projectId);
  const parsed = statusPreviewSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true, slug: true } });
  if (!project) return { error: 'statusPage.error.noProject' };
  return statusPreview(project, parsed.data);
}

export async function checkStatusDomainAction(projectId: string): Promise<DomainCheck | { error: string }> {
  await requireFeature('reliability.statusPage.manage', projectId);
  const page = await prisma.statusPage.findUnique({ where: { projectId }, select: { id: true, domain: true } });
  if (!page?.domain) return { error: 'statusPage.error.noDomain' };
  return checkStatusDomain(page.id, page.domain);
}

export async function reportStatusIncidentAction(projectId: string, input: unknown): Promise<{ number: number } | { error: string }> {
  const user = await requireFeature('reliability.statusPage.publish', projectId);
  const parsed = reportIncidentSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    const incident = await reportStatusIncident(projectId, parsed.data, user.id);
    await audit(
      'statusPage.incidentReported',
      { number: incident.number, impact: parsed.data.impact, paged: parsed.data.page },
      { projectId, userId: user.id },
    );
    refresh();
    return { number: incident.number };
  } catch (error) {
    if (error instanceof StatusIncidentError) return { error: error.message };
    throw error;
  }
}

export async function postStatusUpdateAction(projectId: string, incidentId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.statusPage.publish', projectId);
  const parsed = statusUpdateSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(() => postStatusUpdate(projectId, incidentId, parsed.data, user.id));
}

export async function resolveStatusIncidentAction(projectId: string, incidentId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.statusPage.publish', projectId);
  const parsed = statusResolveSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    await resolveStatusIncident(projectId, incidentId, parsed.data.text, user.id);
    await audit('statusPage.incidentResolved', { incidentId }, { projectId, userId: user.id });
  });
}

export async function setStatusDisplayAction(projectId: string, incidentId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.statusPage.publish', projectId);
  const parsed = statusDisplaySchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(() => setStatusDisplay(projectId, incidentId, parsed.data, user.id));
}
