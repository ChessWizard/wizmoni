import type { Effort } from '@/core/claude/prompts';
import { EFFORTS } from '@/core/claude/prompts';
import { MODEL_PATTERN } from '@/core/claude/models';
import type { AgentSandboxReport } from './sandbox';

/**
 * How wizmoni gets Claude Code to answer on a person's own machine. The machine runs a
 * small agent that dials out to wizmoni, long-polls for work and runs one program only,
 * `claude`, with arguments it builds itself from a structured request. wizmoni never sends
 * a command line, so a tampered panel cannot make the machine run anything else, and
 * Claude Code is started with no tools, no MCP servers and no customisations wherever the
 * installed version knows those switches. The question and the context are data.
 *
 * This module is pure. The panel's half is in `services/agent`, the machine's half in
 * `public/wizmoni-agent.mjs`, which carries its own copy of `claudeArgs` and
 * `refuseClaudeJob`; `tests/agent-protocol.test.ts` fails if the two drift.
 */
export const AGENT_PROTOCOL_VERSION = 1;

/** The agent `public/wizmoni-agent.mjs` is now; a machine reporting another version is told how to update. */
export const CURRENT_AGENT_VERSION = '1.4.0';

export const AGENT_FILES_VERSION = '1.3.0';
export const AGENT_LONG_VERSION = '1.4.0';

function atLeast(version: string | null | undefined, least: string): boolean {
  const wanted = least.split('.').map(Number);
  const held = (version ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < wanted.length; index += 1) if ((held[index] ?? 0) !== wanted[index]) return (held[index] ?? 0) > wanted[index];
  return true;
}

export function agentTakesFiles(version: string | null | undefined): boolean {
  return atLeast(version, AGENT_FILES_VERSION);
}

export function agentTakesLong(version: string | null | undefined): boolean {
  return atLeast(version, AGENT_LONG_VERSION);
}

export const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_LENGTH = 8;
export const PAIRING_TTL_MS = 10 * 60_000;
export const AGENT_ONLINE_MS = 90_000;
export const AGENT_POLL_MS = 25_000;

export function formatPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function normalisePairingCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function isPairingCode(input: string): boolean {
  const code = normalisePairingCode(input);
  return code.length === PAIRING_CODE_LENGTH && [...code].every((character) => PAIRING_ALPHABET.includes(character));
}

export function isAgentOnline(lastSeenAt: Date | number | null | undefined, now = Date.now()): boolean {
  if (lastSeenAt === null || lastSeenAt === undefined) return false;
  const seen = typeof lastSeenAt === 'number' ? lastSeenAt : lastSeenAt.getTime();
  return Number.isFinite(seen) && now - seen < AGENT_ONLINE_MS;
}

/** Switches newer Claude Code versions know. The agent and the server read `claude --help` and use the ones present. */
export const CLAUDE_OPTIONAL_FLAGS = [
  '--tools',
  '--strict-mcp-config',
  '--safe-mode',
  '--permission-prompts',
  '--effort',
  '--json-schema',
  '--include-partial-messages',
  '--no-session-persistence',
] as const;

/** Refused one by one on a version that has no `--tools`. */
export const CLAUDE_DENIED_TOOLS = [
  'Bash',
  'BashOutput',
  'KillShell',
  'Edit',
  'MultiEdit',
  'Write',
  'NotebookEdit',
  'Read',
  'Glob',
  'Grep',
  'LS',
  'WebFetch',
  'WebSearch',
  'Task',
  'TodoWrite',
  'SlashCommand',
  'Skill',
];

/**
 * Claude Code configuration a person sets on purpose. Every other `CLAUDE*` variable
 * belongs to the session that started this process, and a child that inherits one acts as
 * part of that session: it can resume it, report to its host or take its effort.
 */
export const CLAUDE_KEPT_VARS = [
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_SKIP_BEDROCK_AUTH',
  'CLAUDE_CODE_SKIP_VERTEX_AUTH',
  'CLAUDE_CODE_SKIP_FOUNDRY_AUTH',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  'CLAUDE_CODE_CLIENT_CERT',
  'CLAUDE_CODE_CLIENT_KEY',
  'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'CLAUDE_CODE_API_KEY_HELPER_TTL_MS',
];

export function isClaudeSessionVar(name: string): boolean {
  return (name === 'CLAUDECODE' || name.startsWith('CLAUDE_')) && !CLAUDE_KEPT_VARS.includes(name);
}

export function claudeFlagsFromHelp(help: string): string[] {
  return CLAUDE_OPTIONAL_FLAGS.filter((flag) => new RegExp(`^\\s+(?:[-\\w]+,\\s+)*${flag}(?=[\\s,<=[]|$)`, 'm').test(help));
}

/** Whether this Claude Code lists an `auth` command; an older one would read `auth status` as a question for the model. */
export function claudeHasAuthCommand(help: string): boolean {
  return /^Commands:[\s\S]*^\s{2}auth\b/m.test(help);
}

/** `claude auth status --json`, read without spending a token. */
export function claudeLoginFrom(output: string): { loggedIn?: boolean; authMethod?: string } {
  try {
    const parsed = JSON.parse(output) as { loggedIn?: unknown; authMethod?: unknown };
    return {
      loggedIn: typeof parsed.loggedIn === 'boolean' ? parsed.loggedIn : undefined,
      authMethod: typeof parsed.authMethod === 'string' ? parsed.authMethod.slice(0, 40) : undefined,
    };
  } catch {
    return {};
  }
}

export const CLAUDE_FILE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];

export interface ClaudeJobFile {
  name: string;
  mediaType: string;
  data: string;
}

export interface ClaudeJob {
  prompt: string;
  system: string;
  input: string;
  format: 'stream' | 'json';
  persist: boolean;
  model?: string;
  effort?: Effort;
  resumeId?: string;
  schema?: string;
  files?: ClaudeJobFile[];
}

export interface AgentJobRequest extends ClaudeJob {
  id: string;
  kind: 'claude';
  timeoutMs: number;
  label: string;
}

export const CLAUDE_JOB_LIMITS = { prompt: 3_000_000, system: 32_000, input: 8_000_000, schema: 32_000, files: 600, stdin: 32_000_000, timeoutMs: 30 * 60_000 };
export const EARLIER_JOB_LIMITS = { prompt: 64_000, files: 10, stdin: 9_500_000 };
export const ARGUMENT_MAX = 8_000;
export const PLAIN_INPUT_MAX = 3_000_000;

export function claudeStreams(job: Pick<ClaudeJob, 'prompt' | 'input' | 'files'>): boolean {
  return Boolean(job.files?.length) || job.prompt.length > ARGUMENT_MAX || job.input.length > PLAIN_INPUT_MAX;
}

const jobSize = (job: Pick<ClaudeJob, 'input' | 'files'>) => (job.files ?? []).reduce((sum, file) => sum + file.data.length, job.input.length);

export function needsLongAgent(job: Pick<ClaudeJob, 'prompt' | 'input' | 'files'>): boolean {
  if (job.prompt.length > EARLIER_JOB_LIMITS.prompt) return true;
  return Boolean(job.files?.length) && (job.files!.length > EARLIER_JOB_LIMITS.files || jobSize(job) > EARLIER_JOB_LIMITS.stdin);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function refuseFiles(files: unknown, input: string): boolean {
  if (!Array.isArray(files) || !files.length || files.length > CLAUDE_JOB_LIMITS.files) return true;
  let size = input.length;
  for (const file of files as Partial<ClaudeJobFile>[]) {
    if (!file || typeof file.name !== 'string' || !file.name || file.name.length > 200) return true;
    if (typeof file.mediaType !== 'string' || !CLAUDE_FILE_TYPES.includes(file.mediaType)) return true;
    if (typeof file.data !== 'string' || !BASE64.test(file.data)) return true;
    size += file.data.length;
  }
  return size > CLAUDE_JOB_LIMITS.stdin;
}

/** Why a job may not run, or null. The panel checks before queueing and the agent again before starting. */
export function refuseClaudeJob(job: Partial<AgentJobRequest>): string | null {
  if (job.kind !== 'claude') return `unknown kind ${String(job.kind)}`;
  if (typeof job.prompt !== 'string' || !job.prompt.trim() || job.prompt.length > CLAUDE_JOB_LIMITS.prompt) return 'prompt';
  if (typeof job.system !== 'string' || job.system.length > CLAUDE_JOB_LIMITS.system) return 'system prompt';
  if (typeof job.input !== 'string' || job.input.length > CLAUDE_JOB_LIMITS.input) return 'input';
  if (job.format !== 'stream' && job.format !== 'json') return 'format';
  if (typeof job.persist !== 'boolean') return 'persist';
  if (job.model !== undefined && (typeof job.model !== 'string' || !MODEL_PATTERN.test(job.model))) return 'model';
  if (job.effort !== undefined && !(EFFORTS as readonly string[]).includes(job.effort)) return 'effort';
  if (job.resumeId !== undefined && (typeof job.resumeId !== 'string' || !UUID.test(job.resumeId))) return 'resume id';
  if (job.schema !== undefined) {
    if (typeof job.schema !== 'string' || job.schema.length > CLAUDE_JOB_LIMITS.schema) return 'schema';
    try {
      JSON.parse(job.schema);
    } catch {
      return 'schema';
    }
  }
  if (job.files !== undefined && refuseFiles(job.files, job.input)) return 'files';
  if (typeof job.timeoutMs !== 'number' || job.timeoutMs < 1_000 || job.timeoutMs > CLAUDE_JOB_LIMITS.timeoutMs) return 'timeout';
  return null;
}

/** The arguments Claude Code starts with, on the server and on a paired machine alike. */
export function claudeArgs(job: ClaudeJob, flags: readonly string[]): string[] {
  const has = (flag: string) => flags.includes(flag);
  const prompt = job.prompt.startsWith('-') ? ` ${job.prompt}` : job.prompt;
  const streams = claudeStreams(job);
  const args = streams ? ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json'] : ['-p', prompt, '--output-format', job.format === 'stream' ? 'stream-json' : 'json'];
  if (streams || job.format === 'stream') args.push('--verbose');
  if (job.format === 'stream' && has('--include-partial-messages')) args.push('--include-partial-messages');
  args.push('--append-system-prompt', job.system, '--permission-mode', 'plan');
  if (has('--tools')) args.push('--tools', '');
  else args.push('--disallowedTools', ...CLAUDE_DENIED_TOOLS);
  if (has('--strict-mcp-config')) args.push('--strict-mcp-config');
  if (has('--safe-mode')) args.push('--safe-mode');
  if (has('--permission-prompts')) args.push('--permission-prompts', 'none');
  if (job.model) args.push('--model', job.model);
  if (job.effort && has('--effort')) args.push('--effort', job.effort);
  if (job.format === 'json' && job.schema && has('--json-schema')) args.push('--json-schema', job.schema);
  if (!job.persist && has('--no-session-persistence')) args.push('--no-session-persistence');
  if (job.resumeId) args.push('--resume', job.resumeId);
  return args;
}

export function claudeStdin(job: ClaudeJob): string {
  if (!claudeStreams(job)) return job.input;
  let images = 0;
  const content: unknown[] = [];
  for (const file of job.files ?? []) {
    const source = { type: 'base64', media_type: file.mediaType, data: file.data };
    if (file.mediaType === 'application/pdf') content.push({ type: 'document', title: file.name, source });
    else content.push({ type: 'text', text: `Image ${(images += 1)}: ${file.name}` }, { type: 'image', source });
  }
  content.push({ type: 'text', text: `${job.input}\n${job.prompt}` });
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null })}\n`;
}

export function claudeResultLine(stdout: string): string {
  const lines = stdout.split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (!line.startsWith('{') || !line.includes('"result"')) continue;
    try {
      if ((JSON.parse(line) as { type?: unknown }).type === 'result') return line;
    } catch {
      continue;
    }
  }
  return stdout;
}

export interface AgentClaudeReport {
  available: boolean;
  version?: string;
  path?: string;
  email?: string;
  name?: string;
  flags?: string[];
  loggedIn?: boolean;
  authMethod?: string;
}

export interface AgentHello {
  protocol: number;
  agentVersion: string;
  hostname: string;
  platform: string;
  claude: AgentClaudeReport;
  sandbox?: AgentSandboxReport;
}

export interface AgentPairRequest {
  code: string;
  hostname: string;
  platform: string;
  agentVersion: string;
  protocol: number;
}

export interface AgentJobResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  error?: string;
}

export interface AgentJobChunk {
  seq: number;
  stream: 'stdout' | 'stderr';
  line: string;
}

/** Whether Claude Code on that machine runs without tools, MCP servers and customisations. */
export function agentHardening(flags: readonly string[] | undefined): { tools: boolean; mcp: boolean; safe: boolean } {
  const list = flags ?? [];
  return { tools: list.includes('--tools'), mcp: list.includes('--strict-mcp-config') || list.includes('--safe-mode'), safe: list.includes('--safe-mode') };
}
