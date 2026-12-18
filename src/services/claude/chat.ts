import { resolveChoice } from '@/core/claude/processes';
import type { ChatSubject } from '@/core/claude/subject';
import { chatSubjectOf, subjectBlock } from '@/core/claude/subject';
import type { Engine } from '@/core/claude/prompts';
import { agentReady, readyAgentFor } from '@/services/agent/registry';
import { prisma } from '@/services/db/client';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { buildContext } from './context';
import type { ChatChunk, ChatTools, HistoryTurn } from './engines';
import { agentChat, apiChat, cliChat } from './engines';
import { logTools } from './log-tools';
import { historyTools } from './metric-history';
import { consoleTools } from './console-tools';
import { actionBlocks } from '@/core/claude/console';
import type { ActionView } from '@/core/claude/console';
import { ActionRejected, linkActions, proposeAction } from '@/services/assistant/actions';
import { describeError } from '@/core/format/errors';
import type { AssistantScope } from '@/core/slack/model';
import { allowedTools } from '@/core/slack/model';

export class ChatUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChatUnavailable';
  }
}

/** Conversations with the assistant, stored per project and optionally pinned to a resource or finding. */
export async function createChat(input: {
  projectId: string;
  resourceId?: string | null;
  findingId?: string | null;
  subject?: ChatSubject | null;
  title: string;
  engine?: Engine;
  userId: string;
}) {
  const settings = await assistantSettings();
  const engine = input.engine ?? settings.chat.engine;
  let agentId: string | null = null;
  if (engine === 'agent') {
    const agent = await readyAgentFor(input.userId);
    if (!agent) throw new ChatUnavailable('You have no paired machine online with Claude Code. Pair one under Settings, then start the agent.');
    agentId = agent.id;
  }
  return prisma.chatSession.create({
    data: {
      projectId: input.projectId,
      resourceId: input.resourceId ?? null,
      findingId: input.findingId ?? null,
      ...(input.subject ? { subject: input.subject as object } : {}),
      title: input.title.slice(0, 120),
      engine,
      agentId,
      createdById: input.userId,
    },
  });
}

/** The project's conversations that hold at least one question. */
export async function listChats(projectId: string) {
  return prisma.chatSession.findMany({
    where: { projectId, messages: { some: {} } },
    orderBy: { updatedAt: 'desc' },
    take: 50,
    include: { _count: { select: { messages: true } } },
  });
}

/** The latest conversation one person had about the same thing (a finding, a resource, the project), to return to instead of starting another. */
export async function latestChatFor(input: { projectId: string; resourceId: string | null; findingId: string | null; userId: string }) {
  return prisma.chatSession.findFirst({
    where: { projectId: input.projectId, resourceId: input.resourceId, findingId: input.findingId, createdById: input.userId, messages: { some: {} } },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
}

export async function pruneEmptyChats(projectId: string, olderThanMs = 10 * 60_000): Promise<number> {
  const { count } = await prisma.chatSession.deleteMany({
    where: { projectId, messages: { none: {} }, createdAt: { lt: new Date(Date.now() - olderThanMs) } },
  });
  return count;
}

export async function chatWithMessages(id: string) {
  return prisma.chatSession.findUnique({
    where: { id },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });
}

export async function deleteChat(id: string): Promise<void> {
  await prisma.chatSession.delete({ where: { id } });
}

function restrictTools(tools: ChatTools | undefined, allowed: ReadonlySet<string> | null): ChatTools | undefined {
  if (!tools || !allowed) return tools;
  const definitions = tools.definitions.filter((definition) => allowed.has(definition.name));
  if (!definitions.length) return undefined;
  return {
    definitions,
    status: tools.status,
    run: async (name, input) => (allowed.has(name) ? tools.run(name, input) : { content: `The tool ${name} is not available in this conversation.`, isError: true }),
  };
}

const SLACK_NOTE: Record<AssistantScope['language'], string> = {
  auto: 'Answer in the language of the question.',
  en: 'Answer in English.',
  tr: 'Answer in Turkish.',
};

function replyChannelBlock(scope: AssistantScope): string {
  return [
    '<reply_channel>',
    'This conversation happens in a Slack thread, not in the wizmoni panel. Keep answers short and scannable: a direct answer first, then a few bullet points; no tables and no headings deeper than one level. Links to wizmoni pages may be relative; they are made absolute for Slack.',
    SLACK_NOTE[scope.language],
    scope.propose
      ? 'Changes you propose appear as approval cards in the thread.'
      : 'You cannot propose changes here; when a change would help, say what to change and where in wizmoni, and never write a wizmoni-action block.',
    `You may use only these kinds of information: ${[...scope.scopes].join(', ') || 'none'}. When a question needs anything else, say that this bot is not allowed to read it.`,
    '</reply_channel>',
    ...(scope.purpose ? ['<bot_role>', 'The team set up this bot for a particular job. Follow this description of its role and focus, within the limits above:', scope.purpose, '</bot_role>'] : []),
  ].join('\n');
}

/** Several tool sets offered as one: every definition, each call sent to the set that defines it. */
function combineTools(...sets: (ChatTools | undefined)[]): ChatTools | undefined {
  const present = sets.filter((set): set is ChatTools => Boolean(set));
  if (!present.length) return undefined;
  const owner = (name: string) => present.find((set) => set.definitions.some((definition) => definition.name === name));
  return {
    definitions: present.flatMap((set) => set.definitions),
    status: (name, input) => owner(name)?.status(name, input) ?? name,
    run: async (name, input) => (await owner(name)?.run(name, input)) ?? { content: `Unknown tool ${name}.`, isError: true },
  };
}

export async function* replyStream(sessionId: string, question: string, userId: string, options: { scope?: AssistantScope } = {}): AsyncGenerator<ChatChunk> {
  const scope = options.scope ?? null;
  const allowed = scope ? allowedTools(scope) : null;
  const session = await prisma.chatSession.findUnique({
    where: { id: sessionId },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });
  if (!session) {
    yield { kind: 'error', message: 'This conversation no longer exists.' };
    return;
  }
  let machine: { id: string; name: string } | null = null;
  if (session.engine === 'agent') {
    const agent = session.agentId ? await prisma.agent.findUnique({ where: { id: session.agentId } }) : null;
    if (!agent || agent.revokedAt) {
      yield { kind: 'error', message: 'The machine this conversation ran on has been removed. Start a new conversation.' };
      return;
    }
    if (agent.userId !== userId) {
      yield { kind: 'error', message: 'This conversation runs on someone else\'s machine. Start your own conversation to ask a question.' };
      return;
    }
    if (!agentReady(agent)) {
      yield { kind: 'error', message: `${agent.name} is offline or has no Claude Code. Start the agent on it and ask again.` };
      return;
    }
    machine = { id: agent.id, name: agent.name };
  }
  await prisma.chatMessage.create({ data: { sessionId, role: 'user', content: question } });
  if (session.messages.length === 0 && session.title.startsWith('…')) {
    await prisma.chatSession.update({ where: { id: sessionId }, data: { title: question.slice(0, 120) } });
  }

  const settings = await assistantSettings();
  const choice = resolveChoice(settings, await projectClaude(session.projectId), 'chat', scope ? { model: scope.model, effort: scope.effort } : null);
  const project = await prisma.project.findUnique({ where: { id: session.projectId }, select: { id: true, slug: true, name: true } });
  const subject = chatSubjectOf(session.subject);
  const live = await buildContext({ projectId: session.projectId, resourceId: session.resourceId, findingId: session.findingId, history: settings.history && (!scope || scope.scopes.has('metrics')), scopes: scope?.scopes ?? null });
  const base = subject ? `${live}\n\n${subjectBlock(subject)}` : live;
  const context = scope ? `${base}\n\n${replyChannelBlock(scope)}` : base;
  const history: HistoryTurn[] = session.messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .slice(-20)
    .map((message) => ({ role: message.role as 'user' | 'assistant', content: message.content }));

  let source: AsyncGenerator<ChatChunk>;
  if (session.engine === 'claude-code') {
    source = cliChat({ question, context, resumeId: session.externalId, model: choice.model, effort: choice.effort });
  } else if (session.engine === 'agent' && machine) {
    source = agentChat({
      agentId: machine.id,
      machine: machine.name,
      question,
      context,
      resumeId: session.externalId,
      model: choice.model,
      effort: choice.effort,
    });
  } else {
    const { key } = await anthropicKey();
    if (!key) {
      yield { kind: 'error', message: 'No Anthropic API key is configured. Add one in Settings, or switch this conversation to Claude Code.' };
      return;
    }
    source = apiChat({
      apiKey: key,
      model: choice.model,
      effort: choice.effort,
      fallbacks: settings.fallbacks,
      history,
      context,
      question,
      tools: restrictTools(
        combineTools(settings.history ? historyTools(session.projectId) : undefined, project ? logTools(project, userId) : undefined, project ? consoleTools(project, sessionId, userId) : undefined),
        allowed,
      ),
    });
  }

  let answer = '';
  const proposed: string[] = [];
  for await (const chunk of source) {
    if (chunk.kind === 'session') {
      await prisma.chatSession.update({ where: { id: sessionId }, data: { externalId: chunk.id } });
      continue;
    }
    if (chunk.kind === 'delta') answer += chunk.text;
    if (chunk.kind === 'action') proposed.push(chunk.action.id);
    if (chunk.kind === 'done') {
      const written = project && (!scope || scope.propose) ? await proposalsIn(chunk.text || answer, { project, sessionId, userId }) : { text: actionBlocks(chunk.text || answer).text, actions: [], errors: [] };
      for (const action of written.actions) {
        proposed.push(action.id);
        yield { kind: 'action', action };
      }
      const meta = { ...chunk.meta, ...(written.errors.length ? { actionErrors: written.errors } : {}) };
      const message = await prisma.chatMessage.create({ data: { sessionId, role: 'assistant', content: written.text, meta: meta as object } });
      await linkActions(sessionId, message.id, proposed);
      await prisma.chatSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } });
      yield { ...chunk, text: written.text };
      continue;
    }
    if (chunk.kind === 'error' && answer) {
      const message = await prisma.chatMessage.create({ data: { sessionId, role: 'assistant', content: answer, meta: { error: chunk.message } } });
      await linkActions(sessionId, message.id, proposed);
    }
    yield chunk;
  }
}

async function proposalsIn(text: string, input: { project: { id: string; name: string; slug: string }; sessionId: string; userId: string }): Promise<{ text: string; actions: ActionView[]; errors: string[] }> {
  const found = actionBlocks(text);
  const actions: ActionView[] = [];
  const errors: string[] = [];
  for (const block of found.blocks) {
    try {
      actions.push(await proposeAction({ ...input, change: JSON.parse(block) }));
    } catch (error) {
      errors.push(error instanceof ActionRejected ? error.message : error instanceof SyntaxError ? `The proposal is not valid JSON: ${error.message}` : describeError(error));
    }
  }
  return { text: found.text, actions, errors };
}
