import type { Severity } from '@prisma/client';
import type { NotificationKind } from '@/core/notifications/types';
import type { SlackFact, SlackSection } from '@/core/notifications/types';
import { channelWants, notificationTime, slackPayload } from '@/core/notifications/types';
import { ruleByKey } from '@/core/rules/catalog';
import { prisma } from '@/services/db/client';
import { decryptSecret } from '@/services/auth/crypto';
import { publicUrl } from '@/services/paths';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE, NUMBER_LOCALE, isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { describeError } from '@/core/format/errors';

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
    },
  });

  const channels = await prisma.notificationChannel.findMany({
    where: { projectId: input.projectId, ...(input.channelIds ? { id: { in: input.channelIds } } : { enabled: true }) },
  });
  if (!channels.length) return;
  const finding = input.findingId ? await prisma.finding.findUnique({ where: { id: input.findingId }, include: { resource: { select: { name: true, kind: true } } } }) : null;

  for (const channel of channels) {
    const kinds = Array.isArray(channel.kinds) ? (channel.kinds as string[]) : [];
    if (!channelWants({ minSeverity: channel.minSeverity, kinds }, input.kind, input.severity)) continue;
    let ok = true;
    let error: string | null = null;
    try {
      const webhook = decryptSecret(channel.secret);
      if (!webhook) throw new Error('The webhook address cannot be read. Was AUTH_SECRET changed?');
      const locale: Locale = isLocale(channel.locale) ? channel.locale : DEFAULT_LOCALE;
      await postSlack(webhook, slackPayload(messageFor(locale, input, project, notification.createdAt, finding)));
    } catch (failure) {
      ok = false;
      error = describeError(failure);
    }
    await prisma.notificationDelivery.create({
      data: { notificationId: notification.id, channelId: channel.id, ok, error },
    });
  }
}

type FindingDetail = { ruleKey: string; subject: string; firstSeenAt: Date; occurrences: number; resource: { name: string; kind: string } | null } | null;

/** One notification written for one channel's language: what happened, where, what it means and what to do. */
export function messageFor(locale: Locale, input: NotifyInput, project: { name: string; environment: string }, at: Date, finding: FindingDetail) {
  const t = (key: string, params?: Record<string, string | number>, fallback = '') => translateDynamic(locale, key, params, fallback);
  const when = notificationTime(at, NUMBER_LOCALE[locale]);
  const facts: SlackFact[] = [
    { label: t('notif.slack.field.severity'), value: input.kind === 'finding.resolved' ? t('notif.slack.wasSeverity', { severity: t(`severity.${input.severity}`, undefined, input.severity) }) : t(`severity.${input.severity}`, undefined, input.severity) },
    { label: t('notif.slack.field.project'), value: `${project.name} · ${t(`project.env.${project.environment}`, undefined, project.environment)}` },
  ];
  const sections: SlackSection[] = [];
  const resource = finding?.resource?.name ?? (typeof input.params.resource === 'string' ? input.params.resource : '');
  if (resource) facts.push({ label: t('notif.slack.field.resource'), value: finding?.resource ? `${resource} · ${t(`kind.${finding.resource.kind}`, undefined, finding.resource.kind)}` : resource });
  if (finding) {
    const rule = ruleByKey(finding.ruleKey);
    facts.push({ label: t('notif.slack.field.subject'), value: finding.subject });
    if (rule) facts.push({ label: t('notif.slack.field.category'), value: t(`category.${rule.category}`, undefined, rule.category) });
    if (input.kind !== 'finding.opened') facts.push({ label: t('notif.slack.field.since'), value: notificationTime(finding.firstSeenAt, NUMBER_LOCALE[locale]) });
    if (rule && input.kind !== 'finding.resolved') {
      sections.push({ heading: t('notif.slack.means'), lines: [t(`rule.${rule.key}.about`, input.params)].filter(Boolean) });
      if (!input.actions?.steps.length) {
        const fixes = Array.from({ length: rule.fixes }, (_, index) => t(`rule.${rule.key}.fix.${index + 1}`, input.params)).filter(Boolean);
        sections.push({ heading: t('notif.slack.todo'), lines: fixes, numbered: true });
      }
    }
  }
  if (input.actions?.steps.length) sections.push(...actionSections(t, input.actions));
  if (typeof input.params.policy === 'string') facts.push({ label: t('notif.slack.field.policy'), value: input.params.policy });
  if (typeof input.params.flow === 'string') facts.push({ label: t('notif.slack.field.flow'), value: input.params.flow });
  if (input.kind === 'backup.failed' || input.kind === 'backup.overdue') sections.push({ heading: t('notif.slack.todo'), lines: [t('notif.backup.todo.1'), t('notif.backup.todo.2')], numbered: true });
  if (input.kind === 'flow.failed') sections.push({ heading: t('notif.slack.todo'), lines: [t('notif.flow.todo.1'), t('notif.flow.todo.2')], numbered: true });
  facts.push({ label: t('notif.slack.field.when'), value: when });
  const resolved = input.kind === 'finding.resolved';
  return {
    severity: input.severity,
    emoji: resolved ? ':white_check_mark:' : undefined,
    severityLabel: resolved ? t('notif.slack.resolved') : t(`severity.${input.severity}`, undefined, input.severity),
    kindLabel: t(`notif.kind.${input.kind}`, undefined, input.kind),
    project: project.name,
    title: t(input.titleKey, input.params, input.titleKey),
    body: input.bodyKey ? t(input.bodyKey, input.params) : undefined,
    facts,
    sections,
    link: input.link ? publicUrl(input.link) : undefined,
    linkLabel: t('notif.slack.open', undefined, 'Open in wizmoni'),
    extraLink:
      finding && input.kind !== 'finding.resolved' && input.link
        ? { url: publicUrl(`${input.link}${input.link.includes('?') ? '&' : '?'}analyse=1`) ?? '', label: t('notif.slack.analyse') }
        : undefined,
    footer: t('notif.slack.footer', { kind: input.kind }),
  };
}

const STEP_MAX = 420;

/** The plan as Slack shows it: what Claude (or the stored playbook) concluded, the numbered steps, and what to watch. */
function actionSections(t: (key: string, params?: Record<string, string | number>, fallback?: string) => string, actions: NotificationActions): SlackSection[] {
  const sections: SlackSection[] = [];
  const by = actions.source === 'playbook' ? t('notif.slack.byPlaybook') : actions.source === 'analysis' ? t('notif.slack.byClaude', { model: actions.model ?? 'Claude' }) : '';
  if (actions.summary) sections.push({ heading: t('notif.slack.assessment'), lines: [actions.risk ? `${actions.summary} (${t('notif.slack.risk', { risk: t(`analysis.risk.${actions.risk}`, undefined, actions.risk) })})` : actions.summary] });
  sections.push({
    heading: by ? `${t('notif.slack.plan')} · ${by}` : t('notif.slack.plan'),
    lines: actions.steps.slice(0, 6).map((step) => {
      const urgency = step.urgency ? `[${t(`analysis.urgency.${step.urgency}`, undefined, step.urgency)}] ` : '';
      const text = step.detail ? `${urgency}${step.title}: ${step.detail}` : `${urgency}${step.title}`;
      return text.length > STEP_MAX ? `${text.slice(0, STEP_MAX - 1)}…` : text;
    }),
    numbered: true,
  });
  if (actions.watch?.length) sections.push({ heading: t('notif.slack.watch'), lines: actions.watch.slice(0, 5) });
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
