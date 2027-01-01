import type { AdviceBot, AdvicePlace } from './advice';

export const GAP_LEVELS = ['crit', 'warn', 'info'] as const;
export type GapLevel = (typeof GAP_LEVELS)[number];

export interface BotGap {
  key: string;
  level: GapLevel;
  place: AdvicePlace;
  flowId: string | null;
  params: Record<string, string | number>;
}

const LIMIT_SHARE = 0.8;

export function botGaps(bot: Omit<AdviceBot, 'gaps'>): BotGap[] {
  const out: BotGap[] = [];
  const add = (level: GapLevel, key: string, place: AdvicePlace, params: BotGap['params'] = {}, flowId: string | null = null) => out.push({ key: `bots.gap.${key}`, level, place, flowId, params });
  const { config, channels, flows, knowledge, sources, usage, environment } = bot;
  const live = (flows ?? []).filter((flow) => flow.enabled && flow.version > 0);
  const whatsapp = (channels ?? []).filter((channel) => channel.provider === 'whatsapp');

  if (channels) {
    if (!channels.length) add('crit', 'channels', 'channels');
    else if (channels.every((channel) => !channel.enabled && !channel.needsKeys)) add('crit', 'channelsOff', 'channels');
    for (const channel of channels) if (channel.needsKeys) add('crit', 'channelKeys', 'channels', { channel: channel.label });
    for (const channel of channels) if (channel.enabled && channel.status === 'error') add('crit', 'channelFailed', 'channels', { channel: channel.label });
    if (whatsapp.some((channel) => channel.enabled) && !environment.publicUrl) add('warn', 'publicUrl', 'channels');
    if (channels.some((channel) => channel.unreachable === 'key')) add('warn', 'webKey', 'channels');
    if (channels.some((channel) => channel.unreachable === 'server')) add('warn', 'webServer', 'channels');
  }
  const needsClaude = config.outside === 'claude' || (flows ?? []).some((flow) => flow.form.definition.steps.some((step) => step.kind === 'claude'));
  if (needsClaude && !environment.claude) add('crit', 'key', 'settings');
  if (!environment.jobs) add('warn', 'jobs', 'outside');
  if (!bot.enabled) add('warn', 'off', 'identity');
  if (!config.persona.trim()) add('warn', 'persona', 'identity');

  if (flows) {
    if (config.outside === 'flows' && !live.some((flow) => flow.form.definition.settings.offer)) add('crit', 'outside', 'flows');
    if (!flows.length && whatsapp.length) add('info', 'flows', 'flows');
    for (const flow of flows) {
      const params = { flow: flow.name };
      if (flow.errors) add(flow.enabled ? 'crit' : 'warn', 'flowErrors', 'flows', { ...params, count: flow.errors }, flow.id);
      else if (!flow.version) add('warn', 'flowDraft', 'flows', params, flow.id);
      else if (flow.changed) add('info', 'flowChanged', 'flows', params, flow.id);
      if (flow.version && !flow.enabled) add('info', 'flowOff', 'flows', params, flow.id);
      if (flow.phase === 'ended') add('warn', 'flowEnded', 'flows', params, flow.id);
      if (flow.phase === 'paused') add('info', 'flowPaused', 'flows', params, flow.id);
      if (flow.numbers?.failed) add('warn', 'flowFailed', 'flows', { ...params, count: flow.numbers.failed }, flow.id);
    }
  }
  if (knowledge && !knowledge.some((entry) => entry.enabled) && !(sources ?? []).some((source) => source.enabled) && config.outside === 'claude') add(bot.audience === 'external' ? 'warn' : 'info', 'knowledge', 'knowledge');
  for (const source of sources ?? []) if (source.enabled && source.status === 'failed') add('warn', 'sourceFailed', 'sources', { source: source.name });
  if (bot.grants && !bot.grants.length && bot.audience === 'internal') add('warn', 'access', 'access');
  if (whatsapp.length && !config.greeting.trim() && config.outside === 'claude') add('info', 'greeting', 'identity');
  if (usage.today >= config.dailyMessages * LIMIT_SHARE) add('warn', 'limit', 'identity', { used: usage.today, limit: config.dailyMessages });
  if (usage.waiting) add('info', 'waiting', 'conversations', { count: usage.waiting });
  return out.sort((a, b) => GAP_LEVELS.indexOf(a.level) - GAP_LEVELS.indexOf(b.level));
}
