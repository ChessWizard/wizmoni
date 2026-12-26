import type { Incident } from '@prisma/client';
import type { EngineFile } from '@/core/files/claude';
import { MODEL_PATTERN } from '@/core/claude/models';
import type { Effort, OutputLanguage } from '@/core/claude/prompts';
import { EFFORTS, HISTORY_INSTRUCTION, isOutputLanguage, languageInstruction } from '@/core/claude/prompts';
import { analysisEngine, languageOf, scopeOf } from '@/core/claude/scopes';
import { describeError } from '@/core/format/errors';
import { describeEvent } from '@/core/incidents/events';
import type { PostmortemLabels } from '@/core/incidents/postmortem';
import type { PostmortemFacts } from '@/core/incidents/postmortem';
import { POSTMORTEM_INSTRUCTION, POSTMORTEM_JSON_SCHEMA, POSTMORTEM_JSON_SHAPE, postmortemMarkdown, postmortemSchema, postmortemTemplate } from '@/core/incidents/postmortem';
import type { IncidentSettings } from '@/core/incidents/settings';
import { readyAgentFor } from '@/services/agent/registry';
import { buildContext } from '@/services/claude/context';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { visibleFindings } from '@/services/claude/visible';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { incidentPath } from './detail';
import { addEvent } from './events';

export function postmortemLabels(locale: Locale): PostmortemLabels {
  const t = (key: string) => translateDynamic(locale, `postmortem.md.${key}`, undefined, key);
  return {
    summary: t('summary'),
    impact: t('impact'),
    detection: t('detection'),
    trigger: t('trigger'),
    rootCause: t('rootCause'),
    resolution: t('resolution'),
    timeline: t('timeline'),
    contributing: t('contributing'),
    wentWell: t('wentWell'),
    wentWrong: t('wentWrong'),
    actionItems: t('actionItems'),
    lessons: t('lessons'),
    kind: { prevent: t('kind.prevent'), detect: t('kind.detect'), mitigate: t('kind.mitigate'), process: t('kind.process') },
    priority: { high: t('priority.high'), medium: t('priority.medium'), low: t('priority.low') },
    none: t('none'),
    fill: t('fill'),
    severity: t('severity'),
    started: t('started'),
    resolved: t('resolved'),
    ongoing: t('ongoing'),
    duration: t('duration'),
  };
}

function factsOf(incident: Incident, locale: Locale): PostmortemFacts {
  const minutes = incident.resolvedAt ? Math.max(1, Math.round((incident.resolvedAt.getTime() - incident.startedAt.getTime()) / 60_000)) : null;
  return {
    severity: translateDynamic(locale, `severity.${incident.severity}`, undefined, incident.severity),
    startedAt: utc(incident.startedAt),
    resolvedAt: incident.resolvedAt ? utc(incident.resolvedAt) : null,
    duration: minutes === null ? null : translateDynamic(locale, 'postmortem.md.minutes', { count: minutes }, `${minutes} min`),
  };
}

function utc(at: Date): string {
  return `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export async function incidentTitle(incident: Incident, locale: Locale): Promise<string> {
  if (incident.title) return incident.title;
  const lead = incident.leadFindingId ? await prisma.finding.findUnique({ where: { id: incident.leadFindingId }, select: { ruleKey: true, params: true } }) : null;
  const base = lead ? translateDynamic(locale, `rule.${lead.ruleKey}.title`, lead.params as Record<string, string | number>, lead.ruleKey) : '';
  return `#${incident.number}${base ? ` ${base}` : ''}`;
}

async function timelineOf(incident: Incident, locale: Locale): Promise<{ at: string; event: string }[]> {
  const events = await prisma.incidentEvent.findMany({ where: { incidentId: incident.id }, orderBy: { at: 'asc' }, take: 300 });
  const userIds = [...new Set(events.map((event) => event.userId).filter((id): id is string => Boolean(id)))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(users.map((user) => [user.id, user.name]));
  return events.map((event) => {
    const described = describeEvent(event.kind, (event.detail ?? {}) as Record<string, unknown>);
    const params: Record<string, string | number> = { ...described.params, by: event.userId ? (nameOf.get(event.userId) ?? '') : '' };
    for (const [name, key] of Object.entries(described.refs)) params[name] = translateDynamic(locale, key, undefined, key.split('.').pop() ?? key);
    if (described.rule) params.rule = translateDynamic(locale, `rule.${described.rule.key}.title`, described.rule.params, described.rule.key);
    const line = translateDynamic(locale, described.key, params, event.kind);
    return { at: utc(event.at), event: described.text ? `${line}: ${described.text.replace(/\s+/g, ' ').slice(0, 300)}` : line };
  });
}

export async function incidentReport(incident: Incident): Promise<Record<string, unknown>> {
  const seen = await visibleFindings(incident.projectId);
  const [findings, events, resources] = await Promise.all([
    prisma.finding.findMany({ where: { incidentId: incident.id, ...seen }, orderBy: { firstSeenAt: 'asc' }, take: 60 }),
    prisma.incidentEvent.findMany({ where: { incidentId: incident.id }, orderBy: { at: 'asc' }, take: 400 }),
    prisma.resource.findMany({ where: { projectId: incident.projectId }, select: { id: true, name: true, kind: true } }),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, `${resource.name} (${resource.kind})`]));
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(events.map((event) => event.userId).filter((id): id is string => Boolean(id)))] } }, select: { id: true, name: true } });
  const userOf = new Map(users.map((user) => [user.id, user.name]));
  const windowFrom = new Date(incident.startedAt.getTime() - 2 * 3_600_000);
  const windowTo = incident.resolvedAt ?? new Date();
  const [flowRuns, changes, deploys] = await Promise.all([
    prisma.flowRun.findMany({ where: { projectId: incident.projectId, at: { gte: windowFrom, lte: windowTo } }, orderBy: { at: 'asc' }, take: 40, include: { flow: { select: { name: true } } } }),
    prisma.auditEvent.findMany({ where: { projectId: incident.projectId, at: { gte: windowFrom, lte: windowTo } }, orderBy: { at: 'asc' }, take: 60 }).catch(() => []),
    prisma.deployMarker.findMany({ where: { projectId: incident.projectId, at: { gte: windowFrom, lte: windowTo } }, orderBy: { at: 'asc' }, take: 30 }).catch(() => []),
  ]);
  return {
    incident: {
      number: incident.number,
      title: incident.title,
      summary: incident.summary,
      severity: incident.severity,
      origin: incident.origin,
      status: incident.status,
      startedAt: incident.startedAt.toISOString(),
      acknowledgedAt: incident.acknowledgedAt?.toISOString() ?? null,
      resolvedAt: incident.resolvedAt?.toISOString() ?? null,
      minutesToAcknowledge: incident.acknowledgedAt ? Math.round((incident.acknowledgedAt.getTime() - incident.startedAt.getTime()) / 60_000) : null,
      minutesToResolve: incident.resolvedAt ? Math.round((incident.resolvedAt.getTime() - incident.startedAt.getTime()) / 60_000) : null,
      probableRoot: incident.rootResourceId ? (nameOf.get(incident.rootResourceId) ?? null) : null,
    },
    findings: findings.map((finding) => ({
      rule: finding.ruleKey,
      source: finding.source,
      resource: finding.resourceId ? (nameOf.get(finding.resourceId) ?? finding.resourceId) : null,
      subject: finding.subject,
      severity: finding.severity,
      status: finding.status,
      firstSeenAt: finding.firstSeenAt.toISOString(),
      resolvedAt: finding.resolvedAt?.toISOString() ?? null,
      occurrences: finding.occurrences,
      params: finding.params,
      evidence: finding.evidence,
    })),
    timeline: events.map((event) => ({ at: event.at.toISOString(), kind: event.kind, by: event.userId ? (userOf.get(event.userId) ?? null) : null, detail: event.detail })),
    flowRuns: flowRuns.map((run) => ({ at: run.at.toISOString(), flow: run.flow.name, outcome: run.outcome, detail: run.detail })),
    changes: changes.map((change) => ({ at: change.at.toISOString(), kind: change.kind, detail: change.detail })),
    deploys: deploys.map((deploy) => ({
      at: deploy.at.toISOString(),
      resource: deploy.resourceId ? (nameOf.get(deploy.resourceId) ?? deploy.resourceId) : null,
      source: deploy.source,
      version: deploy.version,
      revision: deploy.revision,
      previousRevision: deploy.previousRevision,
      image: deploy.image,
      previousImage: deploy.previousImage,
      description: deploy.description,
      minutesBeforeStart: Math.round((incident.startedAt.getTime() - deploy.at.getTime()) / 60_000),
    })),
  };
}

export async function templateDraft(incident: Incident, locale: Locale): Promise<string> {
  return postmortemTemplate({ title: await incidentTitle(incident, locale), ...factsOf(incident, locale), timeline: await timelineOf(incident, locale) }, postmortemLabels(locale));
}

export interface DraftRequest {
  trigger: 'manual' | 'auto';
  userId?: string | null;
  model?: string | null;
  effort?: Effort | null;
  language?: OutputLanguage | null;
  files?: readonly EngineFile[];
}

function startOfUtcDay(now: number): Date {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

export async function draftPostmortem(incidentId: string, request: DraftRequest): Promise<{ analysisId: string | null; error: string | null }> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return { analysisId: null, error: 'incident.error.missing' };
  if (incident.postmortemStatus === 'drafting') return { analysisId: incident.postmortemAnalysisId, error: null };
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, request.trigger);
  const scope = scopeOf(settings, request.trigger);
  const saved = (await projectClaude(incident.projectId)).processes.postmortem;
  const model = request.model && MODEL_PATTERN.test(request.model.trim()) ? request.model.trim() : (saved?.model ?? scope.model);
  const effort: Effort = request.effort && (EFFORTS as readonly string[]).includes(request.effort) ? request.effort : (saved?.effort ?? scope.effort);
  const language = languageOf(settings, request.trigger, isOutputLanguage(request.language) ? request.language : null);
  let target: StructuredTarget;
  let machine: string | null = null;
  if (engine === 'claude-code') target = { engine: 'claude-code' };
  else if (engine === 'agent') {
    const agent = request.userId ? await readyAgentFor(request.userId) : null;
    if (!agent) return { analysisId: null, error: 'postmortem.error.noAgent' };
    target = { engine: 'agent', agentId: agent.id, machine: agent.name };
    machine = agent.name;
  } else {
    const { key } = await anthropicKey();
    if (!key) return { analysisId: null, error: 'postmortem.error.noKey' };
    target = { engine: 'api', apiKey: key, fallbacks: settings.fallbacks };
  }
  const title = await incidentTitle(incident, language);
  const row = await prisma.analysis.create({
    data: {
      projectId: incident.projectId,
      resourceId: incident.rootResourceId,
      findingId: incident.leadFindingId,
      engine,
      model,
      trigger: request.trigger,
      kind: 'postmortem',
      input: { effort, language, label: title.slice(0, 200), incidentId: incident.id },
      createdById: request.userId ?? null,
    },
  });
  await prisma.incident.update({ where: { id: incident.id }, data: { postmortemStatus: 'drafting', postmortemAnalysisId: row.id } });
  void execute(row.id, incident.id, target, { model, effort, language, history: settings.history, userId: request.userId ?? null, machine, files: request.files ?? [] });
  return { analysisId: row.id, error: null };
}

async function execute(analysisId: string, incidentId: string, target: StructuredTarget, options: { model: string; effort: Effort; language: OutputLanguage; history: boolean; userId: string | null; machine: string | null; files: readonly EngineFile[] }): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return;
  try {
    let context = await buildContext({ projectId: incident.projectId, resourceId: incident.rootResourceId, findingId: incident.leadFindingId, history: options.history });
    context += `\n\n<incident_record>\n${JSON.stringify(await incidentReport(incident), null, 1)}\n</incident_record>`;
    const instruction = `${POSTMORTEM_INSTRUCTION}${options.history ? HISTORY_INSTRUCTION : ''}${languageInstruction(options.language)}`;
    const outcome = await structuredCall({ target, files: options.files, schema: postmortemSchema, jsonSchema: POSTMORTEM_JSON_SCHEMA, jsonShape: POSTMORTEM_JSON_SHAPE, context, instruction, model: options.model, effort: options.effort });
    const markdown = outcome.result ? postmortemMarkdown(outcome.result, postmortemLabels(options.language), factsOf(incident, options.language)) : outcome.text;
    await prisma.analysis.update({
      where: { id: analysisId },
      data: { status: 'SUCCEEDED', finishedAt: new Date(), summary: outcome.result?.summary ?? null, text: markdown, model: outcome.model ?? options.model },
    });
    const current = await prisma.incident.findUnique({ where: { id: incidentId }, select: { postmortemStatus: true, postmortem: true } });
    const keepFinal = current?.postmortemStatus === 'final' && current.postmortem;
    await prisma.incident.update({ where: { id: incidentId }, data: keepFinal ? { postmortemAnalysisId: analysisId } : { postmortem: markdown, postmortemStatus: 'draft', postmortemAnalysisId: analysisId } });
    await addEvent(incidentId, 'postmortem', { state: 'drafted', model: outcome.model ?? options.model, analysisId }, { userId: options.userId });
    await notify({
      projectId: incident.projectId,
      kind: 'postmortem.ready',
      severity: incident.severity,
      titleKey: 'notif.postmortem.ready.title',
      bodyKey: 'notif.postmortem.ready.body',
      params: { number: incident.number, summary: (outcome.result?.summary ?? '').slice(0, 600) },
      link: `${await incidentPath(incident)}#postmortem`,
      analysisId,
      incidentId,
    }).catch(() => undefined);
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysisId }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    const current = await prisma.incident.findUnique({ where: { id: incidentId }, select: { postmortem: true } });
    await prisma.incident.update({ where: { id: incidentId }, data: { postmortemStatus: current?.postmortem ? 'draft' : 'failed' } });
    await addEvent(incidentId, 'postmortem', { state: 'failed', error: message.slice(0, 400), analysisId }, { userId: options.userId });
  }
}

export async function autoPostmortem(incident: Incident, settings: IncidentSettings): Promise<void> {
  if (settings.autoPostmortem === 'off') return;
  if (settings.autoPostmortem === 'crit' && incident.severity !== 'CRIT') return;
  if (incident.postmortem) return;
  const assistant = await assistantSettings();
  const language: Locale = assistant.auto.language;
  const { key } = await anthropicKey();
  const today = await prisma.analysis.count({ where: { trigger: 'auto', reused: false, createdAt: { gte: startOfUtcDay(Date.now()) } } });
  if (key && today < assistant.auto.dailyLimit) {
    const started = await draftPostmortem(incident.id, { trigger: 'auto', language });
    if (!started.error) return;
  }
  await prisma.incident.update({ where: { id: incident.id }, data: { postmortem: await templateDraft(incident, language), postmortemStatus: 'draft' } });
  await addEvent(incident.id, 'postmortem', { state: 'template' });
}

export async function savePostmortem(incidentId: string, markdown: string, status: 'draft' | 'final', userId: string): Promise<void> {
  await prisma.incident.update({ where: { id: incidentId }, data: { postmortem: markdown, postmortemStatus: status } });
  await addEvent(incidentId, 'postmortem', { state: status === 'final' ? 'finalized' : 'edited' }, { userId });
}

export async function startTemplate(incidentId: string, locale: Locale, userId: string): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return;
  await prisma.incident.update({ where: { id: incidentId }, data: { postmortem: await templateDraft(incident, locale), postmortemStatus: 'draft' } });
  await addEvent(incidentId, 'postmortem', { state: 'template' }, { userId });
}
