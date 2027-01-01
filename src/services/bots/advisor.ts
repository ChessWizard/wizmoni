import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AdviceBot, AdviceKind, AdviceMode, AdvicePayload, AdvicePlace, AdviceScope, AdviceStepView } from '@/core/bots/advice';
import { ADVICE_KINDS, ADVICE_PLACES, ADVISOR_SYSTEM, adviceContext, adviceSettingsSchema, adviceTargetName, adviceTitle, botText, flowText } from '@/core/bots/advice';
import { clip } from '@/core/bots/design';
import type { GapLevel } from '@/core/bots/gaps';
import { GAP_LEVELS } from '@/core/bots/gaps';
import { foldText } from '@/core/botflow/text';
import { actionBlocks } from '@/core/claude/console';
import { limitsOf } from '@/core/claude/limits';
import type { Engine } from '@/core/claude/prompts';
import { FILES_ONLY, fileBlocks } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import { wantsDocument } from '@/core/claude/sandbox';
import { coded } from '@/core/format/coded';
import { describeError } from '@/core/format/errors';
import { agentReady, readyAgentFor } from '@/services/agent/registry';
import type { SignedInUser } from '@/services/auth/session';
import { accessFor } from '@/services/auth/claims';
import { chatHistory } from '@/services/claude/chat-history';
import type { ChatChunk, ChatTools } from '@/services/claude/engines';
import { agentChat, apiChat, claudeCodeStatus, cliChat } from '@/services/claude/engines';
import { fileTools } from '@/services/claude/file-tools';
import { endReply, isReplying, startReply } from '@/services/claude/running';
import { prisma } from '@/services/db/client';
import { FileRefused, attachFiles, claimFiles, engineFiles, filesOfAdvice, saveProduced, saveWritten } from '@/services/files/store';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { Locale } from '@/shared/i18n/config';
import { createTranslator } from '@/shared/i18n/translate';
import type { AdviceState, OpenFlow } from './advisor-state';
import { adviceLabels, adviceSight, adviceStates } from './advisor-state';
import type { Proposer } from './advisor-steps';
import { AdviceRejected, botNamed, flowNamed, proposeStep, stepView } from './advisor-steps';
import { designProblem } from './designer';

const TOOLS_BUDGET = 120_000;
const COMPLETE_BUDGET = 600_000;
const BUDGET_SHARE = 0.4;
const READ_MAX = 400_000;
const NOTES = 30;
const PAGE = 20;
const EMPTY_MS = 10 * 60_000;
const IN_ORDER: { createdAt?: 'asc'; id?: 'asc' }[] = [{ createdAt: 'asc' }, { id: 'asc' }];

export type AdviceChunk = Exclude<ChatChunk, { kind: 'action' }> | { kind: 'step'; step: AdviceStepView };

export interface AdviceSubject {
  botId: string | null;
  flowId: string | null;
}

export interface AdviceListItem {
  id: string;
  title: string;
  updatedAt: number;
  messages: number;
  waiting: number;
}

export interface AdviceMessageView {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, unknown> | null;
  at: number;
  files: FileView[];
  steps: AdviceStepView[];
}

export interface AdviceView {
  id: string;
  title: string;
  engine: string;
  replying: boolean;
  messages: AdviceMessageView[];
}

export function adviceScope(subject: AdviceSubject): AdviceScope {
  return subject.flowId ? 'flow' : subject.botId ? 'bot' : 'all';
}

export async function createAdvice(input: AdviceSubject & { userId: string }): Promise<{ id: string } | { error: string }> {
  const { botId, flowId, userId } = input;
  if (botId && !(await prisma.bot.findUnique({ where: { id: botId }, select: { id: true } }))) return { error: 'bots.error.missing' };
  if (flowId && !(await prisma.botFlow.findFirst({ where: { id: flowId, botId: botId ?? '' }, select: { id: true } }))) return { error: 'botflow.error.missing' };
  const engine: Engine = (await assistantSettings()).chat.engine;
  let agentId: string | null = null;
  if (engine === 'agent') {
    const agent = await readyAgentFor(userId);
    if (!agent) return { error: 'bots.design.error.noAgent' };
    agentId = agent.id;
  }
  await prisma.botAdvice.deleteMany({ where: { createdById: userId, messages: { none: {} }, createdAt: { lt: new Date(Date.now() - EMPTY_MS) } } });
  const row = await prisma.botAdvice.create({ data: { botId, flowId, engine, agentId, createdById: userId }, select: { id: true } });
  return { id: row.id };
}

export async function listAdvice(input: AdviceSubject & { userId: string; cursor?: string | null }): Promise<{ items: AdviceListItem[]; next: string | null }> {
  const { botId, flowId, userId, cursor } = input;
  const rows = await prisma.botAdvice.findMany({
    where: { botId, flowId, createdById: userId, messages: { some: {} } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { _count: { select: { messages: true, steps: { where: { status: 'open' } } } } },
  });
  return {
    items: rows.slice(0, PAGE).map((row) => ({ id: row.id, title: row.title, updatedAt: row.updatedAt.getTime(), messages: row._count.messages, waiting: row._count.steps })),
    next: rows.length > PAGE ? (rows[PAGE - 1]?.id ?? null) : null,
  };
}

export async function adviceView(id: string, userId: string, subject?: AdviceSubject): Promise<AdviceView | null> {
  const row = await prisma.botAdvice.findFirst({ where: { id, createdById: userId, ...(subject ? { botId: subject.botId, flowId: subject.flowId } : {}) }, include: { messages: { orderBy: IN_ORDER }, steps: { orderBy: IN_ORDER } } });
  if (!row) return null;
  const files = await filesOfAdvice(row.messages.map((message) => message.id));
  return {
    id: row.id,
    title: row.title,
    engine: row.engine,
    replying: isReplying(row.id),
    messages: row.messages.map((message) => ({
      id: message.id,
      role: message.role === 'user' ? 'user' : 'assistant',
      content: message.content,
      meta: (message.meta as Record<string, unknown> | null) ?? null,
      at: message.createdAt.getTime(),
      files: files.get(message.id) ?? [],
      steps: row.steps.filter((step) => step.messageId === message.id).map(stepView),
    })),
  };
}

export async function ownAdvice(id: string, userId: string): Promise<boolean> {
  return (await prisma.botAdvice.count({ where: { id, createdById: userId } })) > 0;
}

export async function deleteAdvice(id: string, userId: string): Promise<boolean> {
  return (await prisma.botAdvice.deleteMany({ where: { id, createdById: userId } })).count > 0;
}

const JSON_OBJECT = { type: 'object' as const };
const text = (description: string) => ({ type: 'string', description });
const settingsShape = z.toJSONSchema(adviceSettingsSchema) as { properties?: Record<string, unknown> };

function adviceTools(input: { states: readonly AdviceBot[]; own: string | null; mode: AdviceMode; proposer: Proposer; onStep: (step: AdviceStepView) => void }): ChatTools {
  const { states, own, mode, proposer } = input;
  const botField = own ? {} : { bot: text('Name of the bot.') };
  const inputOf = (value: unknown) => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
  const word = (value: unknown, name: string) => {
    const found = inputOf(value)[name];
    return typeof found === 'string' ? found : '';
  };
  const botFrom = (value: unknown) => botNamed(states, own, word(value, 'bot') || undefined);
  const definitions: ChatTools['definitions'] = [
    ...(own ? [] : [{ name: 'read_bot', description: 'The complete state of one bot: settings, channels, access, sources, knowledge, flows with their steps, and what needs attention.', input_schema: { ...JSON_OBJECT, properties: { bot: text('Name of the bot.') }, required: ['bot'] } }]),
    {
      name: 'read_flow',
      description: 'One flow in full: every step with its complete texts, targets, settings, numbers of the last 30 days and problems. Read it before you judge or change details of a flow that is shortened in the context.',
      input_schema: { ...JSON_OBJECT, properties: { ...botField, flow: text('Name or ID of the flow.') }, required: ['flow'] },
    },
    { name: 'read_knowledge', description: 'The complete text of one knowledge entry.', input_schema: { ...JSON_OBJECT, properties: { ...botField, title: text('Title of the entry.') }, required: ['title'] } },
    ...(mode === 'act'
      ? [
          {
            name: 'propose',
            description:
              'Hand one change to the person as a card they can apply or turn down. Nothing changes until they apply it. Fields per kind: bot.settings: settings. bot.switch: on. bot.create: name, brief. knowledge.save: title, content, replaces. knowledge.remove: title. flow.create: name, brief. flow.change: flow, brief. flow.publish: flow. flow.switch: flow, on. task: title, text, place.',
            eager_input_streaming: true,
            input_schema: {
              ...JSON_OBJECT,
              properties: {
                kind: { type: 'string', enum: [...ADVICE_KINDS] },
                reason: text('One or two sentences for the person: why this helps.'),
                ...botField,
                settings: { type: 'object', description: 'bot.settings: only the fields that change, each with its complete new value.', properties: settingsShape.properties ?? {} },
                on: { type: 'boolean' },
                name: text('Name of the new bot or flow.'),
                brief: text('bot.create, flow.create, flow.change: the complete order.'),
                title: text('Title of the knowledge entry or of the task.'),
                content: text('knowledge.save: the complete text of the entry.'),
                replaces: text('knowledge.save: title of the entry this one takes the place of.'),
                flow: text('Name or ID of the flow.'),
                text: text('task: how to do it, in short steps.'),
                place: { type: 'string', enum: [...ADVICE_PLACES] },
              },
              required: ['kind', 'reason'],
            },
          },
        ]
      : []),
  ];
  return {
    definitions,
    status: (name, value) => (name === 'propose' ? 'bots.propose' : `bots.${name}:${word(value, name === 'read_knowledge' ? 'title' : name === 'read_flow' ? 'flow' : 'bot')}`),
    run: async (name, value) => {
      try {
        if (name === 'read_bot') return { content: botText(botFrom(value), { complete: false, budget: READ_MAX }) };
        if (name === 'read_flow') return { content: clip(flowText(flowNamed(botFrom(value), word(value, 'flow'))), READ_MAX) };
        if (name === 'read_knowledge') {
          const bot = botFrom(value);
          const title = word(value, 'title');
          const entry = bot.knowledge?.find((item) => foldText(item.title) === foldText(title));
          return entry ? { content: entry.content } : { content: `There is no entry called "${title}". Entries: ${bot.knowledge?.map((item) => item.title).join(', ') || 'none'}.`, isError: true };
        }
        const step = await proposeStep(value, proposer);
        input.onStep(step);
        return { content: `Shown to the person as a card (${step.payload.input.kind}, "${adviceTargetName(step.payload)}"). Nothing has changed yet.` };
      } catch (error) {
        if (error instanceof AdviceRejected) return { content: error.message, isError: true };
        return { content: `wizmoni could not do this: ${describeError(error)}`, isError: true };
      }
    },
  };
}

function together(...sets: ChatTools[]): ChatTools {
  const owner = (name: string) => sets.find((set) => set.definitions.some((definition) => definition.name === name));
  return {
    definitions: sets.flatMap((set) => set.definitions),
    status: (name, value) => owner(name)?.status(name, value) ?? name,
    run: async (name, value) => (await owner(name)?.run(name, value)) ?? { content: `Unknown tool ${name}.`, isError: true },
  };
}

export interface AdviceQuestion {
  id: string;
  question: string;
  user: SignedInUser;
  files: readonly string[];
  mode: AdviceMode;
  open: FlowOpen | null;
  locale: Locale;
}
export type FlowOpen = OpenFlow['form'];

export async function* adviceStream(input: AdviceQuestion): AsyncGenerator<AdviceChunk> {
  const stop = startReply(input.id);
  try {
    yield* reply(input, stop.signal);
  } finally {
    endReply(input.id, stop);
  }
}

type AdviceRow = Prisma.BotAdviceGetPayload<{ include: { messages: true; steps: true } }>;

async function machineOf(advice: AdviceRow, userId: string): Promise<{ id: string; name: string } | { error: string; params?: Record<string, string> } | null> {
  if (advice.engine !== 'agent') return null;
  const agent = advice.agentId ? await prisma.agent.findUnique({ where: { id: advice.agentId } }) : null;
  if (!agent || agent.revokedAt || agent.userId !== userId) return { error: 'bots.advisor.error.machine' };
  if (!agentReady(agent)) return { error: 'bots.advisor.error.offline', params: { machine: agent.name } };
  return { id: agent.id, name: agent.name };
}

async function* reply(input: AdviceQuestion, signal: AbortSignal): AsyncGenerator<AdviceChunk> {
  const { id, question, user, mode } = input;
  const advice = await prisma.botAdvice.findFirst({ where: { id, createdById: user.id }, include: { messages: { orderBy: IN_ORDER }, steps: { orderBy: IN_ORDER } } });
  if (!advice) {
    yield { kind: 'error', message: 'bots.advisor.error.missing' };
    return;
  }
  const machine = await machineOf(advice, user.id);
  if (machine && 'error' in machine) {
    yield { kind: 'error', message: machine.error, params: machine.params };
    return;
  }
  let attached: FileView[];
  try {
    attached = await claimFiles(input.files, { ownerId: user.id, place: 'bots', projectId: null });
  } catch (error) {
    if (!(error instanceof FileRefused)) throw error;
    yield { kind: 'error', message: error.key, params: error.params };
    return;
  }
  const settings = await assistantSettings();
  const { key } = advice.engine === 'api' ? await anthropicKey() : { key: null };
  if (advice.engine === 'api' && !key) {
    yield { kind: 'error', message: 'bots.design.error.noKey' };
    return;
  }
  const asked = await prisma.botAdviceMessage.create({ data: { adviceId: id, role: 'user', content: question, meta: { mode } } });
  await attachFiles(input.files, { adviceMessageId: asked.id });
  await prisma.botAdvice.update({ where: { id }, data: { updatedAt: new Date(), ...(advice.title ? {} : { title: adviceTitle(question, attached.map((file) => file.name)) }) } });

  const files = await engineFiles(input.files);
  const wanted = question || FILES_ONLY;
  const t = createTranslator(input.locale);
  const access = await accessFor(user, user.role);
  const open = input.open && advice.flowId ? { id: advice.flowId, form: input.open } : null;
  const states: AdviceState[] = await adviceStates(advice.botId ? [advice.botId] : null, { sight: adviceSight(access), t, open });
  const bots = states.map((state) => state.bot);
  const own = advice.botId ? (bots.find((bot) => bot.id === advice.botId) ?? null) : null;
  if (advice.botId && !own) {
    yield { kind: 'error', message: 'bots.error.missing' };
    return;
  }
  const complete = advice.engine !== 'api';
  const { model, effort } = settings.chat;
  const context = adviceContext({
    scope: adviceScope(advice),
    mode,
    now: new Date().toISOString(),
    labels: adviceLabels(t),
    bots,
    bot: own,
    focus: advice.flowId,
    notes: advice.steps.slice(-NOTES).map((step) => {
      const view = stepView(step);
      return { kind: step.kind as AdviceKind, status: view.status, target: adviceTargetName(step.payload as unknown as AdvicePayload) };
    }),
    complete,
    budget: Math.min(complete ? COMPLETE_BUDGET : TOOLS_BUDGET, limitsOf(model).characters * BUDGET_SHARE),
  });
  const written: FileView[] = [];
  const steps: AdviceStepView[] = [];
  const queued: AdviceStepView[] = [];
  const proposer: Proposer = { adviceId: id, states: bots, own: own?.id ?? null, proposed: [] };
  const common = { question: wanted, context, resumeId: advice.externalId, model, effort, system: ADVISOR_SYSTEM, files, signal };
  let leftOut = 0;
  let source: AsyncGenerator<ChatChunk>;
  if (advice.engine === 'claude-code') source = cliChat(common);
  else if (machine) source = agentChat({ ...common, agentId: machine.id, machine: machine.name });
  else {
    const earlier = await chatHistory(advice.messages, files, { model, asked: wanted.length + context.length + ADVISOR_SYSTEM.length, filesOf: filesOfAdvice });
    leftOut = earlier.left;
    source = apiChat({
      apiKey: key!,
      model,
      effort,
      fallbacks: settings.fallbacks,
      history: earlier.turns,
      context,
      question: earlier.lead ? `${earlier.lead}\n\n${wanted}` : wanted,
      system: ADVISOR_SYSTEM,
      files,
      signal,
      ...(settings.sandbox
        ? {
            sandbox: {
              container: advice.externalId,
              documents: wantsDocument([...advice.messages.filter((message) => message.role === 'user').map((message) => message.content), wanted]),
              keep: async (file: { name: string; data: Buffer }) => {
                const saved = await saveProduced({ projectId: null, ownerId: user.id, place: 'bots', ...file });
                if ('file' in saved) written.push(saved.file);
                return saved;
              },
            },
          }
        : {}),
      tools: together(adviceTools({ states: bots, own: proposer.own, mode, proposer, onStep: (step) => queued.push(step) }), fileTools({ projectId: null, userId: user.id, place: 'bots', locale: input.locale, onFile: (file) => written.push(file) })),
    });
  }

  let answer = '';
  const keep = async (content: string, meta: Record<string, unknown>) => {
    const message = await prisma.botAdviceMessage.create({ data: { adviceId: id, role: 'assistant', content, meta: meta as object } });
    if (steps.length) await prisma.botAdviceStep.updateMany({ where: { id: { in: steps.map((step) => step.id) } }, data: { messageId: message.id } });
    await attachFiles(written.map((file) => file.id), { adviceMessageId: message.id });
    await prisma.botAdvice.update({ where: { id }, data: { updatedAt: new Date() } });
  };
  for await (const chunk of source) {
    while (queued.length) {
      const step = queued.shift()!;
      steps.push(step);
      yield { kind: 'step', step };
    }
    if (chunk.kind === 'action') continue;
    if (chunk.kind === 'session') {
      await prisma.botAdvice.update({ where: { id }, data: { externalId: chunk.id } });
      continue;
    }
    if (chunk.kind === 'delta') answer += chunk.text;
    if (chunk.kind === 'done') {
      const found = actionBlocks(chunk.text || answer);
      const stepErrors: string[] = [];
      if (mode === 'act')
        for (const block of found.blocks) {
          try {
            const step = await proposeStep(JSON.parse(block), proposer);
            steps.push(step);
            yield { kind: 'step', step };
          } catch (error) {
            stepErrors.push(error instanceof AdviceRejected ? error.message : error instanceof SyntaxError ? `The proposal is not valid JSON: ${error.message}` : describeError(error));
          }
        }
      const documents = fileBlocks(found.text);
      const fileErrors: string[] = [];
      for (const file of documents.files) {
        const saved = await saveWritten({ projectId: null, ownerId: user.id, place: 'bots', file, locale: input.locale });
        if ('error' in saved) fileErrors.push(saved.error);
        else {
          written.push(saved.file);
          yield { kind: 'file', file: saved.file };
        }
      }
      await keep(documents.text, { ...chunk.meta, ...(leftOut ? { leftOut } : {}), ...(stepErrors.length ? { stepErrors } : {}), ...(fileErrors.length ? { fileErrors: [...(Array.isArray(chunk.meta.fileErrors) ? chunk.meta.fileErrors : []), ...fileErrors] } : {}) });
      yield { ...chunk, text: documents.text };
      continue;
    }
    if (chunk.kind === 'error' && (answer || steps.length)) await keep(answer, { error: coded(chunk.message, chunk.params) });
    yield chunk;
  }
}

export interface AdvisorGap {
  key: string;
  level: GapLevel;
  place: AdvicePlace;
  flowId: string | null;
  params: Record<string, string | number>;
  bot: { id: string; name: string };
}

export interface AdvisorData {
  subject: AdviceSubject;
  engine: Engine;
  problem: string | null;
  design: string | null;
  list: { items: AdviceListItem[]; next: string | null };
  gaps: AdvisorGap[];
  bots: number;
}

async function adviceProblem(engine: Engine, userId: string): Promise<string | null> {
  if (engine === 'agent') return (await readyAgentFor(userId)) ? null : 'bots.design.error.noAgent';
  if (engine === 'claude-code') return (await claudeCodeStatus()).available ? null : 'bots.advisor.error.cli';
  return (await anthropicKey()).key ? null : 'bots.design.error.noKey';
}

export async function advisorData(subject: AdviceSubject, user: SignedInUser, locale: Locale): Promise<AdvisorData> {
  const access = await accessFor(user, user.role);
  const { chat } = await assistantSettings();
  const [problem, design, list, states] = await Promise.all([
    adviceProblem(chat.engine, user.id),
    designProblem(user.id),
    listAdvice({ ...subject, userId: user.id }),
    adviceStates(subject.botId ? [subject.botId] : null, { sight: adviceSight(access), t: createTranslator(locale) }),
  ]);
  const gaps = states.flatMap(({ bot, gaps: found }) => found.filter((gap) => !subject.flowId || gap.flowId === subject.flowId).map((gap) => ({ ...gap, bot: { id: bot.id, name: bot.name } })));
  return { subject, engine: chat.engine, problem, design, list, gaps: gaps.sort((a, b) => GAP_LEVELS.indexOf(a.level) - GAP_LEVELS.indexOf(b.level)), bots: states.length };
}
