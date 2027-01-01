import type { Severity } from '../rules/types';
import { severityRank } from '../rules/types';

export const NOTIFICATION_KINDS = [
  'finding.opened',
  'finding.escalated',
  'finding.resolved',
  'incident.opened',
  'incident.escalated',
  'incident.reopened',
  'incident.acknowledged',
  'incident.resolved',
  'incident.page',
  'incident.update',
  'postmortem.ready',
  'analysis.ready',
  'assistant.review',
  'backup.failed',
  'backup.succeeded',
  'backup.overdue',
  'flow.acted',
  'flow.dry_run',
  'flow.failed',
  'change.traffic',
  'change.rollout',
  'change.revision',
  'change.execution',
  'change.certificate',
  'delivery.approval',
  'delivery.failed',
  'delivery.deployed',
  'delivery.regression',
  'environment.approval',
  'environment.drift',
  'test.failed',
  'test.skipped',
  'licence.ending',
  'licence.ended',
  'release.available',
  'upgrade.approval',
  'upgrade.done',
  'upgrade.failed',
  'installation.silent',
  'installation.machine',
  'remote.opened',
  'remote.changed',
  'remote.away',
  'security.breach',
  'security.attack',
  'security.finding',
  'security.scan',
  'blocking.failed',
  'blocking.restored',
  'channel.test',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** The kinds a channel can choose from, in the groups the channel form shows. A test always goes through. */
export const NOTIFICATION_GROUPS: readonly { key: string; kinds: readonly NotificationKind[] }[] = [
  { key: 'findings', kinds: ['finding.opened', 'finding.escalated', 'finding.resolved'] },
  { key: 'incidents', kinds: ['incident.opened', 'incident.escalated', 'incident.reopened', 'incident.acknowledged', 'incident.resolved', 'incident.update', 'postmortem.ready'] },
  { key: 'security', kinds: ['security.breach', 'security.attack', 'security.scan', 'security.finding', 'blocking.failed', 'blocking.restored'] },
  { key: 'assistant', kinds: ['analysis.ready', 'assistant.review'] },
  { key: 'backups', kinds: ['backup.failed', 'backup.overdue', 'backup.succeeded'] },
  { key: 'flows', kinds: ['flow.failed', 'flow.acted', 'flow.dry_run'] },
  { key: 'changes', kinds: ['change.traffic', 'change.rollout', 'change.revision', 'change.execution', 'change.certificate'] },
  { key: 'delivery', kinds: ['delivery.approval', 'delivery.failed', 'delivery.deployed', 'delivery.regression'] },
  { key: 'environments', kinds: ['environment.approval', 'environment.drift'] },
  { key: 'tests', kinds: ['test.failed', 'test.skipped'] },
  { key: 'onprem', kinds: ['licence.ending', 'licence.ended', 'release.available', 'upgrade.approval', 'upgrade.failed', 'upgrade.done', 'installation.silent', 'installation.machine', 'remote.opened', 'remote.changed', 'remote.away'] },
];

export const SELECTABLE_KINDS: readonly NotificationKind[] = NOTIFICATION_GROUPS.flatMap((group) => group.kinds);

const ENDINGS: ReadonlySet<string> = new Set<NotificationKind>(['finding.resolved', 'incident.resolved', 'blocking.restored']);

/** Whether a message says that something is over, which is shown as good news whatever its severity was. */
export function tellsEnd(kind: string): boolean {
  return ENDINGS.has(kind);
}

const KIND_ALIAS: Partial<Record<NotificationKind, NotificationKind>> = {
  'incident.opened': 'finding.opened',
  'incident.escalated': 'finding.escalated',
  'incident.reopened': 'finding.escalated',
  'incident.resolved': 'finding.resolved',
};

export function topicOf(ruleKey: string | null | undefined): NotificationKind | null {
  if (!ruleKey?.startsWith('security.')) return null;
  if (ruleKey === 'security.attack.breach') return 'security.breach';
  return ruleKey.startsWith('security.attack.') ? 'security.attack' : 'security.finding';
}

/** Whether a channel with this filter takes a message of this kind and severity. */
export function channelWants(channel: { minSeverity: Severity; kinds: readonly string[] }, kind: NotificationKind, severity: Severity, topic: NotificationKind | null = null): boolean {
  if (kind === 'channel.test' || kind === 'incident.page') return true;
  if (severityRank(severity) < severityRank(channel.minSeverity)) return false;
  if (channel.kinds.length === 0 || channel.kinds.includes(kind) || (topic !== null && channel.kinds.includes(topic))) return true;
  const alias = KIND_ALIAS[kind];
  return alias ? channel.kinds.includes(alias) : false;
}

const EMOJI: Record<Severity, string> = {
  INFO: ':information_source:',
  WARN: ':warning:',
  CRIT: ':rotating_light:',
};

export interface SlackFact {
  label: string;
  value: string;
}

export interface SlackSection {
  heading: string;
  lines: string[];
  numbered?: boolean;
}

export interface SlackMessageInput {
  severity: Severity;
  /** Replaces the severity's emoji, as the all-clear of a resolved finding does. */
  emoji?: string;
  severityLabel: string;
  kindLabel: string;
  project: string;
  title: string;
  body?: string;
  facts: SlackFact[];
  sections: SlackSection[];
  link?: string;
  linkLabel: string;
  /** A second button, such as one that opens the finding ready for a Claude analysis. */
  extraLink?: { url: string; label: string };
  files?: MessageFiles;
  footer: string;
}

export interface MessageFiles {
  title: string;
  links: { url: string; label: string }[];
}

const SLACK_TEXT_MAX = 2900;

/** A moment as a reader expects it, with the time zone named, since a channel's readers may be anywhere. */
export function notificationTime(at: Date, numberLocale: string, withZone = true): string {
  return new Intl.DateTimeFormat(numberLocale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(withZone ? { timeZoneName: 'short' as const } : {}),
  }).format(at);
}

function clip(text: string, max = SLACK_TEXT_MAX): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * What a Slack incoming webhook receives: a header with the severity, what happened and
 * where, the facts as fields, what the finding means and what to do, and a button back to
 * wizmoni. `text` carries the same in one line for the notification banner and for
 * clients that do not draw blocks.
 */
export function slackPayload(input: SlackMessageInput): { text: string; blocks: object[] } {
  const emoji = input.emoji ?? EMOJI[input.severity];
  const blocks: object[] = [
    { type: 'header', text: { type: 'plain_text', text: clip(`${emoji} ${input.title}`, 150), emoji: true } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: `*${escapeSlack(input.severityLabel)}* · ${escapeSlack(input.kindLabel)} · _${escapeSlack(input.project)}_` }] },
  ];
  if (input.body) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: clip(escapeSlack(input.body)) } });
  const facts = input.facts.filter((fact) => fact.value).slice(0, 10);
  if (facts.length) blocks.push({ type: 'section', fields: facts.map((fact) => ({ type: 'mrkdwn', text: clip(`*${escapeSlack(fact.label)}*\n${escapeSlack(fact.value)}`, 1900) })) });
  for (const section of input.sections.filter((item) => item.lines.length)) {
    const lines = section.lines.map((line, index) => `${section.numbered ? `${index + 1}.` : '•'} ${escapeSlack(line)}`);
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: clip(`*${escapeSlack(section.heading)}*\n${lines.join('\n')}`) } });
  }
  if (input.files?.links.length) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: clip(`*${escapeSlack(input.files.title)}*\n${input.files.links.map((file) => `<${file.url}|${escapeSlack(file.label)}>`).join(' · ')}`) } });
  const buttons: object[] = [];
  if (input.link && /^https?:\/\//.test(input.link)) {
    buttons.push({ type: 'button', text: { type: 'plain_text', text: clip(input.linkLabel, 75) }, url: input.link, ...(input.emoji ? {} : input.severity === 'CRIT' ? { style: 'danger' } : { style: 'primary' }) });
  }
  if (input.extraLink && /^https?:\/\//.test(input.extraLink.url)) {
    buttons.push({ type: 'button', text: { type: 'plain_text', text: clip(input.extraLink.label, 75) }, url: input.extraLink.url });
  }
  if (buttons.length) blocks.push({ type: 'actions', elements: buttons });
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escapeSlack(input.footer) }] });
  const summary = [`${emoji} *${escapeSlack(input.title)}* · _${escapeSlack(input.project)}_`];
  if (input.body) summary.push(escapeSlack(input.body));
  if (input.link) summary.push(`<${input.link}|${escapeSlack(input.linkLabel)}>`);
  return { text: clip(summary.join('\n')), blocks };
}

function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
