import { resolveChoice } from '@/core/claude/processes';
import type { ChatSubject } from '@/core/claude/subject';
import { chatSubjectOf, subjectBlock } from '@/core/claude/subject';
import type { Engine } from '@/core/claude/prompts';
import { CHAT_SYSTEM } from '@/core/claude/prompts';
import { coded } from '@/core/format/coded';
import { agentReady, readyAgentFor } from '@/services/agent/registry';
import { prisma } from '@/services/db/client';
import { asAssistant } from '@/services/remote/context';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { buildContext } from './context';
import type { EngineFile } from '@/core/files/claude';
import { FILES_ONLY, fileBlocks } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import { wantsDocument } from '@/core/claude/sandbox';
import { FileRefused, attachFiles, claimFiles, engineFiles, saveProduced, saveWritten } from '@/services/files/store';
import type { ChatChunk, ChatTools } from './engines';
import { agentChat, apiChat, cliChat } from './engines';
import { logTools } from './log-tools';
import { historyTools } from './metric-history';
import { consoleTools } from './console-tools';
import { actionBlocks } from '@/core/claude/console';
import type { ActionView } from '@/core/claude/console';
import { ActionRejected, linkActions, proposeAction } from '@/services/assistant/actions';
import { describeError } from '@/core/format/errors';
import type { AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS, grantedList, isFullAccess, scopesOfGrants, toolAllowed } from '@/core/claude/access';
import type { Role } from '@/core/auth/roles';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE } from '@/shared/i18n/config';
import { projectAssistantGrants } from '@/services/auth/assistant-access';
import { exploreTools } from './explore-tools';
import { fileTools } from './file-tools';
import { chatHistory } from './chat-history';
import { endReply, startReply } from './running';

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

function readAsAssistant(tools: ChatTools | undefined, user: { name: string; email: string } | null): ChatTools | undefined {
  return tools ? { ...tools, run: (name, input) => asAssistant(user, async () => tools.run(name, input)) } : undefined;
}

function grantedTools(tools: ChatTools | undefined, grants: AssistantGrants): ChatTools | undefined {
  if (!tools || isFullAccess(grants)) return tools;
  const allowed = (name: string) => toolAllowed(name, grants);
  const definitions = tools.definitions.filter((definition) => allowed(definition.name));
  if (!definitions.length) return undefined;
  return {
    definitions,
    status: tools.status,
    run: async (name, input) => (allowed(name) ? tools.run(name, input) : { content: `The tool ${name} is outside this person's assistant access.`, isError: true }),
  };
}

export function accessBlock(role: Role, grants: AssistantGrants): string {
  if (isFullAccess(grants)) return `<assistant_access role="${role}">full: every kind of data in this project, stored data and read-only SQL included</assistant_access>`;
  const missing = ASSISTANT_GRANTS.filter((grant) => !grants[grant]);
  return `<assistant_access role="${role}">granted: ${grantedList(grants).join(', ') || 'none'}; not granted: ${missing.join(', ')}</assistant_access>`;
}

export async function* replyStream(sessionId: string, question: string, userId: string, fileIds: readonly string[] = [], locale: Locale = DEFAULT_LOCALE): AsyncGenerator<ChatChunk> {
  const stop = startReply(sessionId);
  try {
    yield* reply({ sessionId, question, userId, fileIds, locale, signal: stop.signal });
  } finally {
    endReply(sessionId, stop);
  }
}

async function* reply({ sessionId, question, userId, fileIds, locale, signal }: { sessionId: string; question: string; userId: string; fileIds: readonly string[]; locale: Locale; signal: AbortSignal }): AsyncGenerator<ChatChunk> {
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
  let attached: FileView[];
  try {
    attached = await claimFiles(fileIds, { ownerId: userId, place: 'chat', projectId: session.projectId });
  } catch (error) {
    if (!(error instanceof FileRefused)) throw error;
    yield { kind: 'error', message: error.key, params: error.params };
    return;
  }
  const asked = await prisma.chatMessage.create({ data: { sessionId, role: 'user', content: question } });
  await attachFiles(fileIds, { messageId: asked.id });
  if (session.messages.length === 0 && session.title.startsWith('…')) {
    await prisma.chatSession.update({ where: { id: sessionId }, data: { title: (question || attached.map((file) => file.name).join(', ')).slice(0, 120) } });
  }
  const files: EngineFile[] = await engineFiles(fileIds);
  const wanted = question || FILES_ONLY;

  const settings = await assistantSettings();
  const choice = resolveChoice(settings, await projectClaude(session.projectId), 'chat');
  const project = await prisma.project.findUnique({ where: { id: session.projectId }, select: { id: true, slug: true, name: true } });
  const subject = chatSubjectOf(session.subject);
  const access = await projectAssistantGrants(userId, session.projectId);
  if (!access) {
    yield { kind: 'error', message: 'You have no access to this project.' };
    return;
  }
  const grants = access.grants;
  const full = isFullAccess(grants);
  const live = await buildContext({ projectId: session.projectId, resourceId: session.resourceId, findingId: session.findingId, history: settings.history && grants.metrics, scopes: full ? null : scopesOfGrants(grants) });
  const context = `${subject ? `${live}\n\n${subjectBlock(subject)}` : live}\n\n${accessBlock(access.role, grants)}`;
  const written: FileView[] = [];
  let leftOut = 0;
  let source: AsyncGenerator<ChatChunk>;
  if (session.engine === 'claude-code') {
    source = cliChat({ question: wanted, context, resumeId: session.externalId, model: choice.model, effort: choice.effort, files, signal });
  } else if (session.engine === 'agent' && machine) {
    source = agentChat({
      agentId: machine.id,
      machine: machine.name,
      question: wanted,
      context,
      resumeId: session.externalId,
      model: choice.model,
      effort: choice.effort,
      files,
      signal,
    });
  } else {
    const { key } = await anthropicKey();
    if (!key) {
      yield { kind: 'error', message: 'No Anthropic API key is configured. Add one in Settings, or switch this conversation to Claude Code.' };
      return;
    }
    const earlier = await chatHistory(session.messages, files, { model: choice.model, asked: wanted.length + context.length + CHAT_SYSTEM.length });
    leftOut = earlier.left;
    source = apiChat({
      apiKey: key,
      model: choice.model,
      effort: choice.effort,
      fallbacks: settings.fallbacks,
      history: earlier.turns,
      context,
      question: earlier.lead ? `${earlier.lead}\n\n${wanted}` : wanted,
      files,
      signal,
      ...(settings.sandbox
        ? {
            sandbox: {
              container: session.externalId,
              documents: wantsDocument([...session.messages.filter((message) => message.role === 'user').map((message) => message.content), wanted]),
              keep: async (file: { name: string; data: Buffer }) => {
                const saved = await saveProduced({ projectId: session.projectId, ownerId: userId, place: 'chat', ...file });
                if ('file' in saved) written.push(saved.file);
                return saved;
              },
            },
          }
        : {}),
      tools: grantedTools(
        readAsAssistant(
          combineTools(
            settings.history ? historyTools(session.projectId) : undefined,
            project ? logTools(project, userId) : undefined,
            project ? consoleTools(project, sessionId, userId) : undefined,
            fileTools({ projectId: session.projectId, userId, locale, onFile: (file) => written.push(file) }),
            project ? exploreTools({ project, user: { id: userId }, grants, consoleAdmin: access.consoleAdmin, shut: access.shut }) : undefined,
          ),
          await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } }),
        ),
        grants,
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
      const made = project ? await proposalsIn(chunk.text || answer, { project, sessionId, userId }) : { text: actionBlocks(chunk.text || answer).text, actions: [], errors: [] };
      for (const action of made.actions) {
        proposed.push(action.id);
        yield { kind: 'action', action };
      }
      const found = fileBlocks(made.text);
      const fileErrors: string[] = [];
      for (const file of found.files) {
        const saved = await saveWritten({ projectId: session.projectId, ownerId: userId, place: 'chat', file, locale });
        if ('error' in saved) fileErrors.push(saved.error);
        else {
          written.push(saved.file);
          yield { kind: 'file', file: saved.file };
        }
      }
      const meta = { ...chunk.meta, ...(leftOut ? { leftOut } : {}), ...(made.errors.length ? { actionErrors: made.errors } : {}), ...(fileErrors.length ? { fileErrors: [...(Array.isArray(chunk.meta.fileErrors) ? chunk.meta.fileErrors : []), ...fileErrors] } : {}) };
      const message = await prisma.chatMessage.create({ data: { sessionId, role: 'assistant', content: found.text, meta: meta as object } });
      await linkActions(sessionId, message.id, proposed);
      await attachFiles(written.map((file) => file.id), { messageId: message.id });
      await prisma.chatSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } });
      yield { ...chunk, text: found.text };
      continue;
    }
    if (chunk.kind === 'error' && answer) {
      const message = await prisma.chatMessage.create({ data: { sessionId, role: 'assistant', content: answer, meta: { error: coded(chunk.message, chunk.params) } } });
      await linkActions(sessionId, message.id, proposed);
      await attachFiles(written.map((file) => file.id), { messageId: message.id });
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
