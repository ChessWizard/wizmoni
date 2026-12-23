import { describeError } from '@/core/format/errors';
import { pruneBotUsage } from '@/services/bots/conversations';
import { startSlackChannels } from './slack/runtime';
import { startFlowTimers } from './whatsapp/flow-timers';

const PRUNE_MS = 6 * 3_600_000;

const holder = globalThis as unknown as { __wizmoniBots?: { started: boolean } };

export function startBots(): void {
  holder.__wizmoniBots ??= { started: false };
  if (holder.__wizmoniBots.started) return;
  holder.__wizmoniBots.started = true;
  startSlackChannels();
  startFlowTimers();
  const prune = () => void pruneBotUsage().catch((error: unknown) => console.error(`[wizmoni] bot usage: ${describeError(error)}`));
  setInterval(prune, PRUNE_MS);
}
