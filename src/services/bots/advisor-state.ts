import type { BotChannel } from '@prisma/client';
import { inPool } from '@/core/async/pool';
import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import { blocking, checkFlow, isPublicBase } from '@/core/botflow/check';
import { timingLine } from '@/core/botflow/digest';
import type { FlowForm } from '@/core/botflow/model';
import { shapeOf, stepById } from '@/core/botflow/model';
import { phaseOf } from '@/core/botflow/schedule';
import type { AdviceBot, AdviceChannel, AdviceFlow } from '@/core/bots/advice';
import { ADVICE_FIELDS } from '@/core/bots/advice';
import type { BotGap } from '@/core/bots/gaps';
import { botGaps } from '@/core/bots/gaps';
import type { BotProvider } from '@/core/bots/model';
import { dayKey } from '@/core/bots/model';
import { meetSettingsSchema } from '@/core/meet/model';
import { slackStoredSchema } from '@/core/slack/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { numberLabel, whatsappStoredSchema } from '@/core/whatsapp/model';
import { publishableKeysFor } from '@/services/api/keys';
import { liveApiServers } from '@/services/api/servers';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { anthropicKey } from '@/services/settings/settings';
import { ADVICE_FIELD_KEY } from '@/shared/i18n/bot-texts';
import { issueText, stepName } from '@/shared/i18n/flow-texts';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { messageAmount, talkAmount } from './amounts';
import { channelSettings } from './channels';
import type { OtherFlow } from './flow-views';
import { checkContextOf, numbersOf, otherFlow, setupOf } from './flow-views';
import type { FlowRecord } from './flows';
import { flowReach, flowRecord, flowStats } from './flows';
import { botRecord, grantView, knowledgeView } from './repo';
import { jobsOn } from './views';

export const ADVICE_BOTS_MAX = 40;
const PROBLEMS_MAX = 20;
const WEEK_MS = 7 * 86_400_000;
const AT_ONCE = 4;

export interface AdviceSight {
  access: boolean;
  channels: boolean;
  flows: boolean;
  knowledge: boolean;
  sources: boolean;
}

export function adviceSight(access: Access): AdviceSight {
  return {
    access: allows(access, 'bots.manage'),
    channels: allows(access, 'bots.channels'),
    flows: allows(access, 'bots.flows'),
    knowledge: allows(access, 'bots.knowledge'),
    sources: allows(access, 'bots.sources'),
  };
}

export interface OpenFlow {
  id: string;
  form: FlowForm;
}

export interface AdviceState {
  bot: AdviceBot;
  gaps: BotGap[];
}

const LABELS: Record<string, MessageKey> = {
  'tab.identity': 'bots.tab.identity',
  'tab.claude': 'bots.tab.claude',
  'tab.flows': 'bots.tab.flows',
  'tab.access': 'bots.tab.access',
  'tab.knowledge': 'bots.tab.knowledge',
  'tab.sources': 'bots.tab.sources',
  'tab.channels': 'bots.tab.channels',
  'tab.conversations': 'bots.tab.conversations',
  'tab.meetings': 'bots.tab.meetings',
  'flow.new': 'botflow.list.add',
  'flow.turn_on': 'botflow.list.turnOn',
  'flow.turn_off': 'botflow.list.turnOff',
  'editor.save': 'botflow.editor.save',
  'editor.publish': 'botflow.editor.publish',
  'editor.step': 'botflow.tab.step',
  'editor.settings': 'botflow.tab.settings',
  'editor.checks': 'botflow.tab.checks',
  'editor.try': 'botflow.tab.try',
  'try.preview': 'botflow.try.mode.sim',
  'try.real_test': 'botflow.try.mode.live',
  'flow.schedule': 'botflow.timing.menu',
  'flow.pause': 'botflow.pause.menu',
  'flow.resume': 'botflow.pause.resume',
  'step.message': 'botflow.kind.message',
  'step.ask': 'botflow.kind.ask',
  'step.form': 'botflow.kind.form',
  'step.template': 'botflow.kind.template',
  'step.branch': 'botflow.kind.branch',
  'step.set': 'botflow.kind.set',
  'step.request': 'botflow.kind.request',
  'step.claude': 'botflow.kind.claude',
  'step.wait': 'botflow.kind.wait',
  'step.verify': 'botflow.kind.verify',
  'step.notify': 'botflow.kind.notify',
  'step.handoff': 'botflow.kind.handoff',
  'step.flow': 'botflow.kind.flow',
  'step.end': 'botflow.kind.end',
  'outside.claude': 'botflow.mode.claude',
  'outside.flows': 'botflow.mode.flows',
};

export function adviceLabels(t: Translator): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(LABELS).map(([name, key]) => [name, t(key)])),
    ...Object.fromEntries(ADVICE_FIELDS.map((field) => [`setting.${field}`, t(ADVICE_FIELD_KEY[field])])),
  };
}

export function gapText(gap: BotGap, t: Translator): string {
  return t(gap.key as MessageKey, gap.params);
}

const WEB_LOOK = { signed: 'only people the site has signed in', anyone: 'every visitor of the site' } as const;

function channelOf(row: BotChannel, unreachable: AdviceChannel['unreachable']): AdviceChannel {
  const base = { provider: row.provider as BotProvider, enabled: row.enabled, status: row.status, error: row.lastError, needsKeys: !row.secret };
  if (row.provider === 'whatsapp') {
    const settings = channelSettings(row, whatsappStoredSchema);
    const number = settings ? numberLabel(settings) : '';
    return {
      ...base,
      via: settings?.via ?? null,
      label: `WhatsApp ${number || '(no number yet)'}`,
      audience: settings ? `${settings.via === 'gateway' ? 'through the Gateway' : 'directly with Meta'}; answers ${settings.contacts === 'list' ? `only ${settings.allowList.length} listed numbers` : 'anyone who writes'}` : '',
    };
  }
  if (row.provider === 'meet') {
    const settings = channelSettings(row, meetSettingsSchema);
    return { ...base, via: null, label: 'Google Meet', audience: settings ? `answers in meetings: ${settings.replies}` : '' };
  }
  if (row.provider === 'web') {
    const settings = channelSettings(row, webSettingsSchema);
    const extras = settings ? [settings.files ? 'takes files' : '', settings.person ? 'can hand over to a person' : '', settings.tickets ? 'hand-overs open a Slack ticket' : ''].filter(Boolean) : [];
    return { ...base, via: null, label: 'Web chat', audience: settings ? [`answers ${WEB_LOOK[settings.visitors]}`, `shown as ${settings.appearance.layout}`, ...extras].join('; ') : '', unreachable: row.enabled ? unreachable : null };
  }
  const settings = channelSettings(row, slackStoredSchema);
  return { ...base, via: null, label: `Slack${settings?.teamName ? ` (${settings.teamName})` : ''}`, audience: settings ? `answers ${settings.askers}; ${settings.channels.length ? `${settings.channels.length} chosen channels` : 'every channel it is in'}${settings.allowDms ? ', direct messages too' : ''}` : '' };
}

function flowOf(record: FlowRecord, open: OpenFlow | null, check: (id: string, form: FlowForm) => ReturnType<typeof checkFlow>, numbers: AdviceFlow['numbers'], reach: Record<string, number>, now: number, t: Translator): AdviceFlow {
  const stored: FlowForm = { name: record.name, description: record.description, definition: record.definition };
  const form = open?.id === record.id ? open.form : stored;
  const issues = check(record.id, form);
  const told = issues.filter((issue) => issue.level !== 'info');
  return {
    id: record.id,
    name: form.name,
    enabled: record.enabled,
    version: record.version,
    changed: record.changed,
    phase: phaseOf(record, now).phase,
    when: timingLine(record, now),
    form,
    problems: told.slice(0, PROBLEMS_MAX).map((issue) => {
      const step = issue.step ? stepById(form.definition, issue.step) : null;
      return `${issue.level === 'error' ? 'must be fixed' : 'worth a look'}${step ? `, step ${step.id} "${stepName(step, t)}"` : ''}: ${issueText(issue, form.definition, t)}`;
    }),
    errors: blocking(issues).length,
    numbers,
    reach,
    unsaved: form !== stored && (form.name !== stored.name || form.description !== stored.description || shapeOf(form.definition) !== shapeOf(stored.definition)),
  };
}

async function closedSites(botIds: readonly string[]): Promise<Map<string, 'key' | 'server'>> {
  if (!botIds.length) return new Map();
  const [servers, keys] = await Promise.all([liveApiServers(), Promise.all(botIds.map((id) => publishableKeysFor(id)))]);
  const out = new Map<string, 'key' | 'server'>();
  botIds.forEach((id, index) => {
    if (!keys[index].length) out.set(id, 'key');
    else if (!servers.count) out.set(id, 'server');
  });
  return out;
}

export interface AdviceStateOptions {
  sight: AdviceSight;
  t: Translator;
  open?: OpenFlow | null;
  now?: number;
}

export async function adviceStates(botIds: readonly string[] | null, options: AdviceStateOptions): Promise<AdviceState[]> {
  const { sight, t } = options;
  const now = options.now ?? Date.now();
  const rows = await prisma.bot.findMany({
    where: botIds ? { id: { in: [...botIds] } } : {},
    orderBy: { name: 'asc' },
    take: ADVICE_BOTS_MAX,
    include: {
      grants: { include: { project: { select: { slug: true, name: true } } } },
      knowledge: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      channels: { orderBy: { createdAt: 'asc' } },
      sources: { orderBy: { createdAt: 'asc' }, select: { name: true, kind: true, enabled: true, status: true, error: true } },
      flows: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      flowSecrets: { orderBy: { name: 'asc' }, select: { name: true } },
      _count: { select: { meetings: true } },
    },
  });
  const ids = rows.map((row) => row.id);
  if (!ids.length) return [];
  const since = new Date(now - WEEK_MS);
  const [usage, counts, stats, reach, key] = await Promise.all([
    prisma.botUsage.findMany({ where: { botId: { in: ids }, day: dayKey(now), key: '' } }),
    inPool(ids, AT_ONCE, async (id) => {
      const [conversations7d, messages7d, waiting] = await Promise.all([talkAmount(id, { since }), messageAmount(id, { since, role: 'user' }), talkAmount(id, { status: 'handoff' })]);
      return { id, conversations7d: conversations7d.count, messages7d: messages7d.count, waiting: waiting.count };
    }),
    sight.flows ? flowStats(ids, now) : Promise.resolve(null),
    sight.flows && botIds ? flowReach(rows.flatMap((row) => row.flows.map((flow) => flow.id)), now) : Promise.resolve(null),
    anthropicKey(),
  ]);
  const closed = sight.channels ? await closedSites(rows.filter((row) => row.channels.some((channel) => channel.provider === 'web' && channel.enabled)).map((row) => row.id)) : new Map<string, 'key' | 'server'>();
  const claude = Boolean(key.key);
  return rows.map((row) => {
    const record = botRecord(row);
    const count = counts.find((item) => item.id === row.id);
    const setup = setupOf(numbersOf(row.channels).map((item) => item.number), claude);
    const secrets = row.flowSecrets.map((secret) => secret.name);
    const flows = row.flows.map(flowRecord);
    const open = options.open && flows.some((flow) => flow.id === options.open?.id) ? options.open : null;
    const others: OtherFlow[] = flows.map((flow) => otherFlow(open?.id === flow.id ? { ...flow, ...open.form } : flow));
    const check = (id: string, form: FlowForm) => checkFlow(form.definition, checkContextOf(id, setup, others.filter((flow) => flow.id !== id), secrets));
    const bot: Omit<AdviceBot, 'gaps'> = {
      id: record.id,
      name: record.name,
      description: record.description,
      purpose: record.purpose,
      audience: record.audience,
      enabled: record.enabled,
      config: record.config,
      channels: sight.channels ? row.channels.map((channel) => channelOf(channel, closed.get(row.id) ?? null)) : null,
      grants: sight.access ? row.grants.map(grantView).map((grant) => ({ project: grant.name, role: grant.role, scopes: grant.scopes, resources: grant.resources.length })) : null,
      knowledge: sight.knowledge ? row.knowledge.map(knowledgeView).map(({ id, title, content, enabled }) => ({ id, title, content, enabled })) : null,
      sources: sight.sources ? row.sources : null,
      flows: sight.flows ? flows.map((flow) => flowOf(flow, open, check, stats?.get(flow.id) ?? null, reach?.get(flow.id) ?? {}, now, t)) : null,
      secrets: sight.flows ? secrets : [],
      usage: { today: usage.find((item) => item.botId === row.id)?.messages ?? 0, conversations7d: count?.conversations7d ?? 0, messages7d: count?.messages7d ?? 0, waiting: count?.waiting ?? 0, meetings: row._count.meetings },
      environment: { claude, jobs: jobsOn(), publicUrl: isPublicBase(setup.base || publicUrl('') || '') },
    };
    const gaps = botGaps(bot);
    return { bot: { ...bot, gaps: gaps.map((gap) => gapText(gap, t)) }, gaps };
  });
}
