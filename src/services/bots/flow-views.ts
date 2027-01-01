import type { BotChannel } from '@prisma/client';
import type { CheckContext, FlowIssue, KnownFlow } from '@/core/botflow/check';
import { blocking, checkFlow, isPublicBase, knownFlow } from '@/core/botflow/check';
import type { FlowDefinition, FlowView } from '@/core/botflow/model';
import { linkedFlows, sendsTemplates } from '@/core/botflow/model';
import type { FlowTiming } from '@/core/botflow/schedule';
import type { OutsideMode } from '@/core/bots/model';
import type { WhatsAppStored } from '@/core/whatsapp/model';
import { numberLabel, whatsappStoredSchema } from '@/core/whatsapp/model';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { anthropicKey } from '@/services/settings/settings';
import { channelSettings } from './channels';
import type { FlowRecord, FlowSecretView, FlowStats } from './flows';
import { botFlows, flowSecretNames, flowStats, stepReach } from './flows';
import type { BotRecord } from './repo';
import { knownLists, refreshLists } from './templates';

export interface FlowNumber {
  id: string;
  via: 'meta' | 'gateway';
  phone: string;
  enabled: boolean;
  base: string;
  heardAt: number | null;
}

export interface FlowSetup {
  numbers: FlowNumber[];
  gateway: boolean;
  claude: boolean;
  base: string;
}

export interface FlowCardView {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  version: number;
  changed: boolean;
  updatedAt: number;
  publishedAt: number | null;
  revision: number;
  words: string[];
  when: string;
  offer: boolean;
  steps: number;
  problems: number;
  linked: number;
  stats: FlowStats | null;
  timing: FlowTiming;
}

export interface FlowsDetail {
  flows: FlowCardView[];
  secrets: FlowSecretView[];
  setup: FlowSetup;
}

export interface OtherFlow extends Required<KnownFlow> {
  id: string;
  description: string;
}

export interface FlowEditorData {
  bot: { id: string; name: string; enabled: boolean; audience: string; language: string; timeZone: string; outside: OutsideMode };
  flow: FlowRecord;
  others: OtherFlow[];
  linked: FlowView[];
  secrets: string[];
  setup: FlowSetup;
  reach: Record<string, number>;
  started: number;
}

export function numbersOf(rows: readonly BotChannel[]): { number: FlowNumber; settings: WhatsAppStored }[] {
  return rows.flatMap((row) => {
    if (row.provider !== 'whatsapp') return [];
    const settings = channelSettings(row, whatsappStoredSchema);
    if (!settings) return [];
    return [{ number: { id: row.id, via: settings.via, phone: numberLabel(settings).replace(/\D/g, ''), enabled: row.enabled, base: settings.webhookBase || publicUrl('') || '', heardAt: row.lastEventAt?.getTime() ?? null }, settings }];
  });
}

export async function flowNumbers(botId: string): Promise<{ number: FlowNumber; settings: WhatsAppStored }[]> {
  return numbersOf(await prisma.botChannel.findMany({ where: { botId, provider: 'whatsapp' }, orderBy: { createdAt: 'asc' } }));
}

export function setupOf(numbers: FlowNumber[], claude: boolean): FlowSetup {
  return { numbers, gateway: numbers.some((number) => number.via === 'gateway'), claude, base: numbers.find((number) => number.enabled && number.base)?.base || numbers.find((number) => number.base)?.base || publicUrl('') || '' };
}

export async function flowSetup(botId: string): Promise<FlowSetup> {
  const [rows, key] = await Promise.all([flowNumbers(botId), anthropicKey()]);
  return setupOf(rows.map((row) => row.number), Boolean(key.key));
}

export function otherFlow(record: Pick<FlowRecord, 'id' | 'name' | 'description' | 'enabled' | 'definition'>): OtherFlow {
  return { id: record.id, description: record.description, ...knownFlow(record, record.enabled) };
}

export function checkContextOf(self: string, setup: FlowSetup, others: readonly OtherFlow[], secrets: readonly string[]): CheckContext {
  return { self, flows: new Map(others.map((flow) => [flow.id, flow])), secrets, gateway: setup.gateway, claude: setup.claude, publicUrl: isPublicBase(setup.base), templates: knownLists(setup.numbers) };
}

export async function flowsDetail(botId: string): Promise<FlowsDetail> {
  const [records, secrets, setup, stats] = await Promise.all([botFlows(botId), flowSecretNames(botId), flowSetup(botId), flowStats(botId)]);
  const others = records.map(otherFlow);
  const names = secrets.map((secret) => secret.name);
  return {
    secrets,
    setup,
    flows: records.map((record) => ({
      id: record.id,
      name: record.name,
      description: record.description,
      enabled: record.enabled,
      version: record.version,
      changed: record.changed,
      updatedAt: record.updatedAt,
      publishedAt: record.publishedAt,
      revision: record.revision,
      words: record.definition.settings.words,
      when: record.definition.settings.when,
      offer: record.definition.settings.offer,
      steps: record.definition.steps.length,
      problems: blocking(checkFlow(record.definition, checkContextOf(record.id, setup, others.filter((flow) => flow.id !== record.id), names))).length,
      linked: closureOf(records, linkedFlows(record.definition), record.id).length,
      stats: stats.get(record.id) ?? null,
      timing: record.timing,
    })),
  };
}

export function flowViewOf(record: FlowRecord): FlowView {
  return { id: record.id, name: record.name, description: record.description, definition: record.definition };
}

export function closureOf(records: readonly FlowRecord[], from: readonly string[], except: string): FlowView[] {
  const byId = new Map(records.map((record) => [record.id, record]));
  const seen = new Set<string>([except]);
  const queue = [...from];
  const out: FlowView[] = [];
  while (queue.length) {
    const record = byId.get(queue.pop() as string);
    if (!record || seen.has(record.id)) continue;
    seen.add(record.id);
    out.push(flowViewOf(record));
    queue.push(...linkedFlows(record.definition));
  }
  return out;
}

export async function flowEditor(bot: BotRecord, flowId: string): Promise<FlowEditorData | null> {
  const [records, secrets, setup, reach, stats] = await Promise.all([botFlows(bot.id), flowSecretNames(bot.id), flowSetup(bot.id), stepReach(flowId), flowStats(bot.id)]);
  const flow = records.find((record) => record.id === flowId);
  if (!flow) return null;
  return {
    bot: { id: bot.id, name: bot.name, enabled: bot.enabled, audience: bot.audience, language: bot.config.language, timeZone: bot.config.timeZone, outside: bot.config.outside },
    flow,
    others: records.filter((record) => record.id !== flowId).map(otherFlow),
    linked: closureOf(records, linkedFlows(flow.definition), flowId),
    secrets: secrets.map((secret) => secret.name),
    setup,
    reach,
    started: stats.get(flowId)?.started ?? 0,
  };
}

const PUBLISH_FRESH_MS = 60_000;

export async function flowIssues(botId: string, flowId: string, definition: FlowDefinition): Promise<FlowIssue[]> {
  if (sendsTemplates(definition)) await refreshLists(botId, PUBLISH_FRESH_MS);
  const [records, secrets, setup] = await Promise.all([botFlows(botId), flowSecretNames(botId), flowSetup(botId)]);
  return checkFlow(definition, checkContextOf(flowId, setup, records.filter((record) => record.id !== flowId).map(otherFlow), secrets.map((secret) => secret.name)));
}
