import Anthropic from '@anthropic-ai/sdk';
import type { BetaContentBlockParam, BetaMessage, BetaMessageParam, BetaTool, BetaToolResultBlockParam, BetaToolUnion, BetaToolUseBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { mkdir } from 'node:fs/promises';
import type { z } from 'zod';
import type { ClaudeJob } from '@/core/agent/protocol';
import { claudeArgs, claudeFlagsFromHelp, claudeHasAuthCommand, claudeLoginFrom, claudeResultLine, claudeStdin, claudeStreams } from '@/core/agent/protocol';
import { StructuredFailure } from '@/core/claude/attempts';
import { limitsOf, tooLong } from '@/core/claude/limits';
import { effortFor, modelTraits } from '@/core/claude/models';
import type { AnalysisResult, Effort } from '@/core/claude/prompts';
import { ANALYSIS_JSON_SCHEMA, ANALYSIS_JSON_SHAPE, ASSISTANT_SYSTEM, CHAT_SYSTEM, analysisSchema, extractJsonObject } from '@/core/claude/prompts';
import type { ActionView } from '@/core/claude/console';
import { ClaudeRefused } from '@/core/claude/refusal';
import { SANDBOX_INSTRUCTION } from '@/core/claude/sandbox';
import { parseCliLine } from '@/core/claude/stream';
import type { EngineFile, PreparedFiles } from '@/core/files/claude';
import { cliRefusal, mediaRefusal, prepareFiles, withFiles } from '@/core/files/claude';
import type { FileView, ImageType } from '@/core/files/model';
import { describeError } from '@/core/format/errors';
import { cancelJob, enqueueClaude, followJob, waitForJob } from '@/services/agent/jobs';
import { underHome } from '@/services/paths';
import { run, stream, which } from '@/services/shell/exec';
import { assertOutputSchema, cliOutputSchema } from './output-schema';
import type { Sandbox } from './sandbox';
import { CODE_TOOL, collectProduced, containerOf, forget, inputBlocks, placeInputs, producedIds, sandboxRefusal } from './sandbox';

/**
 * Three ways to reach Claude. The API engine uses an Anthropic API key with the Messages
 * API. The Claude Code engine runs the `claude` CLI beside the server, signed in with
 * whatever account that machine has. The agent engine sends the same request to a
 * person's own paired machine, where their own Claude Code answers. Both CLI engines
 * start Claude Code with the arguments `claudeArgs` builds: no tools, no MCP servers, no
 * customisations, wherever the installed version knows those switches.
 */
export type ChatChunk =
  | { kind: 'delta'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'status'; status: string }
  | { kind: 'session'; id: string }
  | { kind: 'action'; action: ActionView }
  | { kind: 'file'; file: FileView }
  | { kind: 'done'; text: string; meta: Record<string, unknown> }
  | { kind: 'error'; message: string; params?: Record<string, string | number> };

export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  files?: readonly EngineFile[];
}

/** Tools wizmoni answers itself during a conversation on the API engine; each call is validated by `run`. */
export interface ChatTools {
  definitions: BetaTool[];
  /** What the screen shows while a call runs. */
  status: (name: string, input: unknown) => string;
  run: (name: string, input: unknown) => Promise<{ content: string; isError?: boolean; action?: ActionView; file?: FileView }>;
}

/** Tool rounds one question may take before Claude is asked to answer with what it has. */
const MAX_TOOL_ROUNDS = 8;
const MAX_PAUSES = 12;

export interface AnalysisOutcome {
  result: AnalysisResult | null;
  text: string;
  model?: string;
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const CLI_TIMEOUT_MS = 900_000;

function apiDetail(error: InstanceType<typeof Anthropic.APIError>): string {
  const text = error.apiMessage ?? error.message;
  const kind = error.type && !text.includes(error.type) ? ` [${error.type}]` : '';
  return `${text}${kind}${error.requestID ? ` (request ${error.requestID})` : ''}`;
}

function apiError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was rejected.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'The API key has no access to this model.';
  if (error instanceof Anthropic.NotFoundError) return 'The model was not found. Check the model name in Settings.';
  if (error instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Try again shortly.';
  if (error instanceof Anthropic.BadRequestError) return `The request was rejected: ${apiDetail(error)}`;
  if (error instanceof Anthropic.APIError) return `Anthropic API error ${error.status ?? ''}: ${apiDetail(error)}`;
  return describeError(error);
}

function failedChunk(text: string, error?: unknown): ChatChunk {
  if (error instanceof ClaudeRefused) return { kind: 'error', message: error.key, params: error.params };
  const long = tooLong(text) ?? (error instanceof Anthropic.ContentTooLargeError ? { key: 'claude.error.tooLarge', params: {} } : null);
  return long ? { kind: 'error', message: long.key, params: long.params } : { kind: 'error', message: text };
}

function preparedFor(model: string, files: readonly EngineFile[]): PreparedFiles {
  const limits = limitsOf(model);
  const refusal = mediaRefusal(files, limits);
  if (refusal) throw new ClaudeRefused(refusal.key, refusal.params);
  return prepareFiles(files, limits.characters);
}

function userTurn(context: string, question: string): string {
  return `<context>\n${context}\n</context>\n\n${question}`;
}

function contextInput(context: string): string {
  return `<context>\n${context}\n</context>\n`;
}

export function fileContent(text: string, media: readonly EngineFile[]): string | BetaContentBlockParam[] {
  if (!media.length) return text;
  let images = 0;
  return [
    ...media.flatMap((file): BetaContentBlockParam[] => {
      if (file.kind === 'pdf') return [{ type: 'document', title: file.name.slice(0, 200), source: { type: 'base64', media_type: 'application/pdf', data: file.data } }];
      return [
        { type: 'text', text: `Image ${(images += 1)}: ${file.name}` },
        { type: 'image', source: { type: 'base64', media_type: file.mediaType as ImageType, data: file.data } },
      ];
    }),
    { type: 'text', text },
  ];
}

function cliFiles(files: readonly EngineFile[] | undefined, context: string, model: string): Pick<ClaudeJob, 'input' | 'files'> {
  const prepared = preparedFor(model, files ?? []);
  const refusal = cliRefusal(prepared.media);
  if (refusal) throw new ClaudeRefused(refusal.key, refusal.params);
  const input = contextInput(context);
  return {
    input: prepared.text ? `${input}\n${prepared.text}\n` : input,
    ...(prepared.media.length ? { files: prepared.media.map((file) => ({ name: file.name.slice(0, 200), mediaType: file.mediaType, data: file.data })) } : {}),
  };
}

/** Thinking, effort and fallbacks only where the chosen model takes them. */
function modelOptions(model: string, effort: Effort, fallbacks: boolean) {
  const traits = modelTraits(model);
  const chosen = effortFor(model, effort);
  return {
    traits,
    thinking: traits.adaptiveThinking ? { thinking: { type: 'adaptive' as const, display: 'summarized' as const } } : {},
    effort: chosen,
    fallbacks: fallbacks && traits.fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {},
  };
}

type CacheControl = { type: 'ephemeral' };
const EPHEMERAL: CacheControl = { type: 'ephemeral' };

function markLast(message: BetaMessageParam): BetaMessageParam {
  if (typeof message.content === 'string') return { ...message, content: [{ type: 'text', text: message.content, cache_control: EPHEMERAL }] } as BetaMessageParam;
  if (!Array.isArray(message.content)) return message;
  const blocks = [...message.content];
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.type === 'text' || block.type === 'tool_result' || block.type === 'tool_use') {
      blocks[index] = { ...block, cache_control: EPHEMERAL } as typeof block;
      return { ...message, content: blocks } as BetaMessageParam;
    }
  }
  return message;
}

export function cacheMarked(messages: readonly BetaMessageParam[], historyEnd: number): BetaMessageParam[] {
  const marks = new Set<number>();
  if (historyEnd > 0) marks.add(historyEnd - 1);
  if (messages.length) marks.add(messages.length - 1);
  return messages.map((message, index) => (marks.has(index) ? markLast(message) : message));
}

export function cachedTools<T extends { name: string }>(definitions: readonly T[]): (T & { cache_control?: CacheControl })[] {
  return definitions.map((definition, index) => (index === definitions.length - 1 ? { ...definition, cache_control: EPHEMERAL } : definition));
}

export async function* apiChat(input: {
  apiKey: string;
  model: string;
  effort: Effort;
  fallbacks: boolean;
  history: HistoryTurn[];
  context: string;
  question: string;
  tools?: ChatTools;
  system?: string;
  files?: readonly EngineFile[];
  signal?: AbortSignal;
  sandbox?: Sandbox;
}): AsyncGenerator<ChatChunk> {
  const client = new Anthropic({ apiKey: input.apiKey });
  const options = modelOptions(input.model, input.effort, input.fallbacks);
  let sandbox = input.sandbox ?? null;
  let container = sandbox?.container ?? null;
  let messages: BetaMessageParam[];
  let asking: (placed: readonly string[]) => BetaMessageParam;
  try {
    const asked = preparedFor(input.model, input.files ?? []);
    const content = fileContent(userTurn(input.context, withFiles(asked, input.question)), asked.media);
    asking = (placed) => ({ role: 'user', content: placed.length ? [...inputBlocks(placed), ...(typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content)] : content });
    messages = [
      ...input.history.map((turn): BetaMessageParam => {
        if (!turn.files?.length || turn.role !== 'user') return { role: turn.role, content: turn.content };
        const earlier = preparedFor(input.model, turn.files);
        return { role: 'user', content: fileContent(withFiles(earlier, turn.content), earlier.media) };
      }),
      asking([]),
    ];
  } catch (error) {
    yield failedChunk(describeError(error), error);
    return;
  }
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const historyEnd = input.history.length;
  let text = '';
  let toolCalls = 0;
  let rounds = 0;
  let retries = 0;
  let pauses = 0;
  let codeRuns = 0;
  const produced: string[] = [];
  const placed = sandbox && input.files?.length ? await placeInputs(client, input.files, input.signal) : [];
  if (placed.length) messages[historyEnd] = asking(placed);
  const ended = async function* (meta: Record<string, unknown>): AsyncGenerator<ChatChunk> {
    const kept = input.sandbox && produced.length ? await collectProduced(client, produced.splice(0), input.sandbox.keep) : { files: [], errors: [] };
    for (const file of kept.files) yield { kind: 'file', file };
    yield { kind: 'done', text, meta: { engine: 'api', ...meta, ...usage, toolCalls, ...(codeRuns ? { codeRuns } : {}), ...(kept.errors.length ? { fileErrors: kept.errors } : {}) } };
  };
  const stopped = () => ended({ model: input.model, stopped: true });
  try {
    while (true) {
      if (input.signal?.aborted) {
        yield* stopped();
        return;
      }
      if (text && !text.endsWith('\n')) {
        text += '\n\n';
        yield { kind: 'delta', text: '\n\n' };
      }
      const messageStream = client.beta.messages.stream(
        {
          model: input.model,
          max_tokens: options.traits.maxOutput,
          system: [{ type: 'text', text: sandbox ? `${input.system ?? CHAT_SYSTEM}\n\n${SANDBOX_INSTRUCTION}` : (input.system ?? CHAT_SYSTEM), cache_control: EPHEMERAL }],
          messages: cacheMarked(messages, historyEnd),
          ...(input.tools || sandbox ? { tools: cachedTools<BetaToolUnion & { name: string }>([...(sandbox ? [CODE_TOOL] : []), ...(input.tools?.definitions ?? [])]) } : {}),
          ...(sandbox ? containerOf(container, sandbox.documents) : {}),
          ...options.thinking,
          ...(options.effort ? { output_config: { effort: options.effort } } : {}),
          ...options.fallbacks,
        },
        input.signal ? { signal: input.signal } : undefined,
      );
      try {
        for await (const event of messageStream) {
          if (event.type === 'content_block_start') {
            if (event.content_block.type === 'server_tool_use') {
              codeRuns += 1;
              yield { kind: 'status', status: event.content_block.name === 'text_editor_code_execution' ? 'sandbox.write' : 'sandbox.run' };
            } else if (event.content_block.type === 'text' && event.index > 0 && text && !text.endsWith('\n')) {
              text += '\n\n';
              yield { kind: 'delta', text: '\n\n' };
            }
          } else if (event.type === 'content_block_delta') {
            if (event.delta.type === 'text_delta') {
              text += event.delta.text;
              yield { kind: 'delta', text: event.delta.text };
            } else if (event.delta.type === 'thinking_delta') {
              yield { kind: 'thinking', text: event.delta.thinking };
            }
          }
        }
      } catch (error) {
        const refusal = sandbox && !text && messages.length === historyEnd + 1 ? sandboxRefusal(error, container) : null;
        if (!refusal) throw error;
        container = null;
        if (refusal === 'sandbox') {
          sandbox = null;
          messages[historyEnd] = asking([]);
        }
        continue;
      }
      let final;
      try {
        final = await messageStream.finalMessage();
        retries = 0;
      } catch (error) {
        /* A tool input that could not be parsed, or a dropped connection: the turn is asked again, a few times. */
        if (error instanceof Anthropic.APIError || retries++ >= 2) throw error;
        continue;
      }
      usage.inputTokens += final.usage.input_tokens;
      usage.outputTokens += final.usage.output_tokens;
      usage.cacheReadTokens += final.usage.cache_read_input_tokens ?? 0;
      usage.cacheWriteTokens += final.usage.cache_creation_input_tokens ?? 0;
      produced.push(...producedIds(final.content));
      if (final.container && final.container.id !== container) {
        container = final.container.id;
        yield { kind: 'session', id: container };
      }
      if (final.stop_reason === 'pause_turn' && pauses < MAX_PAUSES) {
        pauses += 1;
        messages.push({ role: 'assistant', content: final.content });
        continue;
      }
      if (final.stop_reason === 'refusal') {
        yield { kind: 'error', message: final.stop_details?.explanation ?? 'The model declined this request.' };
        return;
      }
      const uses = final.content.filter((block): block is BetaToolUseBlock => block.type === 'tool_use');
      /* A tool call cut off at max_tokens may parse as a shorter valid one; it is never run. */
      if (final.stop_reason === 'max_tokens' && uses.length > 0) throw new Error('The answer was cut off while asking for history; ask again, or ask for a shorter window.');
      if (!input.tools || final.stop_reason !== 'tool_use' || uses.length === 0) {
        yield* ended({ model: final.model, stopReason: final.stop_reason });
        return;
      }
      rounds += 1;
      messages.push({ role: 'assistant', content: final.content });
      const results: BetaToolResultBlockParam[] = [];
      for (const use of uses) {
        if (rounds > MAX_TOOL_ROUNDS) {
          results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'The lookup limit for this question is reached. Answer with what you have read so far.' });
          continue;
        }
        toolCalls += 1;
        yield { kind: 'status', status: input.tools.status(use.name, use.input) };
        const result = await input.tools.run(use.name, use.input);
        if (result.action) yield { kind: 'action', action: result.action };
        if (result.file) yield { kind: 'file', file: result.file };
        results.push({ type: 'tool_result', tool_use_id: use.id, content: result.content, ...(result.isError ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
    }
  } catch (error) {
    if (input.signal?.aborted) yield* stopped();
    else yield failedChunk(apiError(error), error);
  } finally {
    if (placed.length || produced.length) void forget(client, [...placed, ...produced]);
  }
}

export function apiFailure(error: unknown): Error {
  if (error instanceof StructuredFailure || error instanceof ClaudeRefused) return error;
  const message = apiError(error);
  if (error instanceof Anthropic.ContentTooLargeError || (error instanceof Anthropic.BadRequestError && tooLong(error.message))) return new StructuredFailure(message, 'context');
  if (error instanceof Anthropic.APIConnectionError) return new StructuredFailure(message, 'transient');
  if (error instanceof Anthropic.APIError && (error.status === 408 || error.status === 429 || (error.status ?? 0) >= 500)) return new StructuredFailure(message, 'transient');
  return new Error(message);
}

function envelopeText(stdout: string): string {
  try {
    const envelope = JSON.parse(stdout) as { result?: unknown };
    return typeof envelope.result === 'string' ? envelope.result.trim() : '';
  } catch {
    return '';
  }
}

export function cliFailure(result: { code: number; stdout: string; stderr: string; timedOut?: boolean }): Error {
  if (result.timedOut) return new StructuredFailure(`Claude Code did not finish within ${Math.round(CLI_TIMEOUT_MS / 60_000)} minutes.`, 'budget');
  const message = result.stderr.trim().slice(-400) || envelopeText(result.stdout).slice(-400) || result.stdout.trim().slice(-400) || `claude exited with ${result.code}`;
  return new StructuredFailure(message, tooLong(message) ? 'context' : 'transient');
}

export function apiStructured<S extends z.ZodType>(message: Pick<BetaMessage, 'content' | 'model' | 'stop_reason' | 'stop_details'>, schema: S): StructuredOutcome<z.infer<S>> {
  if (message.stop_reason === 'refusal') throw new Error(message.stop_details?.explanation ?? 'The model declined this request.');
  const text = message.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim();
  if (message.stop_reason === 'model_context_window_exceeded') throw new StructuredFailure("The model's context window was full before the answer was complete.", 'context');
  if (message.stop_reason === 'max_tokens')
    throw new StructuredFailure(text ? 'The answer was cut off before it was complete. Try again with a lower effort.' : 'Claude spent its whole output budget thinking and wrote no answer. Try again with a lower effort.', 'budget');
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = extractJsonObject(text);
  }
  const checked = schema.safeParse(parsed);
  return { result: checked.success ? checked.data : null, text, model: message.model };
}

const SCHEMA_TOO_COMPLEX = /too complex for compilation|compiled grammar|grammar compilation|schema compilation/i;

export function structuredContent(context: string, instruction: string, files: readonly EngineFile[], model = ''): string | BetaContentBlockParam[] {
  const prepared = preparedFor(model, files);
  return fileContent(userTurn(context, withFiles(prepared, instruction)), prepared.media);
}

async function structuredApi<S extends z.ZodType>(input: { apiKey: string; model: string; effort: Effort; fallbacks: boolean; context: string; instruction: string; schema: S; jsonShape?: string; files?: readonly EngineFile[] }): Promise<StructuredOutcome<z.infer<S>>> {
  const client = new Anthropic({ apiKey: input.apiKey });
  const options = modelOptions(input.model, input.effort, input.fallbacks);
  const schema = assertOutputSchema(input.schema);
  const ask = (enforced: boolean) =>
    client.beta.messages
      .stream({
        model: input.model,
        max_tokens: options.traits.maxOutput,
        system: [{ type: 'text', text: ASSISTANT_SYSTEM, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: structuredContent(input.context, enforced ? input.instruction : `${input.instruction}\n\n${input.jsonShape}`, input.files ?? [], input.model) }],
        ...options.thinking,
        ...(enforced ? { output_config: { ...(options.effort ? { effort: options.effort } : {}), format: { type: 'json_schema' as const, schema } } } : options.effort ? { output_config: { effort: options.effort } } : {}),
        ...options.fallbacks,
      })
      .finalMessage();
  try {
    try {
      return apiStructured(await ask(true), input.schema);
    } catch (error) {
      if (!input.jsonShape || !(error instanceof Anthropic.BadRequestError) || !SCHEMA_TOO_COMPLEX.test(error.message)) throw error;
      return apiStructured(await ask(false), input.schema);
    }
  } catch (error) {
    throw apiFailure(error);
  }
}

export async function apiAnalysis(input: {
  apiKey: string;
  model: string;
  effort: Effort;
  fallbacks: boolean;
  context: string;
  instruction: string;
  files?: readonly EngineFile[];
}): Promise<AnalysisOutcome> {
  return structuredApi({ apiKey: input.apiKey, model: input.model, effort: input.effort, fallbacks: input.fallbacks, context: input.context, instruction: input.instruction, schema: analysisSchema, files: input.files });
}

export interface ClaudeCodeStatus {
  available: boolean;
  version?: string;
  error?: string;
  flags: string[];
}

const cliState: { checkedAt: number; value: ClaudeCodeStatus } = { checkedAt: 0, value: { available: false, flags: [] } };

/** Whether Claude Code answers beside the server, and which switches it knows. Checked at most once a minute. */
export async function claudeCodeStatus(): Promise<ClaudeCodeStatus> {
  if (Date.now() - cliState.checkedAt < 60_000) return cliState.value;
  let value: ClaudeCodeStatus;
  if (!(await which('claude'))) value = { available: false, error: 'claude is not on PATH (set CLAUDE_BIN to pin it)', flags: [] };
  else {
    const failed = (error: Error) => ({ code: -1, stdout: '', stderr: error.message });
    const version = await run('claude', ['--version'], { timeoutMs: 15_000 }).catch(failed);
    if (version.code !== 0) value = { available: false, error: (version.stderr || version.stdout).trim().slice(0, 200), flags: [] };
    else {
      const help = await run('claude', ['--help'], { timeoutMs: 15_000 }).catch(failed);
      const login = claudeHasAuthCommand(help.stdout) ? claudeLoginFrom((await run('claude', ['auth', 'status', '--json'], { timeoutMs: 15_000 }).catch(failed)).stdout) : {};
      value =
        login.loggedIn === false
          ? { available: false, version: version.stdout.trim(), error: 'Claude Code is signed out here; run `claude auth login` as the user wizmoni runs as', flags: claudeFlagsFromHelp(help.stdout) }
          : { available: true, version: version.stdout.trim(), flags: claudeFlagsFromHelp(help.stdout) };
    }
  }
  cliState.checkedAt = Date.now();
  cliState.value = value;
  return value;
}

async function assistantDir(): Promise<string> {
  const dir = underHome('assistant');
  await mkdir(dir, { recursive: true });
  return dir;
}

async function runJob(job: ClaudeJob, flags: readonly string[]) {
  const result = await run('claude', claudeArgs(job, flags), { cwd: await assistantDir(), input: claudeStdin(job), timeoutMs: CLI_TIMEOUT_MS });
  return claudeStreams(job) ? { ...result, stdout: claudeResultLine(result.stdout) } : result;
}

type CliLine = { stream: 'stdout' | 'stderr'; line: string } | { exit: number; error?: string };

/** Claude Code's stream-json, from either CLI engine, as chat chunks. */
async function* chatFromCli(source: AsyncIterable<CliLine>, meta: Record<string, unknown>, signal?: AbortSignal): AsyncGenerator<ChatChunk> {
  let text = '';
  let stderr = '';
  let streamed = false;
  let finished = false;
  for await (const item of source) {
    if ('exit' in item) {
      if (!finished && signal?.aborted) yield { kind: 'done', text, meta: { ...meta, stopped: true } };
      else if (!finished) yield failedChunk(item.error || stderr.trim().slice(-400) || `claude exited with ${item.exit}`);
      return;
    }
    if (item.stream === 'stderr') {
      stderr += `${item.line}\n`;
      continue;
    }
    for (const event of parseCliLine(item.line)) {
      if (event.kind === 'session') yield { kind: 'session', id: event.id };
      else if (event.kind === 'delta') {
        streamed = true;
        text += event.text;
        yield { kind: 'delta', text: event.text };
      } else if (event.kind === 'thinking') yield { kind: 'thinking', text: event.text };
      else if (event.kind === 'status') yield { kind: 'status', status: event.status };
      else if (event.kind === 'text' && !streamed) {
        text += event.text;
        yield { kind: 'delta', text: event.text };
      } else if (event.kind === 'result') {
        finished = true;
        if (event.sessionId) yield { kind: 'session', id: event.sessionId };
        if (event.isError) yield failedChunk(event.text || 'Claude Code reported an error.');
        else yield { kind: 'done', text: text || event.text, meta: { ...meta, costUsd: event.costUsd, durationMs: event.durationMs } };
      }
    }
  }
}

/** The JSON envelope `--output-format json` prints, read into an analysis. */
export function analysisFromEnvelope(stdout: string): AnalysisOutcome {
  let text = stdout;
  let model: string | undefined;
  try {
    const envelope = JSON.parse(stdout) as { result?: unknown; is_error?: boolean; subtype?: string; structured_output?: unknown; modelUsage?: Record<string, unknown> };
    if (envelope.is_error) throw new Error(typeof envelope.result === 'string' && envelope.result ? envelope.result : `Claude Code reported an error${envelope.subtype ? ` (${envelope.subtype})` : ''}.`);
    if (envelope.subtype && envelope.subtype !== 'success' && envelope.structured_output === undefined && !envelope.result) throw new StructuredFailure(`Claude Code stopped without an answer (${envelope.subtype}).`, envelope.subtype === 'error_max_turns' ? 'budget' : 'shape');
    if (typeof envelope.result === 'string') text = envelope.result;
    model = envelope.modelUsage ? Object.keys(envelope.modelUsage)[0] : undefined;
    const structured = analysisSchema.safeParse(envelope.structured_output);
    if (structured.success) return { result: structured.data, text, model };
  } catch (error) {
    if (error instanceof SyntaxError) return { result: null, text, model };
    throw error;
  }
  const parsed = analysisSchema.safeParse(extractJsonObject(text));
  return { result: parsed.success ? parsed.data : null, text, model };
}

function chatJob(input: { question: string; context: string; resumeId: string | null; model: string; effort: Effort; system?: string; files?: readonly EngineFile[] }): ClaudeJob {
  return {
    prompt: input.question,
    system: input.system ?? CHAT_SYSTEM,
    ...cliFiles(input.files, input.context, input.model),
    format: 'stream',
    persist: true,
    model: input.model,
    effort: effortFor(input.model, input.effort) ?? undefined,
    resumeId: input.resumeId ?? undefined,
  };
}

const ANALYSIS_CLI_SCHEMA = cliOutputSchema(ANALYSIS_JSON_SCHEMA);

function analysisJob(input: { context: string; instruction: string; model: string; effort: Effort; files?: readonly EngineFile[] }): ClaudeJob {
  return {
    prompt: `${input.instruction}\n\n${ANALYSIS_JSON_SHAPE}`,
    system: ASSISTANT_SYSTEM,
    ...cliFiles(input.files, input.context, input.model),
    format: 'json',
    persist: false,
    model: input.model,
    effort: effortFor(input.model, input.effort) ?? undefined,
    schema: ANALYSIS_CLI_SCHEMA,
  };
}

export async function* cliChat(input: { question: string; context: string; resumeId: string | null; model: string; effort: Effort; system?: string; files?: readonly EngineFile[]; signal?: AbortSignal }): AsyncGenerator<ChatChunk> {
  const status = await claudeCodeStatus();
  if (!status.available) {
    yield { kind: 'error', message: `Claude Code is not available on the wizmoni server: ${status.error ?? 'unknown'}` };
    return;
  }
  let job: ClaudeJob;
  try {
    job = chatJob(input);
  } catch (error) {
    yield failedChunk(describeError(error), error);
    return;
  }
  const cwd = await assistantDir();
  const source = stream('claude', claudeArgs(job, status.flags), { cwd, input: claudeStdin(job), timeoutMs: CLI_TIMEOUT_MS, signal: input.signal });
  yield* chatFromCli(source, { engine: 'claude-code', model: input.model }, input.signal);
}

export async function cliAnalysis(input: { context: string; instruction: string; model: string; effort: Effort; files?: readonly EngineFile[] }): Promise<AnalysisOutcome> {
  const status = await claudeCodeStatus();
  if (!status.available) throw new Error(`Claude Code is not available on the wizmoni server: ${status.error ?? 'unknown'}`);
  const job = analysisJob(input);
  const result = await runJob(job, status.flags);
  if (result.code !== 0) throw new Error(result.stderr.trim().slice(-400) || result.stdout.trim().slice(-400) || `claude exited with ${result.code}`);
  const outcome = analysisFromEnvelope(result.stdout);
  return { ...outcome, model: outcome.model ?? input.model };
}

function agentRefusal(error: string): string {
  if (error === 'binary-missing') return 'Claude Code was not found on your machine. `node ~/.wizmoni-agent/wizmoni-agent.mjs status` shows which program it tried; `use claude <path>` pins the right one.';
  if (error === 'dry run') return 'Your agent runs with --dry-run, so it refuses every request.';
  if (error === 'signed-out') return 'Claude Code on your machine is signed out. Run `claude auth login` there, then ask again.';
  return `Your machine refused the request: ${error}`;
}

async function* linesFromJob(jobId: string, timeoutMs: number, signal?: AbortSignal): AsyncGenerator<CliLine> {
  for await (const item of followJob(jobId, timeoutMs, signal)) {
    if ('chunk' in item) {
      for (const line of item.chunk.line.split('\n')) yield { stream: item.chunk.stream, line };
    } else {
      yield { exit: item.result.code, error: item.result.error ? agentRefusal(item.result.error) : undefined };
    }
  }
  if (signal?.aborted) {
    await cancelJob(jobId, 'stopped');
    yield { exit: -1 };
  }
}

export async function* agentChat(input: {
  agentId: string;
  machine: string;
  question: string;
  context: string;
  resumeId: string | null;
  model: string;
  effort: Effort;
  system?: string;
  files?: readonly EngineFile[];
  signal?: AbortSignal;
}): AsyncGenerator<ChatChunk> {
  let jobId: string;
  try {
    jobId = await enqueueClaude(input.agentId, chatJob(input), { label: 'chat', timeoutMs: CLI_TIMEOUT_MS });
  } catch (error) {
    yield failedChunk(describeError(error), error);
    return;
  }
  yield { kind: 'status', status: 'agent.queued' };
  try {
    yield* chatFromCli(linesFromJob(jobId, CLI_TIMEOUT_MS, input.signal), { engine: 'agent', machine: input.machine, model: input.model }, input.signal);
  } catch (error) {
    yield { kind: 'error', message: describeError(error) };
  }
}

export async function agentAnalysis(input: { agentId: string; context: string; instruction: string; model: string; effort: Effort; files?: readonly EngineFile[] }): Promise<AnalysisOutcome> {
  const jobId = await enqueueClaude(input.agentId, analysisJob(input), { label: 'analysis', timeoutMs: CLI_TIMEOUT_MS });
  const result = await waitForJob(jobId, CLI_TIMEOUT_MS);
  if (result.error) throw new Error(agentRefusal(result.error));
  if (result.code !== 0) throw new Error(result.stderr.trim().slice(-400) || result.stdout.trim().slice(-400) || `claude exited with ${result.code}`);
  const outcome = analysisFromEnvelope(result.stdout);
  return { ...outcome, model: outcome.model ?? input.model };
}

export interface StructuredOutcome<T> {
  result: T | null;
  text: string;
  model?: string;
}

export type StructuredTarget = { engine: 'api'; apiKey: string; fallbacks: boolean } | { engine: 'claude-code' } | { engine: 'agent'; agentId: string; machine: string };

export interface StructuredRequest<S extends z.ZodType> {
  target: StructuredTarget;
  schema: S;
  jsonSchema: string;
  jsonShape: string;
  context: string;
  instruction: string;
  model: string;
  effort: Effort;
  files?: readonly EngineFile[];
}

export function structuredFromEnvelope<S extends z.ZodType>(stdout: string, schema: S): StructuredOutcome<z.infer<S>> {
  let text = stdout;
  let model: string | undefined;
  try {
    const envelope = JSON.parse(stdout) as { result?: unknown; is_error?: boolean; subtype?: string; structured_output?: unknown; modelUsage?: Record<string, unknown> };
    if (envelope.is_error) throw new Error(typeof envelope.result === 'string' && envelope.result ? envelope.result : `Claude Code reported an error${envelope.subtype ? ` (${envelope.subtype})` : ''}.`);
    if (envelope.subtype && envelope.subtype !== 'success' && envelope.structured_output === undefined && !envelope.result) throw new StructuredFailure(`Claude Code stopped without an answer (${envelope.subtype}).`, envelope.subtype === 'error_max_turns' ? 'budget' : 'shape');
    if (typeof envelope.result === 'string') text = envelope.result;
    model = envelope.modelUsage ? Object.keys(envelope.modelUsage)[0] : undefined;
    const structured = schema.safeParse(envelope.structured_output);
    if (structured.success) return { result: structured.data, text, model };
  } catch (error) {
    if (error instanceof SyntaxError) return { result: null, text, model };
    throw error;
  }
  const parsed = schema.safeParse(extractJsonObject(text));
  return { result: parsed.success ? parsed.data : null, text, model };
}

function structuredJob<S extends z.ZodType>(input: StructuredRequest<S>): ClaudeJob {
  return {
    prompt: `${input.instruction}\n\n${input.jsonShape}`,
    system: ASSISTANT_SYSTEM,
    ...cliFiles(input.files, input.context, input.model),
    format: 'json',
    persist: false,
    model: input.model,
    effort: effortFor(input.model, input.effort) ?? undefined,
    schema: cliOutputSchema(input.jsonSchema),
  };
}

export async function structuredCall<S extends z.ZodType>(input: StructuredRequest<S>): Promise<StructuredOutcome<z.infer<S>>> {
  const target = input.target;
  if (target.engine === 'api') return structuredApi({ apiKey: target.apiKey, model: input.model, effort: input.effort, fallbacks: target.fallbacks, context: input.context, instruction: input.instruction, schema: input.schema, jsonShape: input.jsonShape, files: input.files });
  const job = structuredJob(input);
  if (target.engine === 'claude-code') {
    const status = await claudeCodeStatus();
    if (!status.available) throw new Error(`Claude Code is not available on the wizmoni server: ${status.error ?? 'unknown'}`);
    const result = await runJob(job, status.flags);
    if (result.code !== 0) throw cliFailure(result);
    const outcome = structuredFromEnvelope(result.stdout, input.schema);
    return { ...outcome, model: outcome.model ?? input.model };
  }
  const jobId = await enqueueClaude(target.agentId, job, { label: 'analysis', timeoutMs: CLI_TIMEOUT_MS });
  const result = await waitForJob(jobId, CLI_TIMEOUT_MS);
  if (result.error) throw new Error(agentRefusal(result.error));
  if (result.code !== 0) throw cliFailure(result);
  const outcome = structuredFromEnvelope(result.stdout, input.schema);
  return { ...outcome, model: `${outcome.model ?? input.model} · ${target.machine}` };
}

/** Whether the key answers and knows the model. Reads model metadata only, so no tokens are spent. */
export async function checkApiModel(apiKey: string, model: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    const client = new Anthropic({ apiKey });
    const info = await client.models.retrieve(model);
    return { ok: true, name: info.display_name };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}
