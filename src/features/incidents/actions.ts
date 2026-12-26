'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import { EFFORTS, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { escalationPolicySchema, escalationTargetSchema } from '@/core/incidents/escalation';
import type { EscalationPolicyInput } from '@/core/incidents/escalation';
import { overrideSchema, scheduleSchema } from '@/core/incidents/oncall';
import type { ScheduleInput, ScheduleOverride } from '@/core/incidents/oncall';
import { readSteps as readRunbookSteps, runbookSchema } from '@/core/incidents/runbooks';
import type { RunbookInput } from '@/core/incidents/runbooks';
import { incidentSettingsSchema } from '@/core/incidents/settings';
import type { IncidentSettings } from '@/core/incidents/settings';
import { maintenanceSchema, SILENCE_MAX_MS, silenceSchema } from '@/core/incidents/silence';
import type { MaintenanceInput, SilenceInput } from '@/core/incidents/silence';
import { ruleByKey } from '@/core/rules/catalog';
import { SEVERITIES } from '@/core/rules/types';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import { startAnalysis } from '@/services/claude/analysis';
import { prisma } from '@/services/db/client';
import { runFlow } from '@/services/flows/runner';
import { addEvent } from '@/services/incidents/events';
import {
  acknowledgeIncident,
  addIncidentNote,
  archiveIncident,
  declareIncident,
  detachFinding,
  mergeIncidents,
  pageManually,
  postIncidentUpdate,
  reopenIncidentManually,
  resolveIncidentManually,
  setIncidentOwner,
  setIncidentPolicy,
  setIncidentPublic,
  setIncidentSeverity,
  setIncidentTitle,
  unacknowledgeIncident,
  unarchiveIncident,
  withProjectLock,
} from '@/services/incidents/manager';
import { ARCHIVE_MODES, BULK_MAX, INCIDENT_BULK_ACTIONS } from '@/core/insights/lifecycle';
import { draftPostmortem, savePostmortem, startTemplate } from '@/services/incidents/postmortem';
import type { IncidentFilter, IncidentItem } from '@/services/incidents/read';
import { incidentsPage } from '@/services/incidents/read';
import { saveIncidentSettings } from '@/services/incidents/settings';
import { invalidateSuppression } from '@/services/incidents/suppress';
import type { Page } from '@/services/db/cursor';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';
import type { Locale } from '@/shared/i18n/config';
import { isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';

type Result = { ok: true } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

async function incidentOf(incidentId: string) {
  return prisma.incident.findUnique({ where: { id: incidentId }, select: { id: true, projectId: true, number: true, status: true } });
}

const FILTERS: IncidentFilter[] = ['active', 'resolved', 'archived', 'all'];

export async function loadIncidentsAction(projectId: string, filter: IncidentFilter, cursor: string | null): Promise<Page<IncidentItem>> {
  await requireAccess('incidents', 'view', projectId);
  return incidentsPage(projectId, FILTERS.includes(filter) ? filter : 'active', cursor);
}

const archiveModeSchema = z.enum(ARCHIVE_MODES);

export async function archiveIncidentAction(incidentId: string, mode: string): Promise<Result> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const parsed = archiveModeSchema.safeParse(mode);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const incident = await incidentOf(incidentId);
  if (!incident) return { error: 'form.error.invalid' };
  const done = await withProjectLock(incident.projectId, () => archiveIncident(incidentId, user.id, parsed.data));
  if (done) await audit('incident.archived', { number: incident.number, mode: parsed.data }, { projectId: incident.projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function unarchiveIncidentAction(incidentId: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const incident = await incidentOf(incidentId);
  if (!incident) return;
  await withProjectLock(incident.projectId, () => unarchiveIncident(incidentId, user.id, 'manual'));
  await audit('incident.unarchived', { number: incident.number }, { projectId: incident.projectId, userId: user.id });
  refresh();
}

const bulkIncidentSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(BULK_MAX),
  action: z.enum(INCIDENT_BULK_ACTIONS),
  mode: z.enum(ARCHIVE_MODES).optional(),
  note: z.string().max(4000).optional(),
});

export async function bulkIncidentsAction(projectId: string, input: z.input<typeof bulkIncidentSchema>): Promise<{ done: number } | { error: string }> {
  const user = await requireFeature('incidents.act', projectId);
  const parsed = bulkIncidentSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const rows = await prisma.incident.findMany({ where: { projectId, id: { in: parsed.data.ids } }, select: { id: true, number: true, status: true } });
  let done = 0;
  for (const row of rows) {
    if (parsed.data.action === 'acknowledge') {
      if (row.status !== 'OPEN') continue;
      await acknowledgeIncident(row.id, user.id, 'console');
    } else if (parsed.data.action === 'resolve') {
      if (row.status === 'RESOLVED') continue;
      await resolveIncidentManually(row.id, user.id, parsed.data.note?.trim() || null);
    } else if (parsed.data.action === 'archive') {
      if (!(await withProjectLock(projectId, () => archiveIncident(row.id, user.id, parsed.data.mode ?? 'escalates')))) continue;
    } else {
      await withProjectLock(projectId, () => unarchiveIncident(row.id, user.id, 'manual'));
    }
    done += 1;
  }
  if (done) await audit(`incident.bulk.${parsed.data.action}`, { numbers: rows.map((row) => row.number), count: done }, { projectId, userId: user.id });
  refresh();
  return { done };
}

const declareSchema = z.object({
  title: z.string().trim().min(1).max(200),
  severity: z.enum(SEVERITIES),
  summary: z.string().trim().max(4000),
  resourceIds: z.array(z.string().min(1)).max(100),
  policyId: z.string().min(1).nullable(),
});

export async function declareIncidentAction(projectId: string, input: z.input<typeof declareSchema>): Promise<{ number: number } | { error: string }> {
  const user = await requireFeature('incidents.act', projectId);
  const parsed = declareSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const resourceIds = parsed.data.resourceIds.length ? (await prisma.resource.findMany({ where: { projectId, id: { in: parsed.data.resourceIds } }, select: { id: true } })).map((row) => row.id) : [];
  const incident = await declareIncident({ projectId, title: parsed.data.title, severity: parsed.data.severity, summary: parsed.data.summary || null, resourceIds, userId: user.id, policyId: parsed.data.policyId });
  await audit('incident.declared', { number: incident.number, title: parsed.data.title, severity: parsed.data.severity }, { projectId, userId: user.id });
  refresh();
  return { number: incident.number };
}

export async function acknowledgeIncidentAction(incidentId: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  await acknowledgeIncident(incidentId, user.id, 'console');
  refresh();
}

export async function unacknowledgeIncidentAction(incidentId: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  await unacknowledgeIncident(incidentId, user.id);
  refresh();
}

export async function resolveIncidentAction(incidentId: string, note: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const incident = await incidentOf(incidentId);
  if (!incident) return;
  await resolveIncidentManually(incidentId, user.id, note.trim().slice(0, 4000) || null);
  await audit('incident.resolved', { number: incident.number }, { projectId: incident.projectId, userId: user.id });
  refresh();
}

export async function reopenIncidentAction(incidentId: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const incident = await incidentOf(incidentId);
  if (!incident) return;
  await reopenIncidentManually(incidentId, user.id);
  await audit('incident.reopened', { number: incident.number }, { projectId: incident.projectId, userId: user.id });
  refresh();
}

export async function setIncidentSeverityAction(incidentId: string, severity: string | null): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const parsed = z.enum(SEVERITIES).nullable().safeParse(severity);
  if (!parsed.success) return;
  await setIncidentSeverity(incidentId, parsed.data, user.id);
  refresh();
}

export async function setIncidentOwnerAction(incidentId: string, ownerId: string | null): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const owner = ownerId ? await prisma.user.findFirst({ where: { id: ownerId, disabled: false }, select: { id: true } }) : null;
  await setIncidentOwner(incidentId, owner?.id ?? null, user.id);
  refresh();
}

export async function setIncidentTitleAction(incidentId: string, title: string, summary: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  await setIncidentTitle(incidentId, title.trim().slice(0, 200) || null, summary.trim().slice(0, 4000) || null, user.id);
  refresh();
}

export async function setIncidentPublicAction(incidentId: string, value: boolean, publicTitle: string): Promise<void> {
  const user = await requireFeature('incidents.act.publish', { incident: incidentId });
  await setIncidentPublic(incidentId, value, publicTitle.trim().slice(0, 200) || null, user.id);
  refresh();
}

export async function setIncidentPolicyAction(incidentId: string, choice: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId });
  const incident = await incidentOf(incidentId);
  if (!incident) return;
  if (choice === 'off' || choice === 'default') {
    await setIncidentPolicy(incidentId, choice, user.id);
  } else {
    const policy = await prisma.escalationPolicy.findFirst({ where: { id: choice, projectId: incident.projectId }, select: { id: true } });
    if (!policy) return;
    await setIncidentPolicy(incidentId, policy.id, user.id);
  }
  refresh();
}

export async function addIncidentNoteAction(incidentId: string, text: string): Promise<Result> {
  const user = await requireFeature('incidents.act.notes', { incident: incidentId });
  const body = text.trim();
  if (!body) return { error: 'incident.error.emptyNote' };
  await addIncidentNote(incidentId, body.slice(0, 8000), user.id);
  refresh();
  return { ok: true };
}

const updateSchema = z.object({ text: z.string().trim().min(1).max(4000), status: z.enum(['investigating', 'identified', 'monitoring', 'resolved']).nullable(), public: z.boolean() });

export async function postIncidentUpdateAction(incidentId: string, input: z.input<typeof updateSchema>): Promise<Result> {
  const user = await requireFeature('incidents.act.publish', { incident: incidentId });
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { error: 'incident.error.emptyNote' };
  await postIncidentUpdate(incidentId, parsed.data.text, parsed.data.status, parsed.data.public, user.id);
  refresh();
  return { ok: true };
}

export async function mergeIncidentAction(sourceId: string, targetId: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: sourceId }, targetId ? { incident: targetId } : null);
  const [source, target] = await Promise.all([incidentOf(sourceId), incidentOf(targetId)]);
  if (!source || !target || source.projectId !== target.projectId) return;
  await mergeIncidents(sourceId, targetId, user.id);
  await audit('incident.merged', { from: source.number, into: target.number }, { projectId: source.projectId, userId: user.id });
  refresh();
}

export async function detachFindingAction(incidentId: string, findingId: string): Promise<void> {
  const user = await requireFeature('incidents.act', { incident: incidentId }, findingId ? { finding: findingId } : null);
  await detachFinding(incidentId, findingId, user.id);
  refresh();
}

export async function pageIncidentAction(incidentId: string, targets: unknown): Promise<Result> {
  const user = await requireFeature('incidents.act.page', { incident: incidentId });
  const parsed = z.array(escalationTargetSchema).min(1).max(10).safeParse(targets);
  if (!parsed.success) return { error: 'incident.error.noTargets' };
  await pageManually(incidentId, parsed.data, user.id);
  refresh();
  return { ok: true };
}

export async function silenceIncidentAction(incidentId: string, minutes: number, reason: string): Promise<Result> {
  const user = await requireFeature('incidents.silences.manage', { incident: incidentId });
  const incident = await incidentOf(incidentId);
  if (!incident) return { error: 'incident.error.missing' };
  const span = Math.min(Math.max(Math.round(minutes), 5), SILENCE_MAX_MS / 60_000);
  const silence = await prisma.silence.create({
    data: { projectId: incident.projectId, reason: reason.trim().slice(0, 500) || null, matchers: { incidentId, resourceIds: [], ruleKeys: [], subject: '' }, endsAt: new Date(Date.now() + span * 60_000), createdById: user.id },
  });
  invalidateSuppression(incident.projectId);
  await addEvent(incidentId, 'silenced', { silenceId: silence.id, minutes: span, reason: silence.reason }, { userId: user.id });
  refresh();
  return { ok: true };
}

export async function silenceFindingAction(findingId: string, minutes: number, reason: string): Promise<Result> {
  const user = await requireFeature('incidents.silences.manage', { finding: findingId });
  const finding = await prisma.finding.findUnique({ where: { id: findingId }, select: { projectId: true, ruleKey: true, subject: true } });
  if (!finding) return { error: 'incident.error.missing' };
  const span = Math.min(Math.max(Math.round(minutes), 5), SILENCE_MAX_MS / 60_000);
  await prisma.silence.create({
    data: { projectId: finding.projectId, reason: reason.trim().slice(0, 500) || null, matchers: { findingId, resourceIds: [], ruleKeys: [], subject: '' }, endsAt: new Date(Date.now() + span * 60_000), createdById: user.id },
  });
  invalidateSuppression(finding.projectId);
  await audit('silence.created', { finding: finding.ruleKey, subject: finding.subject, minutes: span }, { projectId: finding.projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function runbookStepAction(incidentId: string, runbookId: string, stepId: string, done: boolean): Promise<void> {
  const user = await requireFeature('incidents.runbooks.run', { incident: incidentId }, runbookId ? { runbook: runbookId } : null);
  const runbook = await prisma.runbook.findUnique({ where: { id: runbookId }, select: { name: true, steps: true } });
  const step = runbook ? readRunbookSteps(runbook.steps).find((item) => item.id === stepId) : undefined;
  await addEvent(incidentId, 'runbook.step', { runbookId, stepId, done, runbook: runbook?.name ?? '', step: step?.title ?? stepId }, { userId: user.id });
  refresh();
}

export async function runRunbookFlowAction(incidentId: string, runbookId: string, stepId: string, flowId: string): Promise<{ outcome: string; reasonKey: string; params: Record<string, string | number> } | { error: string }> {
  const user = await requireFeature('incidents.runbooks.run', { incident: incidentId }, runbookId ? { runbook: runbookId } : null);
  const incident = await incidentOf(incidentId);
  const flow = incident ? await prisma.flow.findFirst({ where: { id: flowId, projectId: incident.projectId }, select: { id: true, name: true } }) : null;
  if (!incident || !flow) return { error: 'incident.error.flowMissing' };
  const result = await runFlow(flow.id, { type: 'manual', userId: user.id });
  const outcome: string = result?.outcome ?? 'SKIPPED';
  await addEvent(incidentId, 'flow.run', { flowId: flow.id, flow: flow.name, outcome, reasonKey: result?.reasonKey ?? null, runbookId, stepId }, { userId: user.id });
  if (outcome === 'ACTED' || outcome === 'DRY_RUN') {
    const runbook = await prisma.runbook.findUnique({ where: { id: runbookId }, select: { name: true, steps: true } });
    const step = runbook ? readRunbookSteps(runbook.steps).find((item) => item.id === stepId) : undefined;
    await addEvent(incidentId, 'runbook.step', { runbookId, stepId, done: true, runbook: runbook?.name ?? '', step: step?.title ?? stepId }, { userId: user.id });
  }
  refresh();
  return { outcome, reasonKey: result?.reasonKey ?? 'flow.reason.skipped', params: (result?.detail.params ?? {}) as Record<string, string | number> };
}

export async function analyseIncidentAction(incidentId: string): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('incidents.claude', { incident: incidentId });
  const incident = await prisma.incident.findUnique({ where: { id: incidentId }, select: { projectId: true, leadFindingId: true, rootResourceId: true } });
  if (!incident) return { error: 'incident.error.missing' };
  const id = await startAnalysis({ projectId: incident.projectId, findingId: incident.leadFindingId, resourceId: incident.rootResourceId, userId: user.id, trigger: 'manual', kind: incident.leadFindingId ? 'finding' : 'resource' });
  await addEvent(incidentId, 'analysis', { analysisId: id }, { userId: user.id });
  refresh();
  return { id };
}

const draftSchema = z.object({ model: z.string().trim().max(80).nullable(), effort: z.enum(EFFORTS).nullable(), language: z.enum(OUTPUT_LANGUAGES).nullable(), files: fileIdsSchema });

export async function draftPostmortemAction(incidentId: string, input: z.input<typeof draftSchema>): Promise<Result> {
  const user = await requireFeature(['incidents.postmortems', 'incidents.claude'], { incident: incidentId });
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { files, ...choice } = parsed.data;
  const incident = await prisma.incident.findUnique({ where: { id: incidentId }, select: { projectId: true } });
  if (!incident) return { error: 'incident.error.missing' };
  const started = await withRequestFiles(files, { ownerId: user.id, place: 'incident', projectId: incident.projectId }, (attached) => draftPostmortem(incidentId, { trigger: 'manual', userId: user.id, ...choice, files: attached }));
  refresh();
  return started.error ? { error: started.error } : { ok: true };
}

export async function templatePostmortemAction(incidentId: string, locale: string): Promise<void> {
  const user = await requireFeature('incidents.postmortems', { incident: incidentId });
  await startTemplate(incidentId, isLocale(locale) ? locale : 'en', user.id);
  refresh();
}

export async function savePostmortemAction(incidentId: string, markdown: string, status: 'draft' | 'final'): Promise<Result> {
  const user = await requireFeature('incidents.postmortems', { incident: incidentId });
  if (markdown.length > 200_000) return { error: 'postmortem.error.tooLong' };
  await savePostmortem(incidentId, markdown, status === 'final' ? 'final' : 'draft', user.id);
  refresh();
  return { ok: true };
}

export async function saveRunbookAction(projectId: string, runbookId: string | null, input: RunbookInput): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('incidents.runbooks.manage', projectId, runbookId ? { runbook: runbookId } : null);
  const parsed = runbookSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const ids = new Set<string>();
  for (const step of parsed.data.steps) {
    if (ids.has(step.id)) return { error: 'runbook.error.duplicateStep' };
    ids.add(step.id);
  }
  const clash = await prisma.runbook.findFirst({ where: { projectId, name: parsed.data.name, ...(runbookId ? { id: { not: runbookId } } : {}) }, select: { id: true } });
  if (clash) return { error: 'runbook.error.nameTaken' };
  const data = { name: parsed.data.name, description: parsed.data.description ?? null, match: parsed.data.match, steps: parsed.data.steps };
  const saved = runbookId ? await prisma.runbook.update({ where: { id: runbookId }, data }) : await prisma.runbook.create({ data: { ...data, projectId, createdById: user.id } });
  await audit(runbookId ? 'runbook.updated' : 'runbook.created', { name: saved.name, steps: parsed.data.steps.length }, { projectId, userId: user.id });
  refresh();
  return { id: saved.id };
}

export async function deleteRunbookAction(runbookId: string): Promise<void> {
  const user = await requireFeature('incidents.runbooks.manage', { runbook: runbookId });
  const runbook = await prisma.runbook.delete({ where: { id: runbookId } });
  await audit('runbook.deleted', { name: runbook.name }, { projectId: runbook.projectId, userId: user.id });
  refresh();
}

export async function runbookFromRuleAction(projectId: string, ruleKey: string, locale: string): Promise<{ id: string } | { error: string }> {
  await requireFeature('incidents.runbooks.manage', projectId);
  const rule = ruleByKey(ruleKey);
  if (!rule) return { error: 'runbook.error.unknownRule' };
  const language: Locale = isLocale(locale) ? locale : 'en';
  const t = (key: string) => translateDynamic(language, key, undefined, '');
  const base = t(`rule.${ruleKey}.title`) || ruleKey;
  let name = base.slice(0, 110);
  for (let index = 2; await prisma.runbook.findFirst({ where: { projectId, name }, select: { id: true } }); index += 1) name = `${base.slice(0, 100)} (${index})`;
  const steps = Array.from({ length: rule.fixes }, (_, index) => ({ id: `s${index + 1}`, title: t(`rule.${ruleKey}.fix.${index + 1}`).replace(/\{[^}]+\}/g, '…').slice(0, 200) || `${index + 1}`, body: '', action: { type: 'none' as const } }));
  return saveRunbookAction(projectId, null, { name, description: t(`rule.${ruleKey}.about`).replace(/\{[^}]+\}/g, '…').slice(0, 2000) || undefined, match: { ruleKeys: [ruleKey], resourceIds: [], kinds: [] }, steps: steps.length ? steps : [{ id: 's1', title: base.slice(0, 200), body: '', action: { type: 'analysis' } }] });
}

export async function saveSilenceAction(projectId: string, input: SilenceInput): Promise<Result> {
  const user = await requireFeature('incidents.silences.manage', projectId);
  const parsed = silenceSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const startsAt = parsed.data.startsAt ?? Date.now();
  if (parsed.data.endsAt <= startsAt) return { error: 'silence.error.order' };
  if (parsed.data.endsAt - startsAt > SILENCE_MAX_MS) return { error: 'silence.error.tooLong' };
  const resourceIds = parsed.data.matchers.resourceIds.length ? (await prisma.resource.findMany({ where: { projectId, id: { in: parsed.data.matchers.resourceIds } }, select: { id: true } })).map((row) => row.id) : [];
  await prisma.silence.create({
    data: { projectId, reason: parsed.data.reason || null, matchers: { ...parsed.data.matchers, resourceIds }, startsAt: new Date(startsAt), endsAt: new Date(parsed.data.endsAt), createdById: user.id },
  });
  invalidateSuppression(projectId);
  await audit('silence.created', { reason: parsed.data.reason ?? '', endsAt: new Date(parsed.data.endsAt).toISOString() }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function expireSilenceAction(silenceId: string): Promise<void> {
  const user = await requireFeature('incidents.silences.manage', { silence: silenceId });
  const silence = await prisma.silence.update({ where: { id: silenceId }, data: { endsAt: new Date() } });
  invalidateSuppression(silence.projectId);
  await audit('silence.expired', { reason: silence.reason ?? '' }, { projectId: silence.projectId, userId: user.id });
  refresh();
}

export async function saveMaintenanceAction(projectId: string, windowId: string | null, input: MaintenanceInput): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('incidents.silences.maintenance', projectId, windowId ? { maintenance: windowId } : null);
  const parsed = maintenanceSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const data = {
    name: parsed.data.name,
    description: parsed.data.description ?? null,
    resourceIds: parsed.data.resourceIds,
    schedule: parsed.data.schedule,
    announceAfter: parsed.data.announceAfter,
    public: parsed.data.public,
    enabled: parsed.data.enabled,
  };
  const saved = windowId ? await prisma.maintenanceWindow.update({ where: { id: windowId }, data }) : await prisma.maintenanceWindow.create({ data: { ...data, projectId, createdById: user.id } });
  invalidateSuppression(projectId);
  await audit(windowId ? 'maintenance.updated' : 'maintenance.created', { name: saved.name, schedule: parsed.data.schedule.type }, { projectId, userId: user.id });
  refresh();
  return { id: saved.id };
}

export async function setMaintenanceEnabledAction(windowId: string, enabled: boolean): Promise<void> {
  const user = await requireFeature('incidents.silences.maintenance', { maintenance: windowId });
  const saved = await prisma.maintenanceWindow.update({ where: { id: windowId }, data: { enabled } });
  invalidateSuppression(saved.projectId);
  await audit('maintenance.updated', { name: saved.name, enabled }, { projectId: saved.projectId, userId: user.id });
  refresh();
}

export async function endMaintenanceNowAction(windowId: string): Promise<void> {
  const user = await requireFeature('incidents.silences.manage', { maintenance: windowId });
  const window = await prisma.maintenanceWindow.findUnique({ where: { id: windowId } });
  if (!window) return;
  const schedule = window.schedule as { type?: string; startsAt?: number };
  if (schedule.type === 'once') {
    await prisma.maintenanceWindow.update({ where: { id: windowId }, data: { schedule: { ...schedule, endsAt: Date.now() } } });
  } else {
    await prisma.maintenanceWindow.update({ where: { id: windowId }, data: { enabled: false } });
  }
  invalidateSuppression(window.projectId);
  await audit('maintenance.ended', { name: window.name }, { projectId: window.projectId, userId: user.id });
  refresh();
}

export async function deleteMaintenanceAction(windowId: string): Promise<void> {
  const user = await requireFeature('incidents.silences.maintenance', { maintenance: windowId });
  const window = await prisma.maintenanceWindow.delete({ where: { id: windowId } });
  invalidateSuppression(window.projectId);
  await audit('maintenance.deleted', { name: window.name }, { projectId: window.projectId, userId: user.id });
  refresh();
}

export async function saveScheduleAction(projectId: string, scheduleId: string | null, input: ScheduleInput): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('incidents.oncall.manage', projectId, scheduleId ? { schedule: scheduleId } : null);
  const parsed = scheduleSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const known = await prisma.user.count({ where: { id: { in: parsed.data.rotation.participants } } });
  if (known !== new Set(parsed.data.rotation.participants).size) return { error: 'oncall.error.unknownUser' };
  const clash = await prisma.onCallSchedule.findFirst({ where: { projectId, name: parsed.data.name, ...(scheduleId ? { id: { not: scheduleId } } : {}) }, select: { id: true } });
  if (clash) return { error: 'oncall.error.nameTaken' };
  const data = { name: parsed.data.name, timeZone: parsed.data.timeZone, rotation: parsed.data.rotation, overrides: parsed.data.overrides };
  const saved = scheduleId ? await prisma.onCallSchedule.update({ where: { id: scheduleId }, data }) : await prisma.onCallSchedule.create({ data: { ...data, projectId } });
  await audit(scheduleId ? 'oncall.updated' : 'oncall.created', { name: saved.name, participants: parsed.data.rotation.participants.length }, { projectId, userId: user.id });
  refresh();
  return { id: saved.id };
}

export async function addOverrideAction(scheduleId: string, input: ScheduleOverride): Promise<Result> {
  const user = await requireFeature('incidents.oncall.override', { schedule: scheduleId });
  const parsed = overrideSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const schedule = await prisma.onCallSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule) return { error: 'oncall.error.missing' };
  const person = await prisma.user.findFirst({ where: { id: parsed.data.userId, disabled: false }, select: { name: true } });
  if (!person) return { error: 'oncall.error.unknownUser' };
  const overrides = z.array(overrideSchema).safeParse(schedule.overrides);
  const kept = (overrides.success ? overrides.data : []).filter((item) => item.to > Date.now() - 30 * 86_400_000);
  await prisma.onCallSchedule.update({ where: { id: scheduleId }, data: { overrides: [...kept, parsed.data].slice(-200) } });
  await audit('oncall.override', { schedule: schedule.name, user: person.name, from: new Date(parsed.data.from).toISOString(), to: new Date(parsed.data.to).toISOString() }, { projectId: schedule.projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function removeOverrideAction(scheduleId: string, from: number, userId: string): Promise<void> {
  const user = await requireFeature('incidents.oncall.override', { schedule: scheduleId });
  const schedule = await prisma.onCallSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule) return;
  const overrides = z.array(overrideSchema).safeParse(schedule.overrides);
  const kept = (overrides.success ? overrides.data : []).filter((item) => !(item.from === from && item.userId === userId));
  await prisma.onCallSchedule.update({ where: { id: scheduleId }, data: { overrides: kept } });
  await audit('oncall.override_removed', { schedule: schedule.name }, { projectId: schedule.projectId, userId: user.id });
  refresh();
}

export async function deleteScheduleAction(scheduleId: string): Promise<Result> {
  const user = await requireFeature('incidents.oncall.manage', { schedule: scheduleId });
  const schedule = await prisma.onCallSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule) return { ok: true };
  const policies = await prisma.escalationPolicy.findMany({ where: { projectId: schedule.projectId }, select: { name: true, steps: true } });
  const using = policies.filter((policy) => JSON.stringify(policy.steps).includes(`"${scheduleId}"`));
  if (using.length) return { error: 'oncall.error.inUse' };
  await prisma.onCallSchedule.delete({ where: { id: scheduleId } });
  await audit('oncall.deleted', { name: schedule.name }, { projectId: schedule.projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function savePolicyAction(projectId: string, policyId: string | null, input: EscalationPolicyInput): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('incidents.escalation.manage', projectId, policyId ? { escalation: policyId } : null);
  const parsed = escalationPolicySchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const clash = await prisma.escalationPolicy.findFirst({ where: { projectId, name: parsed.data.name, ...(policyId ? { id: { not: policyId } } : {}) }, select: { id: true } });
  if (clash) return { error: 'escalation.error.nameTaken' };
  const targets = parsed.data.steps.flatMap((step) => step.targets);
  const [users, schedules, channels] = await Promise.all([
    prisma.user.count({ where: { id: { in: targets.filter((target) => target.type === 'user').map((target) => target.id) } } }),
    prisma.onCallSchedule.count({ where: { projectId, id: { in: targets.filter((target) => target.type === 'schedule').map((target) => target.id) } } }),
    prisma.notificationChannel.count({ where: { projectId, id: { in: targets.filter((target) => target.type === 'channel').map((target) => target.id) } } }),
  ]);
  const distinct = (type: string) => new Set(targets.filter((target) => target.type === type).map((target) => target.id)).size;
  if (users !== distinct('user') || schedules !== distinct('schedule') || channels !== distinct('channel')) return { error: 'escalation.error.unknownTarget' };
  const data = { name: parsed.data.name, minSeverity: parsed.data.minSeverity, steps: parsed.data.steps, repeat: parsed.data.repeat, isDefault: parsed.data.isDefault };
  const saved = await prisma.$transaction(async (tx) => {
    if (parsed.data.isDefault) await tx.escalationPolicy.updateMany({ where: { projectId, isDefault: true, ...(policyId ? { id: { not: policyId } } : {}) }, data: { isDefault: false } });
    return policyId ? tx.escalationPolicy.update({ where: { id: policyId }, data }) : tx.escalationPolicy.create({ data: { ...data, projectId } });
  });
  await audit(policyId ? 'escalation.updated' : 'escalation.created', { name: saved.name, steps: parsed.data.steps.length, isDefault: saved.isDefault }, { projectId, userId: user.id });
  refresh();
  return { id: saved.id };
}

export async function deletePolicyAction(policyId: string): Promise<void> {
  const user = await requireFeature('incidents.escalation.manage', { escalation: policyId });
  const policy = await prisma.escalationPolicy.delete({ where: { id: policyId } });
  await prisma.incident.updateMany({ where: { escalationPolicyId: policyId }, data: { escalationPolicyId: null, escalationChoice: 'default', nextEscalationAt: null } });
  await audit('escalation.deleted', { name: policy.name }, { projectId: policy.projectId, userId: user.id });
  refresh();
}

export async function saveIncidentSettingsAction(projectId: string, input: IncidentSettings): Promise<Result> {
  const user = await requireFeature('incidents.settings', projectId);
  const parsed = incidentSettingsSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  await saveIncidentSettings(projectId, parsed.data);
  await audit('incident.settings', parsed.data, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}
