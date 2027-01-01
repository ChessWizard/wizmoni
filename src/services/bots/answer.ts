import type { FlowOffer } from '@/core/botflow/claude';
import type { BotProvider, ProjectAccess } from '@/core/bots/model';
import type { SourceUse } from '@/core/bots/sources';
import { RESOURCE_SCOPES } from '@/core/bots/model';
import type { ReplyMode } from '@/core/bots/prompt';
import { botSystemPrompt, botTurnContext } from '@/core/bots/prompt';
import type { ActionView } from '@/core/claude/console';
import type { EngineFile } from '@/core/files/claude';
import { resolveChoice } from '@/core/claude/processes';
import { toldFailure } from '@/core/claude/attempts';
import { fittingTurns } from '@/core/claude/turns';
import { coded } from '@/core/format/coded';
import type { Language } from '@/core/languages/model';
import { buildContext } from '@/services/claude/context';
import { enabledHelpProjects } from '@/services/help/public';
import type { HistoryTurn } from '@/services/claude/engines';
import { apiChat } from '@/services/claude/engines';
import { listResources } from '@/services/resources/repo';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { BotRecord } from './repo';
import type { ToolSource } from './sources';
import { botToolSources } from './sources';
import type { ToolUse } from './tools';
import { botTools } from './tools';

export type { SourceUse } from '@/core/bots/sources';

export interface AnswerInput {
  bot: Pick<BotRecord, 'name' | 'description' | 'audience' | 'config'> & Partial<Pick<BotRecord, 'id'>>;
  knowledge: readonly { title: string; content: string }[];
  access: readonly ProjectAccess[];
  provider: BotProvider;
  mode: ReplyMode;
  asker: { name: string; userId: string | null } | null;
  focus: ProjectAccess | null;
  history: HistoryTurn[];
  question: string;
  files?: readonly EngineFile[];
  meeting?: { title: string; transcript: string; language?: Language | null } | null;
  greeted?: string | null;
  openWith?: string | null;
  sessionFor?: ((access: ProjectAccess) => Promise<string>) | null;
  flows?: readonly FlowOffer[] | null;
  guidance?: string | null;
  within?: string | null;
  visitor?: readonly string[] | null;
  about?: readonly string[] | null;
  on?: { delta?: (text: string) => void; reading?: () => void } | null;
  now?: number;
}

export interface AnswerMeta {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  tools: ToolUse[];
  sources: SourceUse[];
  ms: number;
  error?: string;
}

export interface AnswerResult {
  text: string;
  actions: ActionView[];
  handedOff: string | null;
  error: string | null;
  meta: AnswerMeta;
  flow?: { start: string | null; offer: string[] };
}

export async function botsReady(): Promise<boolean> {
  return Boolean((await anthropicKey()).key);
}

async function visibleResources(access: readonly ProjectAccess[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  await Promise.all(
    access
      .filter((item) => RESOURCE_SCOPES.some((scope) => item.scopes.has(scope)))
      .map(async (item) => {
        const rows = await listResources(item.projectId).catch(() => null);
        if (!rows) return;
        const allowed = item.resources;
        out.set(
          item.projectId,
          rows.filter((row) => !allowed || allowed.has(row.id)).map((row) => `${row.name} (${row.kind})`),
        );
      }),
  );
  return out;
}

async function withHelpCenters(access: readonly ProjectAccess[]): Promise<ProjectAccess[]> {
  const wanted = access.filter((item) => item.scopes.has('help')).map((item) => item.projectId);
  const live = await enabledHelpProjects(wanted).catch(() => new Set<string>());
  return access.flatMap((item) => {
    if (!item.scopes.has('help') || live.has(item.projectId)) return [item];
    const scopes = new Set([...item.scopes].filter((scope) => scope !== 'help'));
    return scopes.size ? [{ ...item, scopes }] : [];
  });
}

export async function answerAsBot(request: AnswerInput): Promise<AnswerResult> {
  const access = await withHelpCenters(request.access);
  const focus = request.focus ? (access.find((item) => item.projectId === request.focus?.projectId) ?? null) : null;
  const input: AnswerInput = { ...request, access, focus };
  const started = input.now ?? Date.now();
  const uses: ToolUse[] = [];
  const cited: SourceUse[] = [];
  const meta = (extra: Partial<AnswerMeta> = {}): AnswerMeta => ({ model: null, inputTokens: 0, outputTokens: 0, tools: uses, sources: cited, ms: Date.now() - started, ...extra });
  const { key } = await anthropicKey();
  if (!key) return { text: '', actions: [], handedOff: null, error: 'bots.error.noKey', meta: meta({ error: 'bots.error.noKey' }) };

  const settings = await assistantSettings();
  const choice = resolveChoice(settings, input.focus ? await projectClaude(input.focus.projectId) : null, 'chat', { model: input.bot.config.model, effort: input.bot.config.effort });
  const internal = input.bot.audience === 'internal';
  let live: string | null = null;
  if (internal && input.focus && !input.focus.resources) {
    live = await buildContext({ projectId: input.focus.projectId, history: settings.history && input.focus.scopes.has('metrics'), scopes: input.focus.scopes }).catch(() => null);
  }
  const resources = internal ? await visibleResources(input.access) : new Map<string, string[]>();
  const sources: ToolSource[] = input.bot.id ? await botToolSources(input.bot.id).catch(() => []) : [];
  let handedOff: string | null = null;
  const flow: { start: string | null; offer: string[] } = { start: null, offer: [] };
  const flows = input.flows ?? [];
  const tools = botTools(
    {
      audience: input.bot.audience,
      access: input.access,
      userId: input.asker?.userId ?? null,
      handoff: input.bot.config.unknownPolicy === 'handoff',
      sessionFor: input.sessionFor ?? null,
      onHandOff: async (reason) => {
        handedOff = reason || 'hand-off';
      },
      sources,
      ...(flows.length
        ? {
            flows,
            onFlow: (action: 'start' | 'offer', ids: string[]) => {
              if (action === 'start') flow.start = ids[0] ?? null;
              else flow.offer = ids;
            },
          }
        : {}),
    },
    uses,
    cited,
  );
  const system = botSystemPrompt({ name: input.bot.name, description: input.bot.description, audience: input.bot.audience, config: input.bot.config, knowledge: input.knowledge, sources: sources.map((source) => ({ name: source.name, kind: source.kind, live: source.config.liveRead })), ...(flows.length ? { flows } : {}) });
  const files = input.files ?? [];
  const context = botTurnContext({
    now: new Date(started).toISOString(),
    provider: input.provider,
    mode: input.mode,
    audience: input.bot.audience,
    asker: input.asker ? { name: input.asker.name, known: Boolean(input.asker.userId) } : null,
    access: input.access,
    focus: input.focus?.slug ?? null,
    live,
    meeting: input.meeting ?? null,
    resources,
    greeted: input.greeted ?? null,
    openWith: input.openWith ?? null,
    sources: sources.length > 0,
    guidance: input.guidance ?? null,
    within: input.within ?? null,
    visitor: input.visitor ?? null,
    about: input.about ?? null,
  });

  const history = fittingTurns(input.history, { model: choice.model, asked: system.length + context.length + input.question.length + JSON.stringify(tools?.definitions ?? []).length, files });

  let text = '';
  let streamed = '';
  let error: string | null = null;
  let model: string | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  const actions: ActionView[] = [];
  try {
    for await (const chunk of apiChat({ apiKey: key, model: choice.model, effort: choice.effort, fallbacks: settings.fallbacks, history, context, question: input.question, files, tools, system })) {
      if (chunk.kind === 'delta') {
        streamed += chunk.text;
        input.on?.delta?.(chunk.text);
      } else if (chunk.kind === 'status') input.on?.reading?.();
      else if (chunk.kind === 'action') actions.push(chunk.action);
      else if (chunk.kind === 'error') error = coded(chunk.message, chunk.params);
      else if (chunk.kind === 'done') {
        text = chunk.text || streamed;
        model = typeof chunk.meta.model === 'string' ? chunk.meta.model : null;
        inputTokens = typeof chunk.meta.inputTokens === 'number' ? chunk.meta.inputTokens : 0;
        outputTokens = typeof chunk.meta.outputTokens === 'number' ? chunk.meta.outputTokens : 0;
        cacheReadTokens = typeof chunk.meta.cacheReadTokens === 'number' ? chunk.meta.cacheReadTokens : 0;
        cacheWriteTokens = typeof chunk.meta.cacheWriteTokens === 'number' ? chunk.meta.cacheWriteTokens : 0;
      }
    }
  } catch (caught) {
    error = toldFailure(caught);
  }
  const answer = (text || streamed).trim();
  return { text: answer, actions, handedOff, error, ...(flows.length ? { flow } : {}), meta: meta({ model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, ...(error ? { error } : {}) }) };
}
