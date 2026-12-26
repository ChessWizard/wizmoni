import type { BotAdviceStep } from '@prisma/client';
import type { AdviceBot, AdviceFlow, AdviceInput, AdvicePayload, AdviceStatus, AdviceStepView, AdviceTarget } from '@/core/bots/advice';
import { ADVICE_STATUSES, ADVICE_STEPS_MAX, adviceInputSchema, adviceIssues, sameTarget, settingChanges, withSettings } from '@/core/bots/advice';
import { botFormSchema } from '@/core/bots/model';
import { foldText } from '@/core/botflow/text';
import { stableJson } from '@/core/claude/console';
import { isTimeZone } from '@/core/flows/cron';
import { prisma } from '@/services/db/client';

export class AdviceRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdviceRejected';
  }
}

interface StepResult {
  made?: AdviceTarget[];
  replaced?: boolean;
}

export function stepView(row: BotAdviceStep): AdviceStepView {
  const result = (row.result ?? {}) as StepResult;
  return {
    id: row.id,
    status: (ADVICE_STATUSES as readonly string[]).includes(row.status) ? (row.status as AdviceStatus) : 'open',
    payload: row.payload as unknown as AdvicePayload,
    prepared: row.draft !== null,
    made: result.made ?? [],
    replaced: result.replaced === true,
    error: row.error,
    decidedAt: row.decidedAt?.getTime() ?? null,
  };
}

const named = <T extends { id: string; name: string }>(list: readonly T[], wanted: string): T | undefined => list.find((item) => item.id === wanted) ?? list.find((item) => foldText(item.name) === foldText(wanted));

export function botNamed(states: readonly AdviceBot[], own: string | null, wanted: string | undefined): AdviceBot {
  const found = own ? states.find((state) => state.id === own) : wanted ? named(states, wanted) : states.length === 1 ? states[0] : undefined;
  if (found) return found;
  throw new AdviceRejected(wanted ? `There is no bot called "${wanted}". Bots: ${states.map((state) => state.name).join(', ') || 'none'}.` : `Name the bot this is about. Bots: ${states.map((state) => state.name).join(', ') || 'none'}.`);
}

export function flowNamed(bot: AdviceBot, wanted: string): AdviceFlow {
  if (!bot.flows) throw new AdviceRejected('This person may not see the flows of the bot.');
  const found = named(bot.flows, wanted);
  if (!found) throw new AdviceRejected(`${bot.name} has no flow called "${wanted}". Flows: ${bot.flows.map((flow) => flow.name).join(', ') || 'none'}.`);
  return found;
}

function entryNamed(bot: AdviceBot, wanted: string) {
  if (!bot.knowledge) throw new AdviceRejected('This person may not see the knowledge of the bot.');
  return bot.knowledge.find((entry) => foldText(entry.title) === foldText(wanted));
}

const target = ({ id, name }: AdviceTarget): AdviceTarget => ({ id, name });

export function payloadOf(value: unknown, states: readonly AdviceBot[], own: string | null): AdvicePayload {
  const parsed = adviceInputSchema.safeParse(value);
  if (!parsed.success) throw new AdviceRejected(`The proposal does not fit: ${adviceIssues(parsed.error)}`);
  const input: AdviceInput = parsed.data;
  const blank = { flow: null, entry: null, changes: [] };
  if (input.kind === 'bot.create') {
    if (named(states, input.name)) throw new AdviceRejected(`A bot called "${input.name}" already exists.`);
    return { input, bot: null, ...blank };
  }
  if (input.kind === 'task' && !own && !input.bot) return { input, bot: null, ...blank };
  const bot = botNamed(states, own, input.bot);
  const base = { input, bot: target(bot), ...blank };
  switch (input.kind) {
    case 'bot.settings': {
      if (input.settings.timeZone && !isTimeZone(input.settings.timeZone)) throw new AdviceRejected(`${input.settings.timeZone} is not a time zone; use a name such as Europe/Istanbul.`);
      const changes = settingChanges(bot, input.settings);
      if (!changes.length) throw new AdviceRejected('These settings already have exactly these values.');
      const form = botFormSchema.safeParse(withSettings({ name: bot.name, description: bot.description, purpose: bot.purpose, audience: bot.audience, enabled: bot.enabled, config: bot.config }, input.settings));
      if (!form.success) throw new AdviceRejected(`The bot cannot take these settings: ${adviceIssues(form.error)}`);
      if (input.settings.name && states.some((state) => state.id !== bot.id && foldText(state.name) === foldText(input.settings.name!))) throw new AdviceRejected(`Another bot is already called "${input.settings.name}".`);
      return { ...base, changes };
    }
    case 'bot.switch':
      if (bot.enabled === input.on) throw new AdviceRejected(`${bot.name} is already ${input.on ? 'on' : 'off'}.`);
      return base;
    case 'knowledge.save': {
      const entry = entryNamed(bot, input.replaces ?? input.title);
      if (input.replaces && !entry) throw new AdviceRejected(`There is no entry called "${input.replaces}".`);
      if (entry && entry.title === input.title && entry.content === input.content) throw new AdviceRejected(`"${entry.title}" already says exactly this.`);
      return { ...base, entry: entry ? { id: entry.id, title: entry.title, before: entry.content } : null };
    }
    case 'knowledge.remove': {
      const entry = entryNamed(bot, input.title);
      if (!entry) throw new AdviceRejected(`There is no entry called "${input.title}".`);
      return { ...base, entry: { id: entry.id, title: entry.title, before: entry.content } };
    }
    case 'flow.create':
      if (!bot.flows) throw new AdviceRejected('This person may not see the flows of the bot.');
      return base;
    case 'flow.change':
      return { ...base, flow: target(flowNamed(bot, input.flow)) };
    case 'flow.publish': {
      const flow = flowNamed(bot, input.flow);
      if (flow.unsaved) throw new AdviceRejected(`${flow.name} is open in the editor with unsaved changes; the person has to save it first.`);
      if (flow.errors) throw new AdviceRejected(`${flow.name} cannot be published yet: ${flow.problems.filter((problem) => problem.startsWith('must be fixed')).join(' | ')}`);
      if (flow.version && !flow.changed && flow.enabled) throw new AdviceRejected(`${flow.name} is already live in this version.`);
      return { ...base, flow: target(flow) };
    }
    case 'flow.switch': {
      const flow = flowNamed(bot, input.flow);
      if (input.on && !flow.version) throw new AdviceRejected(`${flow.name} was never published; propose flow.publish instead.`);
      if (flow.enabled === input.on) throw new AdviceRejected(`${flow.name} is already ${input.on ? 'on' : 'off'}.`);
      return { ...base, flow: target(flow) };
    }
    default:
      return base;
  }
}

export interface Proposer {
  adviceId: string;
  states: readonly AdviceBot[];
  own: string | null;
  proposed: string[];
}

export async function proposeStep(value: unknown, proposer: Proposer): Promise<AdviceStepView> {
  if (proposer.proposed.length >= ADVICE_STEPS_MAX) throw new AdviceRejected(`At most ${ADVICE_STEPS_MAX} proposals fit in one answer.`);
  const payload = payloadOf(value, proposer.states, proposer.own);
  const waiting = await prisma.botAdviceStep.findMany({ where: { adviceId: proposer.adviceId, status: { in: ['open', 'failed'] } } });
  const same = waiting.filter((row) => sameTarget(row.payload as unknown as AdvicePayload, payload));
  if (same.some((row) => row.status === 'open' && stableJson((row.payload as unknown as AdvicePayload).input) === stableJson(payload.input))) throw new AdviceRejected('Exactly this proposal is already waiting for the person.');
  const replaced = same.filter((row) => !proposer.proposed.includes(row.id)).map((row) => row.id);
  if (replaced.length) await prisma.botAdviceStep.updateMany({ where: { id: { in: replaced } }, data: { status: 'dismissed', result: { replaced: true }, decidedAt: new Date() } });
  const row = await prisma.botAdviceStep.create({ data: { adviceId: proposer.adviceId, botId: payload.bot?.id ?? null, kind: payload.input.kind, payload: payload as object } });
  proposer.proposed.push(row.id);
  return stepView(row);
}

export async function ownStep(id: string, userId: string): Promise<BotAdviceStep | null> {
  return prisma.botAdviceStep.findFirst({ where: { id, advice: { createdById: userId } } });
}

export async function settleStep(id: string, change: { status: AdviceStatus; userId: string; error?: string | null; made?: AdviceTarget[] }): Promise<AdviceStepView> {
  const { status, userId, error = null, made } = change;
  return stepView(
    await prisma.botAdviceStep.update({
      where: { id },
      data: { status, error, decidedById: status === 'open' ? null : userId, decidedAt: status === 'open' ? null : new Date(), ...(made ? { result: { made } as object } : {}) },
    }),
  );
}
