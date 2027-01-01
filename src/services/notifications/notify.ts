import type { Severity } from '@prisma/client';
import type { NotificationKind } from '@/core/notifications/types';
import type { SlackFact, SlackSection } from '@/core/notifications/types';
import { channelWants, notificationTime, tellsEnd, topicOf } from '@/core/notifications/types';
import { readChannelConfig } from '@/core/notifications/channels';
import { channelTakes, deliver } from './deliver';
import { ruleMeta } from '@/core/rules/catalog';
import { IMPORT_RULE, OWN_RULE } from '@/core/security/results';
import { prisma } from '@/services/db/client';
import { incidentTitle } from './incident-names';
import { decryptSecret } from '@/services/auth/crypto';
import { publicUrl } from '@/services/paths';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE, NUMBER_LOCALE, isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { describeError } from '@/core/format/errors';
import { plainText } from '@/core/markdown/plain';

export interface NotifyInput {
  projectId: string;
  kind: NotificationKind;
  severity: Severity;
  titleKey: string;
  bodyKey?: string;
  params: Record<string, string | number>;
  /** A path inside wizmoni, such as `/p/payments/insights`. */
  link?: string;
  findingId?: string;
  analysisId?: string;
  /** Steps to take, already written for the reader: an action plan from Claude or a stored playbook. */
  actions?: NotificationActions | null;
  /** Deliver only to these channels, as a test of one channel does. */
  channelIds?: string[];
  direct?: boolean;
  incidentId?: string | null;
  /** What the message that opens something and the one that ends it have in common, so that a pager keeps them as one alert. */
  alert?: string;
  found?: NotifiedFinding[];
  files?: NotifiedFiles;
}

export interface NotifiedFiles {
  titleKey: string;
  params?: Record<string, string | number>;
  links: { format: string; url: string }[];
}

export interface NotifiedFinding {
  ruleKey: string;
  severity: Severity;
  params: Record<string, string | number>;
  resource: string;
}

export interface IncidentMessageDetail {
  id: string;
  number: number;
  status: string;
  title: string | null;
  leadRuleKey: string | null;
  leadParams: Record<string, string | number>;
  startedAt: Date;
  resolvedAt: Date | null;
  root: string | null;
  findings: number;
  activeFindings: number;
  owner: string | null;
  ackUrl: string | null;
}

type IncidentLoader = (incidentId: string) => Promise<IncidentMessageDetail | null>;
let incidentLoader: IncidentLoader | null = null;

export function setIncidentLoader(loader: IncidentLoader): void {
  incidentLoader = loader;
}

export interface NotificationActions {
  source: 'playbook' | 'analysis' | 'rule';
  summary?: string;
  risk?: string;
  steps: { title: string; detail?: string; urgency?: string }[];
  watch?: string[];
  model?: string | null;
  reused?: boolean;
}

/** Post a message to a Slack incoming webhook. */
export async function postSlack(webhookUrl: string, payload: { text: string; blocks?: object[] }): Promise<void> {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Slack answered ${response.status} ${text.slice(0, 120)}`);
  }
}

/**
 * Create the in-app notification and hand it to every channel of the project that wants
 * it. A channel that fails is recorded on the delivery; it never stops the others.
 */
export async function notify(input: NotifyInput): Promise<void> {
  const project = await prisma.project.findUnique({ where: { id: input.projectId } });
  if (!project) return;
  const notification = await prisma.notification.create({
    data: {
      projectId: input.projectId,
      kind: input.kind,
      severity: input.severity,
      titleKey: input.titleKey,
      bodyKey: input.bodyKey ?? null,
      params: input.params,
      link: input.link ?? null,
      findingId: input.findingId ?? null,
      analysisId: input.analysisId ?? null,
      actions: input.actions ? (input.actions as object) : undefined,
      incidentId: input.incidentId ?? null,
    },
  });

  if (!input.channelIds && input.kind === 'incident.page') return;
  const channels = await prisma.notificationChannel.findMany({
    where: { projectId: input.projectId, ...(input.channelIds ? { id: { in: input.channelIds }, ...(input.kind === 'channel.test' ? {} : { enabled: true }) } : { enabled: true }) },
  });
  if (!channels.length) return;
  const finding = input.findingId ? await prisma.finding.findUnique({ where: { id: input.findingId }, include: { resource: { select: { name: true, kind: true } } } }) : null;
  const incident = input.incidentId && incidentLoader ? await incidentLoader(input.incidentId).catch(() => null) : null;
  const topic = topicOf(finding?.ruleKey);
  const direct = input.direct === true && input.channelIds !== undefined;

  for (const channel of channels) {
    const kinds = Array.isArray(channel.kinds) ? (channel.kinds as string[]) : [];
    if (!direct && !channelWants({ minSeverity: channel.minSeverity, kinds }, input.kind, input.severity, topic)) continue;
    const config = readChannelConfig(channel.kind, decryptSecret(channel.secret));
    if (config && !channelTakes(config, input.kind)) continue;
    let ok = true;
    let error: string | null = null;
    try {
      if (!config) throw new Error('The channel settings cannot be read. Was AUTH_SECRET changed?');
      const locale: Locale = isLocale(channel.locale) ? channel.locale : DEFAULT_LOCALE;
      const message = messageFor(locale, input, project, notification.createdAt, finding, incident);
      await deliver(config, message, {
        notificationId: notification.id,
        kind: input.kind,
        severity: input.severity,
        at: notification.createdAt,
        project: { name: project.name, slug: project.slug },
        incidentId: input.incidentId ?? null,
        findingId: input.findingId ?? null,
        resource: finding?.resource?.name ?? (typeof input.params.resource === 'string' ? input.params.resource : null),
        alert: input.alert ?? null,
      });
    } catch (failure) {
      ok = false;
      error = describeError(failure);
    }
    await prisma.notificationDelivery.create({
      data: { notificationId: notification.id, channelId: channel.id, ok, error },
    });
  }
}

const EXPLAINED = new Set<NotificationKind>(['finding.opened', 'finding.escalated', 'incident.opened', 'incident.escalated', 'incident.reopened', 'incident.page']);

type FindingDetail = { ruleKey: string; subject: string; firstSeenAt: Date; occurrences: number; evidence?: unknown; resource: { name: string; kind: string } | null } | null;

/** One notification written for one channel's language: what happened, where, what it means and what to do. */
export function messageFor(locale: Locale, input: NotifyInput, project: { name: string; environment: string }, at: Date, finding: FindingDetail, incident: IncidentMessageDetail | null = null) {
  const t = (key: string, params?: Record<string, string | number>, fallback = '') => translateDynamic(locale, key, params, fallback);
  const when = notificationTime(at, NUMBER_LOCALE[locale]);
  const params = incident ? { ...input.params, number: incident.number, title: incidentTitle(locale, incident) } : input.params;
  const facts: SlackFact[] = [
    { label: t('notif.slack.field.severity'), value: tellsEnd(input.kind) ? t('notif.slack.wasSeverity', { severity: t(`severity.${input.severity}`, undefined, input.severity) }) : t(`severity.${input.severity}`, undefined, input.severity) },
    { label: t('notif.slack.field.project'), value: `${project.name} · ${t(`project.env.${project.environment}`, undefined, project.environment)}` },
  ];
  const sections: SlackSection[] = [];
  const resource = finding?.resource?.name ?? (typeof input.params.resource === 'string' ? input.params.resource : '');
  if (resource) facts.push({ label: t('notif.slack.field.resource'), value: finding?.resource ? `${resource} · ${t(`kind.${finding.resource.kind}`, undefined, finding.resource.kind)}` : resource });
  if (finding) {
    const rule = ruleMeta(finding.ruleKey);
    facts.push({ label: t('notif.slack.field.subject'), value: finding.subject });
    if (rule) facts.push({ label: t('notif.slack.field.category'), value: t(`category.${rule.category}`, undefined, rule.category) });
    facts.push(...attackFactsOf(t, finding));
    if (input.kind !== 'finding.opened' && !incident) facts.push({ label: t('notif.slack.field.since'), value: notificationTime(finding.firstSeenAt, NUMBER_LOCALE[locale]) });
    if (rule && EXPLAINED.has(input.kind)) {
      sections.push({ heading: t('notif.slack.means'), lines: [t(`rule.${finding.ruleKey}.about`, input.params)].filter(Boolean) });
      if (!input.actions?.steps.length) {
        const fixes = Array.from({ length: rule.fixes }, (_, index) => t(`rule.${finding.ruleKey}.fix.${index + 1}`, input.params)).filter(Boolean);
        sections.push({ heading: t('notif.slack.todo'), lines: fixes, numbered: true });
      }
    }
  }
  if (input.actions?.steps.length) sections.push(...actionSections(t, input.actions));
  if (input.found?.length) sections.push(...foundSections(t, input.found));
  if (typeof input.params.policy === 'string') facts.push({ label: t('notif.slack.field.policy'), value: input.params.policy });
  if (typeof input.params.flow === 'string') facts.push({ label: t('notif.slack.field.flow'), value: input.params.flow });
  if (input.kind === 'backup.failed' || input.kind === 'backup.overdue') sections.push({ heading: t('notif.slack.todo'), lines: [t('notif.backup.todo.1'), t('notif.backup.todo.2')], numbered: true });
  if (input.kind === 'flow.failed') sections.push({ heading: t('notif.slack.todo'), lines: [t('notif.flow.todo.1'), t('notif.flow.todo.2')], numbered: true });
  if (input.kind === 'test.failed') sections.push({ heading: t('notif.slack.todo'), lines: [t('notif.test.todo.1'), t('notif.test.todo.2')], numbered: true });
  if (input.kind === 'test.skipped') sections.push({ heading: t('notif.slack.todo'), lines: [t('notif.test.skippedTodo.1'), t('notif.test.skippedTodo.2')], numbered: true });
  if (incident) {
    facts.unshift({ label: t('notif.slack.field.incident'), value: `#${incident.number} · ${t(`incident.status.${incident.status}`, undefined, incident.status)}` });
    if (incident.root) facts.push({ label: t('notif.slack.field.root'), value: incident.root });
    facts.push({ label: t('notif.slack.field.findings'), value: t('notif.slack.findingsCount', { active: incident.activeFindings, total: incident.findings }) });
    if (incident.owner) facts.push({ label: t('notif.slack.field.owner'), value: incident.owner });
    if (input.kind !== 'incident.opened') facts.push({ label: t('notif.slack.field.since'), value: notificationTime(incident.startedAt, NUMBER_LOCALE[locale]) });
    if (incident.resolvedAt) {
      const minutes = Math.max(1, Math.round((incident.resolvedAt.getTime() - incident.startedAt.getTime()) / 60_000));
      facts.push({ label: t('notif.slack.field.duration'), value: t('notif.slack.minutes', { count: minutes }) });
    }
    const paged = input.params.paged;
    if (typeof paged === 'string' && paged) sections.unshift({ heading: t('notif.slack.paged'), lines: [paged.startsWith('msg:') ? t(paged.slice(4), input.params, paged) : paged] });
  }
  facts.push({ label: t('notif.slack.field.when'), value: when });
  const resolved = tellsEnd(input.kind);
  const ackable = incident && incident.ackUrl && incident.status === 'OPEN' && ['incident.opened', 'incident.escalated', 'incident.reopened', 'incident.page'].includes(input.kind);
  return {
    severity: input.severity,
    emoji: resolved ? ':white_check_mark:' : input.kind === 'incident.acknowledged' ? ':eyes:' : undefined,
    severityLabel: resolved ? t('notif.slack.resolved') : t(`severity.${input.severity}`, undefined, input.severity),
    kindLabel: t(`notif.kind.${input.kind}`, undefined, input.kind),
    project: project.name,
    title: t(input.titleKey, params, input.titleKey),
    body: input.bodyKey ? t(input.bodyKey, params) : undefined,
    facts,
    sections,
    link: input.link ? publicUrl(input.link) : undefined,
    linkLabel: t(incident ? 'notif.slack.openIncident' : 'notif.slack.open', undefined, 'Open in wizmoni'),
    extraLink: ackable
      ? { url: incident?.ackUrl ?? '', label: t('notif.slack.acknowledge') }
      : finding && !resolved && input.link && !incident
        ? { url: publicUrl(`${input.link}${input.link.includes('?') ? '&' : '?'}analyse=1`) ?? '', label: t('notif.slack.analyse') }
        : undefined,
    ...(input.files?.links.length ? { files: { title: t(input.files.titleKey, input.files.params), links: input.files.links.map((file) => ({ url: file.url, label: t(`files.format.${file.format}`, undefined, file.format.toUpperCase()) })) } } : {}),
    footer: t('notif.slack.footer', { kind: input.kind }),
  };
}

type Say = (key: string, params?: Record<string, string | number>, fallback?: string) => string;

function attackFactsOf(t: Say, finding: NonNullable<FindingDetail>): SlackFact[] {
  if (!finding.ruleKey.startsWith('security.attack.')) return [];
  const evidence = (finding.evidence ?? {}) as { sources?: { address?: unknown; requests?: unknown }[]; routes?: { path?: unknown }[] };
  const sources = (Array.isArray(evidence.sources) ? evidence.sources : []).slice(0, 5).flatMap((source) => (source.address ? [`${String(source.address)} (${Number(source.requests) || 0})`] : []));
  const routes = (Array.isArray(evidence.routes) ? evidence.routes : []).slice(0, 5).flatMap((route) => (route.path ? [String(route.path).slice(0, 80)] : []));
  return [
    ...(sources.length ? [{ label: t('notif.slack.field.sources'), value: sources.join('\n') }] : []),
    ...(routes.length ? [{ label: t('notif.slack.field.routes'), value: routes.join('\n') }] : []),
  ];
}

function foundTitle(t: Say, item: NotifiedFinding): string {
  const { name } = item.params;
  if ((item.ruleKey === OWN_RULE || item.ruleKey === IMPORT_RULE) && typeof name === 'string' && name) return name;
  return t(`rule.${item.ruleKey}.title`, item.params, item.ruleKey);
}

function foundSections(t: Say, found: readonly NotifiedFinding[]): SlackSection[] {
  const lines = found.map((item) => `${t(`severity.${item.severity}`, undefined, item.severity)} · ${foundTitle(t, item)} — ${item.resource}`);
  const first = [...new Map(found.map((item) => [item.ruleKey, item])).values()].slice(0, 4).flatMap((item) => t(`rule.${item.ruleKey}.fix.1`, item.params) || []);
  return [
    { heading: t('notif.security.scan.new'), lines },
    { heading: t('notif.slack.todo'), lines: first, numbered: true },
  ];
}

const STEP_MAX = 420;

/** The plan as Slack shows it: what Claude (or the stored playbook) concluded, the numbered steps, and what to watch. */
function actionSections(t: (key: string, params?: Record<string, string | number>, fallback?: string) => string, actions: NotificationActions): SlackSection[] {
  const sections: SlackSection[] = [];
  const by = actions.source === 'playbook' ? t('notif.slack.byPlaybook') : actions.source === 'analysis' ? t('notif.slack.byClaude', { model: actions.model ?? 'Claude' }) : '';
  const summary = plainText(actions.summary ?? '');
  if (summary) sections.push({ heading: t('notif.slack.assessment'), lines: [actions.risk ? `${summary} (${t('notif.slack.risk', { risk: t(`analysis.risk.${actions.risk}`, undefined, actions.risk) })})` : summary] });
  sections.push({
    heading: by ? `${t('notif.slack.plan')} · ${by}` : t('notif.slack.plan'),
    lines: actions.steps.slice(0, 6).map((step) => {
      const urgency = step.urgency ? `[${t(`analysis.urgency.${step.urgency}`, undefined, step.urgency)}] ` : '';
      const [title, detail] = [plainText(step.title), plainText(step.detail ?? '')];
      const text = detail ? `${urgency}${title}: ${detail}` : `${urgency}${title}`;
      return text.length > STEP_MAX ? `${text.slice(0, STEP_MAX - 1)}…` : text;
    }),
    numbered: true,
  });
  if (actions.watch?.length) sections.push({ heading: t('notif.slack.watch'), lines: actions.watch.slice(0, 5).map(plainText) });
  return sections;
}

export async function unreadCount(projectId: string): Promise<number> {
  return prisma.notification.count({ where: { projectId, readAt: null } });
}

export async function markRead(projectId: string, ids?: string[]): Promise<void> {
  await prisma.notification.updateMany({
    where: { projectId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
}

export async function pruneNotifications(days: number): Promise<void> {
  await prisma.notification.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - days * 86_400_000) } } });
}
