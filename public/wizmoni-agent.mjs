#!/usr/bin/env node
/**
 * wizmoni agent: lets wizmoni ask Claude Code on your own machine, with your own Claude
 * account, without wizmoni ever holding that account.
 *
 * The agent dials out to wizmoni and long-polls for work, so nothing listens here and no
 * port is opened; it works behind NAT, a VPN or a corporate firewall. It runs one program,
 * `claude`, and builds every argument itself from a structured request: wizmoni sends a
 * question, the context and a model name, never a command line. Claude Code is started
 * read-only, with no tools, no MCP servers and none of your customisations wherever the
 * installed version knows those switches, inside ~/.wizmoni-agent/work. Every request is
 * printed before it runs.
 *
 * Node 18 or newer, no dependencies.
 *
 *   node wizmoni-agent.mjs pair ABCD-2345 --panel https://wizmoni.example.com
 *   node ~/.wizmoni-agent/wizmoni-agent.mjs run
 *
 * The protocol is src/core/agent/protocol.ts in wizmoni; `claudeArgs` and
 * `refuseClaudeJob` below are held to it by tests/agent-protocol.test.ts.
 */

import { spawn } from 'node:child_process';
import { constants, realpathSync } from 'node:fs';
import { access, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { connect as netConnect } from 'node:net';
import { homedir, hostname, platform } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const AGENT_VERSION = '1.4.0';
export const PROTOCOL = 1;

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@[\]-]{0,99}$/;
export const CLAUDE_OPTIONAL_FLAGS = [
  '--tools',
  '--strict-mcp-config',
  '--safe-mode',
  '--permission-prompts',
  '--effort',
  '--json-schema',
  '--include-partial-messages',
  '--no-session-persistence',
];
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
export const CLAUDE_JOB_LIMITS = { prompt: 3_000_000, system: 32_000, input: 8_000_000, schema: 32_000, files: 600, stdin: 32_000_000, timeoutMs: 30 * 60_000 };
export const ARGUMENT_MAX = 8_000;
export const PLAIN_INPUT_MAX = 3_000_000;
const CLAUDE_FILE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CONFIG_DIR = join(homedir(), '.wizmoni-agent');
const CONFIG_PATH = join(CONFIG_DIR, 'agent.json');
const INSTALL_PATH = join(CONFIG_DIR, 'wizmoni-agent.mjs');
const LOCK_PATH = join(CONFIG_DIR, 'agent.pid');
const WORK_DIR = join(CONFIG_DIR, 'work');

const HELLO_EVERY_MS = 30_000;
const POLL_WAIT_MS = 25_000;
const BODY_IDLE_MS = 60_000;
const STREAM_FLUSH_MS = 120;
const MAX_LINE = 1_000_000;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

const COLOUR = process.stdout.isTTY && !process.env.NO_COLOR;
const dim = (text) => (COLOUR ? `\u001b[2m${text}\u001b[0m` : text);
const bold = (text) => (COLOUR ? `\u001b[1m${text}\u001b[0m` : text);
const red = (text) => (COLOUR ? `\u001b[31m${text}\u001b[0m` : text);
const green = (text) => (COLOUR ? `\u001b[32m${text}\u001b[0m` : text);
const stamp = () => dim(new Date().toTimeString().slice(0, 8));
const log = (...parts) => console.log(stamp(), ...parts);
const fail = (...parts) => console.error(stamp(), red('error'), ...parts);

/** Which of the optional switches this Claude Code knows, read from its `--help`. */
export function claudeFlagsFromHelp(help) {
  return CLAUDE_OPTIONAL_FLAGS.filter((flag) => new RegExp(`^\\s+(?:[-\\w]+,\\s+)*${flag}(?=[\\s,<=[]|$)`, 'm').test(help));
}

/** Whether this Claude Code lists an `auth` command; an older one would read `auth status` as a question for the model. */
export function claudeHasAuthCommand(help) {
  return /^Commands:[\s\S]*^\s{2}auth\b/m.test(help);
}

/** `claude auth status --json`, read without spending a token. */
export function claudeLoginFrom(output) {
  try {
    const parsed = JSON.parse(output);
    return {
      loggedIn: typeof parsed.loggedIn === 'boolean' ? parsed.loggedIn : undefined,
      authMethod: typeof parsed.authMethod === 'string' ? parsed.authMethod.slice(0, 40) : undefined,
    };
  } catch {
    return {};
  }
}

/** Why a request may not run, or null. The same rules wizmoni applies before sending it. */
export function refuseClaudeJob(job) {
  if (!job || job.kind !== 'claude') return `unknown kind ${String(job?.kind)}`;
  if (typeof job.prompt !== 'string' || !job.prompt.trim() || job.prompt.length > CLAUDE_JOB_LIMITS.prompt) return 'prompt';
  if (typeof job.system !== 'string' || job.system.length > CLAUDE_JOB_LIMITS.system) return 'system prompt';
  if (typeof job.input !== 'string' || job.input.length > CLAUDE_JOB_LIMITS.input) return 'input';
  if (job.format !== 'stream' && job.format !== 'json') return 'format';
  if (typeof job.persist !== 'boolean') return 'persist';
  if (job.model !== undefined && (typeof job.model !== 'string' || !MODEL_PATTERN.test(job.model))) return 'model';
  if (job.effort !== undefined && !EFFORTS.includes(job.effort)) return 'effort';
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

function refuseFiles(files, input) {
  if (!Array.isArray(files) || !files.length || files.length > CLAUDE_JOB_LIMITS.files) return true;
  let size = input.length;
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !file.name || file.name.length > 200) return true;
    if (typeof file.mediaType !== 'string' || !CLAUDE_FILE_TYPES.includes(file.mediaType)) return true;
    if (typeof file.data !== 'string' || !BASE64.test(file.data)) return true;
    size += file.data.length;
  }
  return size > CLAUDE_JOB_LIMITS.stdin;
}

/** The only command line this agent ever starts, built here from the request. */
export function claudeArgs(job, flags) {
  const has = (flag) => flags.includes(flag);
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

export function claudeStreams(job) {
  return Boolean(job.files?.length) || job.prompt.length > ARGUMENT_MAX || job.input.length > PLAIN_INPUT_MAX;
}

export function claudeStdin(job) {
  if (!claudeStreams(job)) return job.input;
  let images = 0;
  const content = [];
  for (const file of job.files ?? []) {
    const source = { type: 'base64', media_type: file.mediaType, data: file.data };
    if (file.mediaType === 'application/pdf') content.push({ type: 'document', title: file.name, source });
    else content.push({ type: 'text', text: `Image ${(images += 1)}: ${file.name}` }, { type: 'image', source });
  }
  content.push({ type: 'text', text: `${job.input}\n${job.prompt}` });
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null })}\n`;
}

export function claudeResultLine(stdout) {
  const lines = stdout.split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (!line.startsWith('{') || !line.includes('"result"')) continue;
    try {
      if (JSON.parse(line).type === 'result') return line;
    } catch {
      continue;
    }
  }
  return stdout;
}

/** Claude Code settings a person chose stay; every other CLAUDE* variable belongs to whatever session started this agent. */
export function isClaudeSessionVar(name) {
  return (name === 'CLAUDECODE' || name.startsWith('CLAUDE_')) && !CLAUDE_KEPT_VARS.includes(name);
}

function childEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (isClaudeSessionVar(name)) delete env[name];
  return env;
}

async function readConfig() {
  try {
    return JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

async function writeConfig(config) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await chmod(CONFIG_PATH, 0o600);
}

async function executable(path) {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Which `claude` to run. A pin wins and is never second-guessed: a pin that stopped
 * working is reported, not quietly replaced by whatever PATH finds. Without one, PATH and
 * the places installers usually put it.
 */
async function findClaude(config) {
  const pinned = process.env.CLAUDE_BIN?.trim() || config.claudeBin;
  if (pinned) return (await executable(pinned)) ? { path: pinned, pinned: true } : { path: null, pinned: true, error: `pinned ${pinned} is not executable` };
  const extras = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin'), join(homedir(), '.claude/local')];
  for (const directory of [...(process.env.PATH ?? '').split(delimiter), ...extras].filter(Boolean)) {
    const candidate = join(directory, platform() === 'win32' ? 'claude.exe' : 'claude');
    if (await executable(candidate)) return { path: candidate, pinned: false };
  }
  return { path: null, pinned: false, error: 'claude is not on PATH' };
}

function capture(path, args, timeoutMs) {
  return new Promise((done) => {
    const child = spawn(path, args, { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: stderr || error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code: code ?? -1, stdout, stderr });
    });
  });
}

let claudeCache = { at: 0, key: '', value: null };

/** Whether Claude Code answers here, its version and the switches it knows; refreshed every five minutes. */
async function claudeStatus(config) {
  const found = await findClaude(config);
  const key = found.path ?? '';
  if (claudeCache.value && claudeCache.key === key && Date.now() - claudeCache.at < 300_000) return claudeCache.value;
  let value;
  if (!found.path) value = { available: false, error: found.error, flags: [], pinned: found.pinned };
  else {
    const version = await capture(found.path, ['--version'], 20_000);
    if (version.code !== 0) value = { available: false, path: found.path, pinned: found.pinned, error: (version.stderr || version.stdout).trim().split('\n')[0]?.slice(0, 200), flags: [] };
    else {
      const help = await capture(found.path, ['--help'], 20_000);
      const login = claudeHasAuthCommand(help.stdout) ? claudeLoginFrom((await capture(found.path, ['auth', 'status', '--json'], 20_000)).stdout) : {};
      value = { available: true, path: found.path, pinned: found.pinned, version: version.stdout.trim().slice(0, 80), flags: claudeFlagsFromHelp(help.stdout), ...login };
    }
  }
  claudeCache = { at: Date.now(), key, value };
  return value;
}

/** The Claude account this machine is signed in to, read from ~/.claude.json. */
async function claudeAccount() {
  try {
    const raw = JSON.parse(await readFile(join(homedir(), '.claude.json'), 'utf8'));
    const account = raw?.oauthAccount;
    if (!account?.emailAddress) return {};
    return { email: account.emailAddress, name: account.displayName ?? account.fullName ?? account.emailAddress };
  } catch {
    return {};
  }
}

async function helloBody(config) {
  const status = await claudeStatus(config);
  return {
    protocol: PROTOCOL,
    agentVersion: AGENT_VERSION,
    hostname: config.machineName || hostname(),
    platform: `${platform()} ${process.arch}`,
    claude: { available: status.available, version: status.version, path: status.path, flags: status.flags, loggedIn: status.loggedIn, authMethod: status.authMethod, ...(await claudeAccount()) },
    sandbox: await sandboxReport(config.sandboxEnabled === true),
  };
}

class Panel {
  constructor(base, token) {
    this.base = base.replace(/\/+$/, '');
    this.token = token;
  }

  async call(path, { method = 'GET', body, timeoutMs = 35_000 } = {}) {
    const controller = new AbortController();
    let timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.base}${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': `wizmoni-agent/${AGENT_VERSION}`, ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const decoder = new TextDecoder();
      let text = '';
      for await (const chunk of response.body ?? []) {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), BODY_IDLE_MS);
        text += decoder.decode(chunk, { stream: true });
      }
      text += decoder.decode();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { ok: response.ok, status: response.status, body: parsed };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Run one request: stream lines back as they come, or collect the JSON answer. */
function runClaude(path, job, flags, onLine) {
  return new Promise((done) => {
    const child = spawn(path, claudeArgs(job, flags), { cwd: WORK_DIR, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const buffers = { stdout: '', stderr: '' };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, job.timeoutMs);
    const reader = (stream) => (text) => {
      if (stream === 'stdout' && !onLine) stdout += text;
      if (stream === 'stderr') stderr += text;
      if (!onLine) return;
      buffers[stream] += text;
      const lines = buffers[stream].split('\n');
      buffers[stream] = lines.pop() ?? '';
      for (const line of lines) onLine(stream, line);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', reader('stdout'));
    child.stderr.on('data', reader('stderr'));
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: stderr || String(error.message ?? error), timedOut, child });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (onLine) for (const stream of ['stdout', 'stderr']) if (buffers[stream]) onLine(stream, buffers[stream]);
      done({ code: code ?? -1, stdout, stderr: stderr.slice(-20_000), timedOut });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(claudeStdin(job));
    runClaude.current = child;
  });
}

function describeJob(job) {
  const size = job.input.length >= 1024 ? `${Math.round(job.input.length / 1024)} kB` : `${job.input.length} B`;
  return `claude ${job.label} · ${job.model ?? 'default model'}${job.effort ? ` · ${job.effort}` : ''} · ${size} context${job.files?.length ? ` · ${job.files.length} file${job.files.length === 1 ? '' : 's'}` : ''}${job.resumeId ? ' · resumed' : ''}`;
}

async function handle(api, job, config, dryRun) {
  const send = (body) => api.call(`/api/agent/jobs/${job.id}`, { method: 'POST', body }).catch(() => null);
  const report = async (body) => {
    if (!body.result) return send(body);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const answer = await send(body);
      if (answer?.ok) return answer;
      await new Promise((done) => setTimeout(done, 2_000 * (attempt + 1)));
    }
    fail('could not hand the result back to wizmoni');
    return null;
  };
  const refusal = refuseClaudeJob(job) ?? (dryRun ? 'dry run' : null);
  if (refusal) {
    log(red('refused'), job.label ?? job.kind, dim(`— ${refusal}`));
    await report({ result: { code: -1, stdout: '', stderr: '', timedOut: false, error: refusal } });
    return;
  }
  const status = await claudeStatus(config);
  if (!status.available) {
    log(red('cannot run'), describeJob(job), dim(`— ${status.error ?? 'claude is missing'}`));
    await report({ result: { code: 127, stdout: '', stderr: status.error ?? '', timedOut: false, error: 'binary-missing' } });
    return;
  }
  if (status.loggedIn === false) {
    log(red('cannot run'), describeJob(job), dim('— Claude Code is signed out here: run claude auth login'));
    await report({ result: { code: 1, stdout: '', stderr: '', timedOut: false, error: 'signed-out' } });
    return;
  }
  await mkdir(WORK_DIR, { recursive: true, mode: 0o700 });
  log(bold('run'), describeJob(job));
  const started = Date.now();
  if (job.format === 'json') {
    const result = await runClaude(status.path, job, status.flags);
    const stdout = claudeStreams(job) ? claudeResultLine(result.stdout) : result.stdout;
    await report({ result: { code: result.code, stdout, stderr: result.stderr, timedOut: result.timedOut } });
    log(result.code === 0 ? green('done') : red(`exit ${result.code}`), dim(`${Math.round((Date.now() - started) / 1000)}s`));
    return;
  }
  let seq = 0;
  const pending = { stdout: [], stderr: [] };
  let timer = null;
  let inFlight = Promise.resolve();
  let calledOff = false;
  const flush = () => {
    const chunks = [];
    for (const stream of ['stdout', 'stderr']) {
      if (!pending[stream].length) continue;
      chunks.push({ seq: seq++, stream, line: pending[stream].join('\n') });
      pending[stream] = [];
    }
    if (!chunks.length) return inFlight;
    inFlight = inFlight.then(async () => {
      const answer = await report({ chunks });
      if (answer?.body && answer.body.ok === false && !calledOff) {
        calledOff = true;
        log(dim('wizmoni called this request off; stopping it'));
        runClaude.current?.kill('SIGTERM');
      }
    });
    return inFlight;
  };
  const result = await runClaude(status.path, job, status.flags, (stream, line) => {
    pending[stream].push(line.slice(0, MAX_LINE));
    if (pending[stream].length >= 64) {
      if (timer) clearTimeout(timer);
      timer = null;
      void flush();
      return;
    }
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        void flush();
      }, STREAM_FLUSH_MS);
    }
  });
  if (timer) clearTimeout(timer);
  await flush();
  await inFlight;
  await report({ result: { code: result.code, stdout: '', stderr: result.stderr, timedOut: result.timedOut } });
  log(result.code === 0 ? green('done') : red(`exit ${result.code}`), dim(`${Math.round((Date.now() - started) / 1000)}s`));
}

export const SANDBOX_LIMITS = {
  services: 6,
  ports: 8,
  env: 100,
  args: 40,
  steps: 50,
  assertions: 30,
  headers: 30,
  stages: 40,
  memoryMb: { min: 128, max: 16_384 },
  rps: 2_000,
  concurrency: 500,
  durationSec: 3_600,
  timeoutMs: 105 * 60_000,
  valueLength: 4_000,
  bodyLength: 100_000,
};

export const SANDBOX_KINDS = ['api', 'worker', 'endpoint', 'nats', 'redis', 'postgres', 'clickhouse'];
export const SANDBOX_OPS = ['connect', 'ping', 'pubsub', 'query', 'info', 'write'];
export const SANDBOX_EVENTS = ['log', 'service', 'step', 'point', 'done'];
export const SANDBOX_END_REASONS = ['finished', 'stopped', 'error-rate', 'latency', 'failed-step', 'not-ready', 'error'];

export const IMAGE_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/;
export const SERVICE_NAME = /^[a-z][a-z0-9-]{0,30}$/;
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const RUN_ID = /^[a-z0-9]{6,40}$/;

const SANDBOX_ENV_PATH = join(CONFIG_DIR, 'sandbox.env');
const SANDBOX_DIR = join(WORK_DIR, 'sandbox');
const READY_TIMEOUT_MS = 180_000;
const START_TIMEOUT_MS = 15 * 60_000;
const SANDBOX_FLUSH_MS = 400;
const SANDBOX_HEARTBEAT_MS = 20_000;
const BREACH_WINDOW_SEC = 10;
const BREACH_MIN_REQUESTS = 20;

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function specFingerprint(spec) {
  const text = canonical(spec);
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let index = 0; index < text.length; index += 1) {
    low = (low ^ text.charCodeAt(index)) >>> 0;
    const lowProduct = Math.imul(low, 0x1b3) >>> 0;
    const carry = Math.floor((low * 0x1b3) / 0x100000000);
    high = (Math.imul(high, 0x1b3) + Math.imul(low, 0x100) + carry) >>> 0;
    low = lowProduct;
  }
  return `${high.toString(16).padStart(8, '0')}${low.toString(16).padStart(8, '0')}`;
}

function isText(value, max) {
  return typeof value === 'string' && value.length <= max;
}

function isPort(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65_535;
}

export function refuseSandboxSpec(spec) {
  const value = spec;
  if (!value || typeof value !== 'object') return 'spec';
  if (!isText(value.name, 31) || !SERVICE_NAME.test(value.name)) return 'spec name';
  if (!Array.isArray(value.services) || !value.services.length || value.services.length > SANDBOX_LIMITS.services) return 'services';
  const names = new Set();
  let primaries = 0;
  for (const service of value.services) {
    if (!service || typeof service !== 'object') return 'service';
    if (!isText(service.name, 31) || !SERVICE_NAME.test(service.name) || names.has(service.name)) return 'service name';
    names.add(service.name);
    if (service.role !== 'primary' && service.role !== 'dependency') return 'role';
    if (service.role === 'primary') primaries += 1;
    if (!SANDBOX_KINDS.includes(String(service.kind))) return 'kind';
    if (!isText(service.image, 300) || !IMAGE_PATTERN.test(service.image)) return 'image';
    if (!Array.isArray(service.ports) || service.ports.length > SANDBOX_LIMITS.ports || !service.ports.every(isPort)) return 'ports';
    if (!Array.isArray(service.env) || service.env.length > SANDBOX_LIMITS.env) return 'env';
    for (const entry of service.env) {
      if (!entry || !isText(entry.name, 128) || !ENV_NAME.test(entry.name)) return 'env name';
      if (!isText(entry.value, SANDBOX_LIMITS.valueLength) || /[\r\n\0]/.test(entry.value)) return 'env value';
      if (typeof entry.placeholder !== 'boolean') return 'env placeholder';
    }
    if (!Array.isArray(service.args) || service.args.length > SANDBOX_LIMITS.args || !service.args.every((arg) => isText(arg, 500) && !arg.includes('\0'))) return 'args';
    if (typeof service.memoryMb !== 'number' || !Number.isInteger(service.memoryMb) || service.memoryMb < SANDBOX_LIMITS.memoryMb.min || service.memoryMb > SANDBOX_LIMITS.memoryMb.max) return 'memory';
    if (!service.ready || (service.ready.port !== null && (!isPort(service.ready.port) || !service.ports.includes(service.ready.port))) || !isText(service.ready.path, 200) || (service.ready.path && (service.ready.port === null || !service.ready.path.startsWith('/')))) return 'ready';
  }
  if (primaries !== 1) return 'primary';
  return null;
}

function refuseAssertions(assertions) {
  return !Array.isArray(assertions) || assertions.length > SANDBOX_LIMITS.assertions || !assertions.every((item) => item && isText(item.target, 20) && isText(item.path, 300) && isText(item.op, 20) && isText(item.value, 2000));
}

export function refuseSandboxPlan(plan, services) {
  const value = plan;
  if (!value || typeof value !== 'object') return 'plan';
  if (!isText(value.type, 20)) return 'type';
  if (typeof value.timeoutMs !== 'number' || value.timeoutMs < 500 || value.timeoutMs > 60_000) return 'step timeout';
  if (typeof value.stopOnFailure !== 'boolean') return 'stop on failure';
  if (!Array.isArray(value.steps) || !value.steps.length || value.steps.length > SANDBOX_LIMITS.steps) return 'steps';
  for (const step of value.steps) {
    if (!step || !isText(step.name, 80)) return 'step';
    if (step.kind === 'http') {
      if (!isText(step.method, 10) || !/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(step.method)) return 'method';
      if (!isText(step.url, 2000) || !step.url.startsWith('{{base}}')) return 'url';
      if (!Array.isArray(step.headers) || step.headers.length > SANDBOX_LIMITS.headers || !step.headers.every((header) => header && isText(header.name, 200) && isText(header.value, SANDBOX_LIMITS.valueLength))) return 'headers';
      if (!isText(step.body, SANDBOX_LIMITS.bodyLength)) return 'body';
      if (refuseAssertions(step.assertions)) return 'assertions';
      if (!step.observe || !Array.isArray(step.observe.headers) || !Array.isArray(step.observe.values) || step.observe.headers.length > 20 || step.observe.values.length > 30) return 'observe';
    } else if (step.kind === 'protocol') {
      if (!isText(step.service, 31) || !services.includes(step.service)) return 'service';
      if (!SANDBOX_OPS.includes(String(step.op))) return 'op';
      if (!isText(step.subject, 200) || !isText(step.query, 10_000) || !isText(step.key, 200)) return 'protocol fields';
      if (refuseAssertions(step.assertions)) return 'assertions';
    } else return 'step kind';
  }
  if (value.load !== null) {
    const load = value.load;
    if (!load || typeof load !== 'object') return 'load';
    if (typeof load.step !== 'number' || !Number.isInteger(load.step) || load.step < 0 || load.step >= value.steps.length || value.steps[load.step]?.kind !== 'http') return 'load step';
    if (!Array.isArray(load.stages) || !load.stages.length || load.stages.length > SANDBOX_LIMITS.stages) return 'stages';
    for (const stage of load.stages) {
      if (!stage || ![stage.fromSec, stage.toSec, stage.fromRps, stage.toRps].every((part) => typeof part === 'number' && Number.isFinite(part) && part >= 0)) return 'stage';
      if (stage.toSec <= stage.fromSec || stage.toSec > SANDBOX_LIMITS.durationSec || stage.fromRps > SANDBOX_LIMITS.rps || stage.toRps > SANDBOX_LIMITS.rps) return 'stage';
    }
    if (typeof load.concurrency !== 'number' || !Number.isInteger(load.concurrency) || load.concurrency < 1 || load.concurrency > SANDBOX_LIMITS.concurrency) return 'concurrency';
    if (typeof load.abortErrorPct !== 'number' || load.abortErrorPct <= 0 || load.abortErrorPct > 100) return 'abort error rate';
    if (typeof load.abortP95Ms !== 'number' || load.abortP95Ms < 10) return 'abort latency';
  }
  return null;
}

export function refuseSandboxJob(job) {
  if (!job || job.kind !== 'sandbox') return `unknown kind ${String(job?.kind)}`;
  if (typeof job.runId !== 'string' || !RUN_ID.test(job.runId)) return 'run id';
  if (typeof job.timeoutMs !== 'number' || job.timeoutMs < 10_000 || job.timeoutMs > SANDBOX_LIMITS.timeoutMs) return 'timeout';
  const spec = refuseSandboxSpec(job.spec);
  if (spec) return spec;
  const services = job.spec.services.map((service) => service.name);
  const plan = refuseSandboxPlan(job.plan, services);
  if (plan) return plan;
  if (job.fingerprint !== specFingerprint(job.spec)) return 'fingerprint';
  return null;
}

export function sandboxNetwork(runId) {
  return `wizmoni-sbx-${runId.slice(-12)}`;
}

export function sandboxContainer(runId, service) {
  return `wizmoni-sbx-${runId.slice(-12)}-${service}`;
}

export function sandboxNetworkArgs(runId) {
  return ['network', 'create', '--driver', 'bridge', '--label', `wizmoni.sandbox=${runId}`, sandboxNetwork(runId)];
}

export function sandboxRunArgs(runId, service, envFile) {
  const args = [
    'run',
    '--detach',
    '--pull',
    'missing',
    '--name',
    sandboxContainer(runId, service.name),
    '--network',
    sandboxNetwork(runId),
    '--network-alias',
    service.name,
    '--label',
    `wizmoni.sandbox=${runId}`,
    '--label',
    `wizmoni.service=${service.name}`,
    '--memory',
    `${service.memoryMb}m`,
    '--pids-limit',
    '1024',
    '--security-opt',
    'no-new-privileges',
  ];
  for (const published of service.ports) args.push('--publish', `127.0.0.1::${published}`);
  if (envFile) args.push('--env-file', envFile);
  args.push(service.image, ...service.args);
  return args;
}

export function sandboxListArgs(runId) {
  return ['ps', '--all', '--quiet', '--filter', runId ? `label=wizmoni.sandbox=${runId}` : 'label=wizmoni.sandbox'];
}

export function sandboxRemoveArgs(ids) {
  return ['rm', '--force', '--volumes', ...ids];
}

export function sandboxNetworkRemoveArgs(runId) {
  return ['network', 'rm', sandboxNetwork(runId)];
}

export function envFileText(env, values) {
  const lines = [];
  const missing = [];
  for (const entry of env) {
    const value = entry.placeholder ? values[entry.name] : entry.value;
    if (value === undefined) {
      missing.push(entry.name);
      continue;
    }
    if (/[\r\n\0]/.test(value)) {
      missing.push(entry.name);
      continue;
    }
    lines.push(`${entry.name}=${value}`);
  }
  return { text: lines.length ? `${lines.join('\n')}\n` : '', missing };
}

export function parseEnvFile(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (!ENV_NAME.test(name)) continue;
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    values[name] = value;
  }
  return values;
}

export function validPattern(pattern) {
  try {
    new RegExp(pattern);
    return pattern.length <= 500;
  } catch {
    return false;
  }
}

export function readPath(value, path) {
  const clean = path.trim().replace(/^\$\.?/, '');
  if (!clean) return { found: value !== undefined, value };
  const parts = clean.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let current = value;
  for (const part of parts) {
    if (current === null || current === undefined) return { found: false, value: undefined };
    if (part.startsWith('[')) {
      const index = Number(part.slice(1, -1));
      if (!Array.isArray(current) || index >= current.length) return { found: false, value: undefined };
      current = current[index];
    } else if (Array.isArray(current) && /^\d+$/.test(part)) {
      current = current[Number(part)];
    } else if (typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, part)) {
      current = current[part];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: current !== undefined, value: current };
}

export function textOf(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function assertionLabel(assertion) {
  const subject = assertion.path ? `${assertion.target} ${assertion.path}` : assertion.target;
  return ['exists', 'notExists'].includes(assertion.op) ? `${subject} ${assertion.op}` : `${subject} ${assertion.op} ${assertion.value}`;
}

export function rangeOf(expected) {
  const span = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(expected);
  if (span) return [Number(span[1]), Number(span[2])];
  const family = /^\s*([1-5])xx\s*$/i.exec(expected);
  return family ? [Number(family[1]) * 100, Number(family[1]) * 100 + 99] : null;
}

function sameValue(text, number, expected) {
  if (text === expected) return true;
  if (!Number.isFinite(number) || text.trim() === '') return false;
  const range = rangeOf(expected);
  if (range) return number >= range[0] && number <= range[1];
  const limit = Number(expected);
  return Number.isFinite(limit) && expected.trim() !== '' && number === limit;
}

export function evaluateAssertion(assertion, found, actual) {
  const text = textOf(actual);
  const expected = assertion.value;
  const number = typeof actual === 'number' ? actual : Number(text);
  const limit = Number(expected);
  let ok;
  switch (assertion.op) {
    case 'exists':
      ok = found;
      break;
    case 'notExists':
      ok = !found;
      break;
    case 'equals':
      ok = found && sameValue(text, number, expected);
      break;
    case 'notEquals':
      ok = !found || !sameValue(text, number, expected);
      break;
    case 'contains':
      ok = found && text.includes(expected);
      break;
    case 'notContains':
      ok = !found || !text.includes(expected);
      break;
    case 'matches':
      ok = found && validPattern(expected) && new RegExp(expected).test(text);
      break;
    case 'below':
      ok = found && Number.isFinite(number) && Number.isFinite(limit) && number < limit;
      break;
    case 'above':
      ok = found && Number.isFinite(number) && Number.isFinite(limit) && number > limit;
      break;
    default:
      ok = false;
  }
  const shown = !found ? '(missing)' : text.length > 200 ? `${text.slice(0, 200)}…` : text;
  return { label: assertionLabel(assertion), ok, actual: shown };
}

export function statusMatches(expected, status) {
  const parts = expected
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return status >= 200 && status < 400;
  return parts.some((part) => {
    const range = /^(\d{3})\s*-\s*(\d{3})$/.exec(part);
    if (range) return status >= Number(range[1]) && status <= Number(range[2]);
    const wildcard = /^([1-5])xx$/i.exec(part);
    if (wildcard) return Math.floor(status / 100) === Number(wildcard[1]);
    return /^\d{3}$/.test(part) && Number(part) === status;
  });
}

export function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: undefined };
  }
}

function unavailable(assertion) {
  return { label: assertionLabel(assertion), ok: false, actual: '(not available)' };
}

export const DEFAULT_STATUS = { target: 'status', path: '', op: 'equals', value: '200-399' };

export function evaluateHttp(assertions, observed) {
  const list = assertions.length ? assertions : [DEFAULT_STATUS];
  let json = null;
  const jsonOf = () => (json ??= parseJson(observed.body));
  return list.map((assertion) => {
    switch (assertion.target) {
      case 'status':
        if ((assertion.op === 'equals' || assertion.op === 'notEquals') && /^\s*\d{3}\s*-\s*\d{3}\s*$|,|^\s*[1-5]xx\s*$/i.test(assertion.value)) {
          const inside = statusMatches(assertion.value, observed.status);
          return { label: assertionLabel(assertion), ok: assertion.op === 'equals' ? inside : !inside, actual: String(observed.status) };
        }
        return evaluateAssertion(assertion, true, observed.status);
      case 'latency':
        return evaluateAssertion(assertion, true, Math.round(observed.ms));
      case 'body':
        return evaluateAssertion(assertion, true, observed.body);
      case 'json': {
        const parsed = jsonOf();
        const read = parsed.ok ? readPath(parsed.value, assertion.path) : { found: false, value: undefined };
        return evaluateAssertion(assertion, read.found, read.value);
      }
      case 'header': {
        const value = observed.headers[assertion.path.trim().toLowerCase()];
        return evaluateAssertion(assertion, value !== undefined, value);
      }
      default:
        return unavailable(assertion);
    }
  });
}

export function evaluateProtocol(assertions, observed) {
  return assertions.map((assertion) => {
    switch (assertion.target) {
      case 'latency':
        return evaluateAssertion(assertion, true, Math.round(observed.ms));
      case 'count':
        return evaluateAssertion(assertion, observed.count !== null, observed.count);
      case 'body':
      case 'answers':
        return evaluateAssertion(assertion, true, observed.value);
      default:
        return unavailable(assertion);
    }
  });
}

export function stepError(outcomes) {
  const failed = outcomes.find((outcome) => !outcome.ok);
  return failed ? `Expected ${failed.label}, got ${failed.actual}` : null;
}

const MAX_SHAPE_DEPTH = 8;
const MAX_SHAPE_KEYS = 200;

function mergeShape(left, right) {
  if (!left) return right;
  if (left.type !== right.type) return { type: 'mixed' };
  if (left.type === 'object') {
    const keys = { ...(left.keys ?? {}) };
    for (const [key, shape] of Object.entries(right.keys ?? {})) keys[key] = keys[key] ? mergeShape(keys[key], shape) : shape;
    return { type: 'object', keys };
  }
  if (left.type === 'array') return { type: 'array', items: left.items && right.items ? mergeShape(left.items, right.items) : (left.items ?? right.items ?? null) };
  return left;
}

export function jsonShape(value, depth = 0) {
  if (value === null || value === undefined) return { type: 'null' };
  if (Array.isArray(value)) {
    if (depth >= MAX_SHAPE_DEPTH) return { type: 'array', items: null };
    let items = null;
    for (const item of value.slice(0, 20)) items = mergeShape(items, jsonShape(item, depth + 1));
    return { type: 'array', items };
  }
  if (typeof value === 'object') {
    if (depth >= MAX_SHAPE_DEPTH) return { type: 'object', keys: {} };
    const keys = {};
    for (const [key, item] of Object.entries(value).slice(0, MAX_SHAPE_KEYS)) keys[key] = jsonShape(item, depth + 1);
    return { type: 'object', keys };
  }
  if (typeof value === 'number') return { type: 'number' };
  if (typeof value === 'boolean') return { type: 'boolean' };
  return { type: 'string' };
}

export function observe(observed, settings) {
  const parsed = parseJson(observed.body);
  const headers = {};
  for (const name of settings.headers) {
    const value = observed.headers[name.toLowerCase()];
    if (value !== undefined) headers[name.toLowerCase()] = value.slice(0, 500);
  }
  const values = {};
  if (parsed.ok) {
    for (const path of settings.values) {
      const read = readPath(parsed.value, path);
      if (read.found) values[path] = textOf(read.value).slice(0, 500);
    }
  }
  return { status: observed.status, headers, shape: parsed.ok ? jsonShape(parsed.value) : null, values };
}

export function rateAt(stages, second) {
  for (const stage of stages) {
    if (second < stage.fromSec || second >= stage.toSec) continue;
    const span = stage.toSec - stage.fromSec;
    return span > 0 ? stage.fromRps + ((stage.toRps - stage.fromRps) * (second - stage.fromSec)) / span : stage.toRps;
  }
  return 0;
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

export function pointOf(at, latencies, ok, failed) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const pick = (p) => {
    const value = percentile(sorted, p);
    return value === null ? null : Math.round(value * 10) / 10;
  };
  return { at, sent: ok + failed, ok, failed, p50: pick(50), p95: pick(95), p99: pick(99) };
}

export function breach(points, rails, windowSec = BREACH_WINDOW_SEC, minRequests = BREACH_MIN_REQUESTS) {
  const window = points.slice(-windowSec);
  const sent = window.reduce((total, point) => total + point.sent, 0);
  if (sent < minRequests) return null;
  const failed = window.reduce((total, point) => total + point.failed, 0);
  if ((failed / sent) * 100 > rails.abortErrorPct) return 'error-rate';
  const timed = window.filter((point) => point.p95 !== null && point.sent > 0);
  const weight = timed.reduce((total, point) => total + point.sent, 0);
  if (weight >= minRequests) {
    const p95 = timed.reduce((total, point) => total + (point.p95 ?? 0) * point.sent, 0) / weight;
    if (p95 > rails.abortP95Ms) return 'latency';
  }
  return null;
}

export function fillTemplate(text, values, base, runId) {
  return text.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g, (whole, name) => {
    if (name === 'base') return base;
    if (name === 'run') return runId;
    if (name.startsWith('secret.')) return values[name.slice(7)] ?? '';
    return whole;
  });
}

export function publishedPort(output) {
  for (const line of output.split(/\r?\n/)) {
    const match = /:(\d{1,5})\s*$/.exec(line.trim());
    if (match) return Number(match[1]);
  }
  return null;
}

export function respCommand(words) {
  return `*${words.length}\r\n${words.map((word) => `$${Buffer.byteLength(word)}\r\n${word}\r\n`).join('')}`;
}

export function parseResp(text, offset = 0) {
  const end = text.indexOf('\r\n', offset);
  if (end === -1) return null;
  const kind = text[offset];
  const line = text.slice(offset + 1, end);
  if (kind === '+' || kind === '-' || kind === ':') return { value: kind === ':' ? Number(line) : kind === '-' ? { error: line } : line, next: end + 2 };
  if (kind === '$') {
    const length = Number(line);
    if (length < 0) return { value: null, next: end + 2 };
    const bytes = Buffer.from(text.slice(end + 2), 'utf8');
    if (bytes.length < length + 2) return null;
    const value = bytes.subarray(0, length).toString('utf8');
    return { value, next: end + 2 + value.length + 2 };
  }
  if (kind === '*') {
    const count = Number(line);
    if (count < 0) return { value: null, next: end + 2 };
    const items = [];
    let next = end + 2;
    for (let index = 0; index < count; index += 1) {
      const item = parseResp(text, next);
      if (!item) return null;
      items.push(item.value);
      next = item.next;
    }
    return { value: items, next };
  }
  return { value: { error: `unexpected reply ${JSON.stringify(text.slice(offset, offset + 20))}` }, next: text.length };
}

export function splitWords(text) {
  const words = [];
  const pattern = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(text))) words.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : (match[2] ?? match[3]));
  return words;
}

function envValue(service, name) {
  const entry = service.env.find((item) => item.name === name && !item.placeholder);
  return entry?.value || null;
}

function elapsedSince(deps, started) {
  return Math.max(0, deps.now() - started);
}

async function protocolObserve(step, service, context) {
  const { deps, runId, timeoutMs } = context;
  const published = context.published[service.name] ?? {};
  const container = sandboxContainer(runId, service.name);
  const started = deps.now();
  const portOf = (inner) => {
    const value = published[inner];
    if (!value) throw new Error(`port ${inner} of ${service.name} is not published`);
    return value;
  };
  const exec = async (args) => {
    const result = await deps.exec(['exec', container, ...args], { timeoutMs });
    if (result.code !== 0) throw new Error((result.stderr || result.stdout || `exit ${result.code}`).trim().split('\n')[0].slice(0, 300));
    return result.stdout;
  };
  if (service.kind === 'nats') {
    const port = portOf(4222);
    const connect = 'CONNECT {"verbose":false,"pedantic":false,"name":"wizmoni-sandbox"}\r\n';
    const subject = step.subject || `_wizmoni.test.${runId}`;
    if (/\s/.test(subject)) throw new Error('a subject has no spaces');
    if (step.op === 'connect' || step.op === 'info') {
      const answer = await deps.tcp(port, { send: null, until: (data) => data.includes('\r\n'), timeoutMs });
      const info = parseJson(answer.data.replace(/^INFO\s+/, '').split('\r\n')[0]);
      const version = info.ok && info.value && typeof info.value.version === 'string' ? info.value.version : '';
      return { ms: answer.ms, value: step.op === 'info' ? version : 'connected', count: null };
    }
    if (step.op === 'ping') {
      const answer = await deps.tcp(port, { send: `${connect}PING\r\n`, until: (data) => data.includes('PONG'), timeoutMs });
      return { ms: answer.ms, value: 'PONG', count: null };
    }
    if (step.op === 'pubsub') {
      const answer = await deps.tcp(port, { send: `${connect}SUB ${subject} 1\r\nPUB ${subject} 7\r\nwizmoni\r\nPING\r\n`, until: (data) => data.includes(`MSG ${subject} 1`), timeoutMs });
      return { ms: answer.ms, value: 'received', count: 1 };
    }
    if (step.op === 'write') {
      const answer = await deps.tcp(port, { send: `${connect}PUB ${subject} 7\r\nwizmoni\r\nPING\r\n`, until: (data) => data.includes('PONG'), timeoutMs });
      return { ms: answer.ms, value: 'published', count: null };
    }
    throw new Error(`${step.op} is not a NATS check`);
  }
  if (service.kind === 'redis') {
    const port = portOf(6379);
    if (step.op === 'connect') {
      const answer = await deps.tcp(port, { send: null, until: null, timeoutMs });
      return { ms: answer.ms, value: 'connected', count: null };
    }
    const words = step.op === 'ping' ? ['PING'] : step.op === 'info' ? ['INFO', 'server'] : step.op === 'write' ? ['SET', step.key || `_wizmoni:test:${runId}`, 'wizmoni', 'EX', '60'] : splitWords(step.query);
    if (!words.length) throw new Error('the command is empty');
    const answer = await deps.tcp(port, { send: respCommand(words), until: (data) => parseResp(data) !== null, timeoutMs });
    const reply = parseResp(answer.data)?.value;
    if (reply && typeof reply === 'object' && !Array.isArray(reply) && 'error' in reply) throw new Error(String(reply.error).slice(0, 300));
    if (step.op === 'info') {
      const version = /redis_version:([^\r\n]+)/.exec(String(reply ?? ''))?.[1] ?? '';
      return { ms: answer.ms, value: version, count: null };
    }
    return { ms: answer.ms, value: textOf(reply).slice(0, 2000), count: Array.isArray(reply) ? reply.length : null };
  }
  if (service.kind === 'postgres') {
    const user = envValue(service, 'POSTGRES_USER') ?? 'postgres';
    const database = envValue(service, 'POSTGRES_DB') ?? user;
    if (step.op === 'connect') {
      const answer = await deps.tcp(portOf(5432), { send: null, until: null, timeoutMs });
      return { ms: answer.ms, value: 'connected', count: null };
    }
    if (step.op === 'ping') {
      await exec(['pg_isready', '-U', user]);
      return { ms: elapsedSince(deps, started), value: 'accepting connections', count: null };
    }
    const query = step.op === 'info' ? 'SHOW server_version' : step.query;
    if (!query.trim()) throw new Error('the query is empty');
    const output = await exec(['psql', '-U', user, '-d', database, '-v', 'ON_ERROR_STOP=1', '-At', '-c', query]);
    const lines = output.split('\n').filter((line) => line.length);
    return { ms: elapsedSince(deps, started), value: output.trim().slice(0, 2000), count: lines.length };
  }
  if (service.kind === 'clickhouse') {
    if (step.op === 'connect' || step.op === 'ping') {
      const answer = await deps.request(`http://127.0.0.1:${portOf(8123)}/ping`, { method: 'GET', headers: {}, body: '', timeoutMs });
      if (answer.status !== 200) throw new Error(`ClickHouse answered ${answer.status}`);
      return { ms: elapsedSince(deps, started), value: answer.body.trim().slice(0, 200), count: null };
    }
    const query = step.op === 'info' ? 'SELECT version()' : step.query;
    if (!query.trim()) throw new Error('the query is empty');
    const output = await exec(['clickhouse-client', '--query', query]);
    const lines = output.split('\n').filter((line) => line.length);
    return { ms: elapsedSince(deps, started), value: output.trim().slice(0, 2000), count: lines.length };
  }
  throw new Error(`${service.kind} takes no protocol checks`);
}

async function httpObserve(step, context) {
  const { deps, values, base, runId, timeoutMs } = context;
  if (!base) throw new Error('the primary service publishes no port to call');
  const url = fillTemplate(step.url, values, base, runId);
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1') throw new Error('only the sandbox can be called');
  const headers = {};
  for (const header of step.headers) headers[header.name.toLowerCase()] = fillTemplate(header.value, values, base, runId);
  const body = step.body ? fillTemplate(step.body, values, base, runId) : '';
  if (body && !headers['content-type']) headers['content-type'] = /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain';
  const started = deps.now();
  const answer = await deps.request(url, { method: step.method, headers, body, timeoutMs, signal: context.signal });
  return { status: answer.status, headers: answer.headers, body: answer.body, ms: elapsedSince(deps, started) };
}

async function waitReady(service, context) {
  const { deps, runId } = context;
  const container = sandboxContainer(runId, service.name);
  const started = deps.now();
  let runningSince = null;
  let last = '';
  while (deps.now() - started < READY_TIMEOUT_MS) {
    if (context.signal.aborted) return { ok: false, detail: 'stopped' };
    const state = await deps.exec(['inspect', '--format', '{{.State.Running}} {{.State.ExitCode}}', container], { timeoutMs: 15_000 });
    const [running, exitCode] = state.stdout.trim().split(/\s+/);
    if (state.code !== 0) return { ok: false, detail: (state.stderr || 'not found').trim().split('\n')[0].slice(0, 300) };
    if (running !== 'true') return { ok: false, detail: `exited with code ${exitCode ?? '?'}` };
    runningSince ??= deps.now();
    try {
      if (service.ready.port === null) {
        if (deps.now() - runningSince >= 3_000) return { ok: true, detail: '' };
      } else {
        const port = context.published[service.name]?.[service.ready.port];
        if (!port) return { ok: false, detail: `port ${service.ready.port} is not published` };
        if (service.ready.path) {
          const answer = await deps.request(`http://127.0.0.1:${port}${service.ready.path}`, { method: 'GET', headers: {}, body: '', timeoutMs: 5_000 });
          if (answer.status >= 200 && answer.status < 400) return { ok: true, detail: '' };
          last = `answered ${answer.status}`;
        } else if (service.kind === 'postgres') {
          const check = await deps.exec(['exec', container, 'pg_isready', '-U', envValue(service, 'POSTGRES_USER') ?? 'postgres'], { timeoutMs: 10_000 });
          if (check.code === 0) return { ok: true, detail: '' };
          last = 'not accepting connections yet';
        } else if (service.kind === 'redis') {
          const answer = await deps.tcp(port, { send: respCommand(['PING']), until: (data) => parseResp(data) !== null, timeoutMs: 3_000 });
          if (answer.data.startsWith('+PONG')) return { ok: true, detail: '' };
          last = answer.data.split('\r\n')[0].slice(0, 200);
        } else if (service.kind === 'nats') {
          const answer = await deps.tcp(port, { send: null, until: (data) => data.includes('\r\n'), timeoutMs: 3_000 });
          if (answer.data.startsWith('INFO')) return { ok: true, detail: '' };
          last = 'no INFO line';
        } else {
          await deps.tcp(port, { send: null, until: null, timeoutMs: 3_000 });
          return { ok: true, detail: '' };
        }
      }
    } catch (error) {
      last = String(error?.message ?? error).slice(0, 300);
    }
    await deps.sleep(1_000);
  }
  return { ok: false, detail: `not ready within ${READY_TIMEOUT_MS / 1000} s${last ? ` (${last})` : ''}` };
}

async function loadPhase(step, load, context) {
  const { deps, emit } = context;
  const stages = load.stages;
  const duration = stages[stages.length - 1].toSec;
  const expected = step.assertions.find((assertion) => assertion.target === 'status' && assertion.op === 'equals')?.value ?? '200-399';
  const started = deps.now();
  const points = [];
  let bucket = { latencies: [], ok: 0, failed: 0 };
  let inFlight = 0;
  let dropped = 0;
  let emitted = 0;
  let second = 0;
  let due = [];
  let carry = 0;
  let reason = null;
  const pending = new Set();
  const schedule = (at) => {
    const rate = rateAt(stages, at) + carry;
    const count = Math.floor(rate);
    carry = rate - count;
    return Array.from({ length: count }, (_, index) => at * 1000 + (index * 1000) / Math.max(1, count));
  };
  const fire = () => {
    if (inFlight >= load.concurrency) {
      dropped += 1;
      return;
    }
    inFlight += 1;
    const task = httpObserve(step, context)
      .then((answer) => {
        bucket.latencies.push(answer.ms);
        if (statusMatches(expected, answer.status)) bucket.ok += 1;
        else bucket.failed += 1;
      })
      .catch(() => {
        bucket.failed += 1;
      })
      .finally(() => {
        inFlight -= 1;
        pending.delete(task);
      });
    pending.add(task);
  };
  const flushPoint = () => {
    const point = pointOf(emitted, bucket.latencies, bucket.ok, bucket.failed);
    bucket = { latencies: [], ok: 0, failed: 0 };
    points.push(point);
    emit({ t: 'point', ...point });
    emitted += 1;
    return breach(points, { abortErrorPct: load.abortErrorPct, abortP95Ms: load.abortP95Ms });
  };
  while (!reason) {
    if (context.signal.aborted) {
      reason = 'stopped';
      break;
    }
    const elapsed = deps.now() - started;
    if (elapsed >= duration * 1000) break;
    while (second <= Math.floor(elapsed / 1000) && second < duration) {
      due = due.concat(schedule(second));
      second += 1;
    }
    while (due.length && due[0] <= elapsed) {
      due.shift();
      fire();
    }
    while (emitted + 1 <= Math.floor(elapsed / 1000) && !reason) reason = flushPoint();
    if (reason) break;
    const nextDue = due.length ? due[0] : second * 1000;
    const nextPoint = (emitted + 1) * 1000;
    await deps.sleep(Math.max(1, Math.min(nextDue, nextPoint, duration * 1000) - (deps.now() - started)));
  }
  await Promise.race([Promise.allSettled([...pending]), deps.sleep(context.timeoutMs)]);
  if ((!reason || reason === 'stopped') && (bucket.ok + bucket.failed > 0 || (!reason && emitted < duration))) flushPoint();
  if (dropped) emit({ t: 'log', level: 'warn', text: `${dropped} requests were not sent because ${load.concurrency} were already waiting for an answer` });
  return reason;
}

export async function runSandboxJob(job, deps) {
  const emit = deps.emit;
  const refusal = refuseSandboxJob(job);
  if (refusal) {
    emit({ t: 'done', reason: 'error', error: `refused: ${refusal}` });
    return { reason: 'error', error: `refused: ${refusal}` };
  }
  const controller = new AbortController();
  const stopOn = () => controller.abort();
  deps.signal?.addEventListener('abort', stopOn, { once: true });
  if (deps.signal?.aborted) controller.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, job.timeoutMs);
  const runId = job.runId;
  const spec = job.spec;
  const plan = job.plan;
  const primary = spec.services.find((service) => service.role === 'primary');
  const context = { deps, emit, runId, values: deps.values ?? {}, published: {}, base: '', timeoutMs: plan.timeoutMs, signal: controller.signal };
  const files = [];
  let reason = 'finished';
  let failure = null;
  try {
    emit({ t: 'log', level: 'info', text: `spec ${job.fingerprint}: ${spec.services.map((service) => `${service.name} ${service.image}`).join(', ')}` });
    const network = await deps.exec(sandboxNetworkArgs(runId), { timeoutMs: 30_000 });
    if (network.code !== 0) throw new Error(`docker network create: ${(network.stderr || network.stdout).trim().split('\n')[0]}`);
    const ordered = [...spec.services.filter((service) => service.role !== 'primary'), primary];
    for (const service of ordered) {
      if (controller.signal.aborted) break;
      const env = envFileText(service.env, context.values);
      if (env.missing.length) emit({ t: 'log', level: 'warn', text: `${service.name}: no value for ${env.missing.join(', ')} in ${deps.envPath ?? 'sandbox.env'}; left unset` });
      const file = env.text ? await deps.writeEnv(runId, service.name, env.text) : null;
      if (file) files.push(file);
      emit({ t: 'service', name: service.name, state: 'starting', port: null, ms: null, detail: service.image });
      const started = deps.now();
      const run = await deps.exec(sandboxRunArgs(runId, service, file), { timeoutMs: START_TIMEOUT_MS });
      if (run.code !== 0) {
        emit({ t: 'service', name: service.name, state: 'failed', port: null, ms: elapsedSince(deps, started), detail: (run.stderr || run.stdout).trim().split('\n').slice(-1)[0]?.slice(0, 500) ?? '' });
        reason = 'not-ready';
        failure = `${service.name} did not start`;
        break;
      }
      context.published[service.name] = {};
      for (const inner of service.ports) {
        const mapped = await deps.exec(['port', sandboxContainer(runId, service.name), `${inner}/tcp`], { timeoutMs: 15_000 });
        const port = mapped.code === 0 ? publishedPort(mapped.stdout) : null;
        if (port) context.published[service.name][inner] = port;
      }
      const ready = await waitReady(service, context);
      const readyPort = service.ready.port !== null ? (context.published[service.name][service.ready.port] ?? null) : null;
      emit({ t: 'service', name: service.name, state: ready.ok ? 'ready' : 'failed', port: readyPort, ms: elapsedSince(deps, started), detail: ready.detail });
      if (!ready.ok) {
        reason = controller.signal.aborted ? 'stopped' : 'not-ready';
        failure = controller.signal.aborted ? null : `${service.name}: ${ready.detail}`;
        break;
      }
    }
    if (reason === 'finished' && !controller.signal.aborted) {
      const basePort = primary.ready.port ?? primary.ports[0];
      const mapped = basePort ? context.published[primary.name]?.[basePort] : null;
      context.base = mapped ? `http://127.0.0.1:${mapped}` : '';
      let failed = false;
      for (const [index, step] of plan.steps.entries()) {
        if (controller.signal.aborted) {
          reason = 'stopped';
          break;
        }
        if (failed && plan.stopOnFailure) {
          emit({ t: 'step', index, state: 'skipped', ms: null, status: null, error: null, assertions: [], observation: null });
          continue;
        }
        emit({ t: 'step', index, state: 'running', ms: null, status: null, error: null, assertions: [], observation: null });
        try {
          if (step.kind === 'http') {
            const answer = await httpObserve(step, context);
            const outcomes = evaluateHttp(step.assertions, answer);
            const error = stepError(outcomes);
            const observation = step.observe.headers.length || step.observe.values.length ? observe(answer, step.observe) : null;
            emit({ t: 'step', index, state: error ? 'failed' : 'passed', ms: Math.round(answer.ms), status: answer.status, error, assertions: outcomes, observation });
            if (error) failed = true;
          } else {
            const service = spec.services.find((item) => item.name === step.service);
            const answer = await protocolObserve(step, service, context);
            const outcomes = evaluateProtocol(step.assertions, answer);
            const error = stepError(outcomes);
            emit({ t: 'step', index, state: error ? 'failed' : 'passed', ms: Math.round(answer.ms), status: null, error, assertions: outcomes, observation: null });
            if (error) failed = true;
          }
        } catch (error) {
          failed = true;
          emit({ t: 'step', index, state: 'failed', ms: null, status: null, error: String(error?.message ?? error).slice(0, 500), assertions: [], observation: null });
        }
      }
      if (reason === 'finished' && failed && plan.stopOnFailure) reason = 'failed-step';
      if (reason === 'finished' && plan.load && !controller.signal.aborted) {
        emit({ t: 'log', level: 'info', text: `load on step ${plan.load.step + 1} for ${plan.load.stages[plan.load.stages.length - 1].toSec} s` });
        const stopped = await loadPhase(plan.steps[plan.load.step], plan.load, context);
        if (stopped) reason = stopped;
      }
      if (controller.signal.aborted && reason === 'finished') reason = 'stopped';
    }
    if (controller.signal.aborted && reason !== 'not-ready') reason = 'stopped';
  } catch (error) {
    reason = controller.signal.aborted ? 'stopped' : 'error';
    failure = controller.signal.aborted ? null : String(error?.message ?? error).slice(0, 500);
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', stopOn);
    await cleanupSandbox(runId, deps).catch((error) => emit({ t: 'log', level: 'warn', text: `cleanup: ${String(error?.message ?? error).slice(0, 300)}` }));
    for (const file of files) await deps.removeFile?.(file);
  }
  if (timedOut) {
    reason = 'error';
    failure = `the run took longer than ${Math.round(job.timeoutMs / 60_000)} minutes`;
  }
  emit({ t: 'done', reason, error: failure });
  return { reason, error: failure };
}

export async function cleanupSandbox(runId, deps) {
  const listed = await deps.exec(sandboxListArgs(runId), { timeoutMs: 30_000 });
  const ids = listed.stdout.split(/\s+/).filter((id) => /^[a-f0-9]{6,64}$/.test(id));
  if (ids.length) await deps.exec(sandboxRemoveArgs(ids), { timeoutMs: 120_000 });
  if (runId) await deps.exec(sandboxNetworkRemoveArgs(runId), { timeoutMs: 30_000 });
  else await deps.exec(['network', 'prune', '--force', '--filter', 'label=wizmoni.sandbox'], { timeoutMs: 30_000 });
  return ids.length;
}

function dockerExec(args, { timeoutMs = 60_000 } = {}) {
  return new Promise((done) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 1_000_000) stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 100_000) stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: stderr || String(error?.message ?? error) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function loopbackRequest(url, { method = 'GET', headers = {}, body = '', timeoutMs = 10_000, signal } = {}) {
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1' || target.protocol !== 'http:') throw new Error('only the sandbox on 127.0.0.1 can be called');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forward = () => controller.abort();
  signal?.addEventListener('abort', forward, { once: true });
  try {
    const response = await fetch(url, { method, headers, body: body && method !== 'GET' && method !== 'HEAD' ? body : undefined, redirect: 'manual', signal: controller.signal });
    const text = (await response.text()).slice(0, 2_000_000);
    const answer = {};
    for (const [name, value] of response.headers) answer[name.toLowerCase()] = value;
    return { status: response.status, headers: answer, body: text };
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error(`no answer within ${timeoutMs} ms`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

function loopbackTcp(port, { send, until, timeoutMs }) {
  return new Promise((done, refuse) => {
    const started = performance.now();
    let data = '';
    let settled = false;
    const socket = netConnect({ host: '127.0.0.1', port });
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) refuse(error);
      else done(value);
    };
    const timer = setTimeout(() => finish(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
    socket.on('connect', () => {
      if (!until) {
        finish(null, { ms: performance.now() - started, data: '' });
        return;
      }
      if (send) socket.write(send);
    });
    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
      if (data.length > 1_000_000 || until(data)) finish(null, { ms: performance.now() - started, data });
    });
    socket.on('error', (error) => finish(error));
    socket.on('close', () => finish(new Error('the connection closed')));
  });
}

let dockerCache = { at: 0, value: null };

async function dockerStatus() {
  if (dockerCache.value && Date.now() - dockerCache.at < 60_000) return dockerCache.value;
  const result = await dockerExec(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 15_000 });
  const value = result.code === 0 && result.stdout.trim() ? { available: true, version: result.stdout.trim().slice(0, 60) } : { available: false, error: (result.stderr || result.stdout || 'docker did not answer').trim().split('\n')[0].slice(0, 200) };
  dockerCache = { at: Date.now(), value };
  return value;
}

async function sandboxReport(enabled) {
  if (!enabled) return { enabled: false, docker: { available: false } };
  return { enabled: true, docker: await dockerStatus() };
}

async function sandboxValues() {
  try {
    return parseEnvFile(await readFile(SANDBOX_ENV_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function describeSpec(job) {
  const lines = [`sandbox ${job.label} · spec ${job.fingerprint}`];
  for (const service of job.spec.services) {
    const env = service.env.map((entry) => (entry.placeholder ? `${entry.name}=<sandbox.env>` : `${entry.name}=${entry.value}`));
    lines.push(`  ${service.role === 'primary' ? '*' : '-'} ${service.name} ${service.image}${service.ports.length ? ` ports ${service.ports.join(',')}` : ''}${service.args.length ? ` args ${service.args.join(' ')}` : ''} ${service.memoryMb} MB`);
    if (env.length) lines.push(dim(`      env ${env.join(' ')}`));
  }
  return lines;
}

async function handleSandbox(api, job, enabled, dryRun) {
  const send = (body) => api.call(`/api/agent/jobs/${job.id}`, { method: 'POST', body }).catch(() => null);
  const controller = new AbortController();
  let seq = 0;
  let pending = [];
  let timer = null;
  let inFlight = Promise.resolve();
  let lastSent = Date.now();
  const flush = () => {
    if (!pending.length) return inFlight;
    const line = pending.join('\n');
    pending = [];
    const chunk = { seq: seq++, stream: 'stdout', line };
    inFlight = inFlight.then(async () => {
      lastSent = Date.now();
      const answer = await send({ chunks: [chunk] });
      if (answer?.body && answer.body.ok === false && !controller.signal.aborted) {
        log(dim('wizmoni called this sandbox run off; stopping it'));
        controller.abort();
      }
    });
    return inFlight;
  };
  const emit = (event) => {
    pending.push(JSON.stringify(event));
    if (event.t === 'log') log(event.level === 'info' ? dim(event.text) : red(event.text));
    if (event.t === 'service') log(`${event.name} ${event.state === 'failed' ? red(event.state) : event.state}${event.detail && event.state !== 'starting' ? dim(` — ${event.detail}`) : ''}`);
    if (event.t === 'done') log(event.reason === 'finished' ? green('done') : red(event.reason), event.error ? dim(event.error) : '');
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        void flush();
      }, SANDBOX_FLUSH_MS);
    }
  };
  const heartbeat = setInterval(() => {
    if (Date.now() - lastSent < SANDBOX_HEARTBEAT_MS) return;
    lastSent = Date.now();
    inFlight = inFlight.then(async () => {
      const answer = await send({ chunks: [] });
      if (answer?.body && answer.body.ok === false && !controller.signal.aborted) controller.abort();
    });
  }, 5_000);
  const refusal = !enabled ? 'sandbox runs are off on this machine' : dryRun ? 'dry run' : null;
  let outcome;
  try {
    if (refusal) {
      log(red('refused'), `sandbox ${job.label ?? ''}`, dim(`— ${refusal}`));
      emit({ t: 'done', reason: 'error', error: refusal });
      outcome = { reason: 'error', error: refusal };
    } else {
      for (const line of describeSpec(job)) log(line);
      await mkdir(SANDBOX_DIR, { recursive: true, mode: 0o700 });
      handleSandbox.abort = () => controller.abort();
      outcome = await runSandboxJob(job, {
        exec: dockerExec,
        request: loopbackRequest,
        tcp: loopbackTcp,
        emit,
        values: await sandboxValues(),
        envPath: SANDBOX_ENV_PATH,
        signal: controller.signal,
        now: () => Date.now(),
        sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
        writeEnv: async (runId, service, text) => {
          const folder = join(SANDBOX_DIR, runId);
          await mkdir(folder, { recursive: true, mode: 0o700 });
          const file = join(folder, `${service}.env`);
          await writeFile(file, text, { mode: 0o600 });
          return file;
        },
        removeFile: async (file) => {
          await rm(file, { force: true });
          await rm(resolve(file, '..'), { recursive: true, force: true });
        },
      });
    }
  } finally {
    clearInterval(heartbeat);
    handleSandbox.abort = null;
    if (timer) clearTimeout(timer);
    timer = null;
  }
  await flush();
  await inFlight;
  const result = { code: outcome.reason === 'finished' ? 0 : 1, stdout: '', stderr: '', timedOut: false, error: outcome.reason === 'error' ? (outcome.error ?? 'error') : undefined };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const answer = await send({ result });
    if (answer?.ok) return;
    await new Promise((done) => setTimeout(done, 2_000 * (attempt + 1)));
  }
  fail('could not hand the sandbox result back to wizmoni');
}

async function cmdSandbox(argv) {
  const [action = 'status'] = argv;
  const config = await readConfig();
  if (action === 'on' || action === 'off') {
    await writeConfig({ ...config, sandbox: action === 'on' });
    log(action === 'on' ? green('sandbox runs are on') : 'sandbox runs are off', dim('— a running agent picks this up within 30 seconds'));
    if (action === 'on') {
      const docker = await dockerStatus();
      log(`docker   ${docker.available ? green(`ready ${docker.version}`) : red(`not usable — ${docker.error}`)}`);
      log(dim(`values for placeholders go in ${SANDBOX_ENV_PATH} as NAME=value lines; they never leave this machine`));
    }
    return;
  }
  if (action === 'clean') {
    const removed = await cleanupSandbox(null, { exec: dockerExec });
    log(green('cleaned'), `${removed} sandbox container${removed === 1 ? '' : 's'}`);
    return;
  }
  if (action !== 'status') {
    fail('use: sandbox on | off | status | clean');
    process.exitCode = 2;
    return;
  }
  const docker = await dockerStatus();
  log(`sandbox  ${config.sandbox === true ? green('on') : dim('off')} — node ${INSTALL_PATH} sandbox ${config.sandbox === true ? 'off' : 'on'}`);
  log(`docker   ${docker.available ? green(`ready ${docker.version}`) : red(`not usable — ${docker.error}`)}`);
  log(`values   ${SANDBOX_ENV_PATH}`);
}

async function runningAgent() {
  try {
    const recorded = Number.parseInt((await readFile(LOCK_PATH, 'utf8')).trim(), 10);
    if (!Number.isInteger(recorded) || recorded <= 0 || recorded === process.pid) return null;
    process.kill(recorded, 0);
    return recorded;
  } catch {
    return null;
  }
}

async function installSelf() {
  const from = fileURLToPath(import.meta.url);
  if (resolve(from) === INSTALL_PATH) return INSTALL_PATH;
  try {
    await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
    await writeFile(INSTALL_PATH, await readFile(from, 'utf8'), 'utf8');
    await chmod(INSTALL_PATH, 0o755);
    return INSTALL_PATH;
  } catch {
    return from;
  }
}

function flag(argv, name) {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? undefined : argv[index + 1];
}

function usage() {
  const self = `node ${INSTALL_PATH}`;
  console.log(`wizmoni agent ${AGENT_VERSION}

  ${self} pair <code> --panel <url> [--name <machine>]
  ${self} run [--once] [--dry-run] [--sandbox]
  ${self} status
  ${self} sandbox on|off|status|clean
  ${self} use claude <path|auto>
  ${self} update
  ${self} service

Get the agent from the wizmoni it pairs with:
  curl -fsSL <wizmoni>/wizmoni-agent.mjs -o wizmoni-agent.mjs

The pairing code comes from wizmoni: Settings -> My machines -> Pair a machine.
Sandbox test runs start Docker containers here only after sandbox on (or run --sandbox);
values for a spec's placeholders are read from ${SANDBOX_ENV_PATH}.
Everything is kept in ${CONFIG_DIR}.`);
}

async function cmdPair(argv) {
  const code = argv[0];
  const panel = flag(argv, 'panel') ?? process.env.WIZMONI_URL;
  if (!code || !panel) {
    fail('a code and --panel <url> are both needed');
    process.exitCode = 2;
    return;
  }
  const api = new Panel(panel, null);
  const name = flag(argv, 'name');
  const response = await api.call('/api/agent/pair', {
    method: 'POST',
    body: { code, hostname: name ?? hostname(), platform: `${platform()} ${process.arch}`, agentVersion: AGENT_VERSION, protocol: PROTOCOL },
  });
  if (!response.ok) {
    if (response.body?.error === 'code') fail('that code is not valid any more; make a new one in wizmoni');
    else if (response.body?.error === 'protocol') fail(`wizmoni speaks protocol ${response.body.expected}; download the agent again from it`);
    else fail(`wizmoni answered ${response.status}`);
    process.exitCode = 1;
    return;
  }
  const config = await readConfig();
  await writeConfig({ ...config, panel: api.base, token: response.body.token, agentId: response.body.agentId, agentName: response.body.agentName, machineName: name ?? config.machineName });
  const self = await installSelf();
  log(green('paired'), `as ${bold(response.body.agentName)} for ${response.body.userName}`);
  log(dim(`wizmoni: ${api.base}`));
  log('next: start the agent and leave it running');
  log(dim(`  node ${self} run`));
}

/** Replace this copy with the one the paired wizmoni serves now; the running agent picks it up when restarted. */
async function cmdUpdate() {
  const config = await readConfig();
  if (!config.panel) {
    fail(`not paired yet — node ${INSTALL_PATH} pair <code> --panel <url>`);
    process.exitCode = 2;
    return;
  }
  const response = await fetch(`${config.panel.replace(/\/+$/, '')}/wizmoni-agent.mjs`, { signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  const version = /export const AGENT_VERSION = '([^']+)'/.exec(text)?.[1];
  if (!response.ok || !text.startsWith('#!/usr/bin/env node') || !version) {
    fail(`wizmoni did not serve an agent (${response.status})`);
    process.exitCode = 1;
    return;
  }
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(INSTALL_PATH, text, 'utf8');
  await chmod(INSTALL_PATH, 0o755);
  log(green('updated'), `${AGENT_VERSION} → ${version}`, dim(INSTALL_PATH));
  if (await runningAgent()) log('restart the running agent to use it');
}

async function cmdUse(argv) {
  const [program, given] = argv;
  if (program !== 'claude') {
    fail('only claude can be pinned: use claude <path|auto>');
    process.exitCode = 2;
    return;
  }
  const config = await readConfig();
  if (!given || given === 'auto') {
    delete config.claudeBin;
    await writeConfig(config);
    const found = await findClaude(config);
    log(green('cleared'), `claude is found on PATH again: ${found.path ?? dim('nowhere')}`);
    return;
  }
  const path = resolve(given.startsWith('~') ? join(homedir(), given.slice(1)) : given);
  if (!(await executable(path))) {
    fail(`not an executable: ${path}`);
    process.exitCode = 1;
    return;
  }
  await writeConfig({ ...config, claudeBin: path });
  log(green('pinned'), `claude → ${path}`);
}

async function cmdStatus() {
  const config = await readConfig();
  const status = await claudeStatus(config);
  const account = await claudeAccount();
  log(`agent    ${AGENT_VERSION} · ${platform()} ${process.arch} · node ${process.versions.node}`);
  if (!config.token) log(`paired   ${dim('no')} — node ${INSTALL_PATH} pair <code> --panel <url>`);
  else {
    const api = new Panel(config.panel, config.token);
    const response = await api.call('/api/agent/hello', { method: 'POST', body: await helloBody(config) }).catch((error) => ({ ok: false, status: String(error?.message ?? error) }));
    log(`wizmoni  ${config.panel} · ${response.ok ? green('reachable') : red(`not reachable (${response.status})`)}`);
    log(`machine  ${config.agentName ?? hostname()}`);
  }
  if (status.available) log(`claude   ${green('ready')} ${status.version} ${dim(status.path)}${status.pinned ? dim(' (pinned)') : ''}`);
  else log(`claude   ${red('not usable')} ${status.path ? dim(status.path) : ''} — ${status.error}`);
  log(`account  ${account.email ?? dim('unknown (no ~/.claude.json account)')}`);
  if (status.loggedIn === false) log(`login    ${red('signed out')} — run: claude auth login`);
  else if (status.loggedIn === true) log(`login    ${green('signed in')}${status.authMethod ? dim(` (${status.authMethod})`) : ''}`);
  const safe = ['--tools', '--strict-mcp-config', '--safe-mode'].map((name) => `${name} ${status.flags.includes(name) ? green('yes') : red('no')}`);
  if (status.available) log(`limits   ${safe.join(' · ')}`);
  if (config.sandbox === true) {
    const docker = await dockerStatus();
    log(`sandbox  ${green('on')} · docker ${docker.available ? green(docker.version) : red(`not usable — ${docker.error}`)}`);
  } else log(`sandbox  ${dim('off')} — node ${INSTALL_PATH} sandbox on`);
}

function cmdService() {
  const node = process.execPath;
  const script = INSTALL_PATH;
  if (platform() === 'darwin') {
    const plist = join(homedir(), 'Library/LaunchAgents/com.wizmoni.agent.plist');
    console.log(`Save this as ${plist}, then load it:

  launchctl bootstrap gui/$(id -u) ${plist}

<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.wizmoni.agent</string>
  <key>ProgramArguments</key>
  <array><string>${node}</string><string>${script}</string><string>run</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${join(CONFIG_DIR, 'agent.log')}</string>
  <key>StandardErrorPath</key><string>${join(CONFIG_DIR, 'agent.log')}</string>
</dict>
</plist>`);
    return;
  }
  const unit = join(homedir(), '.config/systemd/user/wizmoni-agent.service');
  console.log(`Save this as ${unit}, then enable it:

  systemctl --user daemon-reload && systemctl --user enable --now wizmoni-agent
  loginctl enable-linger $USER    # keep it running after you log out

[Unit]
Description=wizmoni agent
After=network-online.target

[Service]
ExecStart=${node} ${script} run
Environment=PATH=${process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target`);
}

async function cmdRun(argv) {
  const once = argv.includes('--once');
  const dryRun = argv.includes('--dry-run');
  const sandboxFlag = argv.includes('--sandbox');
  const config = await readConfig();
  if (!config.token || !config.panel) {
    fail(`not paired yet — node ${INSTALL_PATH} pair <code> --panel <url>`);
    process.exitCode = 2;
    return;
  }
  const holder = await runningAgent();
  if (holder) {
    fail(`another agent is already running here (pid ${holder}); one is all a machine needs`);
    process.exitCode = 1;
    return;
  }
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(LOCK_PATH, String(process.pid), 'utf8').catch(() => {});
  const dropLock = async () => {
    try {
      if ((await readFile(LOCK_PATH, 'utf8')).trim() === String(process.pid)) await rm(LOCK_PATH);
    } catch {
      return;
    }
  };
  process.on('unhandledRejection', (reason) => fail(`unexpected: ${reason?.message ?? reason}`));
  process.on('uncaughtException', (error) => fail(`unexpected: ${error?.message ?? error}`));
  let stop = false;
  let sandboxRunning = null;
  const quit = () => {
    stop = true;
    runClaude.current?.kill('SIGTERM');
    handleSandbox.abort?.();
    const waiting = sandboxRunning ? Promise.race([sandboxRunning, new Promise((done) => setTimeout(done, 30_000))]) : Promise.resolve();
    void waiting.then(dropLock).finally(() => process.exit(0));
  };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);

  const api = new Panel(config.panel, config.token);
  const status = await claudeStatus(config);
  log(`${bold(config.agentName ?? hostname())} → ${config.panel}`);
  if (status.available) log(dim(`claude ${status.version} at ${status.path}`));
  else fail(`claude is not usable here: ${status.error}. Requests will be refused until it is (see: status, use claude <path>).`);
  if (dryRun) log(red('dry run: every request is refused, nothing is started'));
  if (sandboxFlag || config.sandbox === true) {
    const docker = await dockerStatus();
    if (docker.available) {
      log(dim(`sandbox runs are on: docker ${docker.version}`));
      const removed = await cleanupSandbox(null, { exec: dockerExec }).catch(() => 0);
      if (removed) log(dim(`removed ${removed} container${removed === 1 ? '' : 's'} left by an earlier sandbox run`));
    } else fail(`sandbox runs are on but docker is not usable: ${docker.error}`);
  } else log(dim(`sandbox runs are off (node ${INSTALL_PATH} sandbox on to allow them)`));
  log('waiting for requests. ctrl-c to stop.');

  let lastHello = 0;
  let backoff = RETRY_MIN_MS;
  let quiet = false;
  while (!stop) {
    try {
      if (Date.now() - lastHello > HELLO_EVERY_MS) {
        const live = await readConfig();
        const hello = await api.call('/api/agent/hello', { method: 'POST', body: await helloBody({ ...config, claudeBin: live.claudeBin, sandboxEnabled: sandboxFlag || live.sandbox === true }) });
        if (hello.status === 401) {
          fail('this machine is not paired any more; pair it again with a new code');
          process.exitCode = 1;
          break;
        }
        if (hello.status === 409) {
          fail(`wizmoni speaks protocol ${hello.body?.expected}; this agent speaks ${PROTOCOL}. Download it again from wizmoni.`);
          process.exitCode = 1;
          break;
        }
        lastHello = Date.now();
      }
      const next = await api.call(`/api/agent/jobs?wait=${POLL_WAIT_MS}`, { timeoutMs: POLL_WAIT_MS + 10_000 });
      backoff = RETRY_MIN_MS;
      if (next.status === 401) {
        fail('this machine is not paired any more; pair it again with a new code');
        process.exitCode = 1;
        break;
      }
      if (!next.ok) {
        if (!quiet) log(dim(`wizmoni answered ${next.status}; waiting`));
        quiet = true;
        await new Promise((done) => setTimeout(done, RETRY_MIN_MS));
        continue;
      }
      if (quiet) log(green('wizmoni is back'));
      quiet = false;
      const job = next.body?.job;
      if (job?.kind === 'sandbox') {
        const live = await readConfig();
        if (sandboxRunning) await api.call(`/api/agent/jobs/${job.id}`, { method: 'POST', body: { result: { code: 1, stdout: '', stderr: '', timedOut: false, error: 'another sandbox run is in progress on this machine' } } }).catch(() => null);
        else {
          sandboxRunning = handleSandbox(api, job, sandboxFlag || live.sandbox === true, dryRun)
            .catch((error) => fail(`sandbox: ${error?.message ?? error}`))
            .finally(() => {
              sandboxRunning = null;
            });
        }
      } else if (job) {
        const live = await readConfig();
        await handle(api, job, { ...config, claudeBin: live.claudeBin }, dryRun);
      }
      if (once && job) {
        if (sandboxRunning) await sandboxRunning;
        break;
      }
    } catch (error) {
      if (!quiet) fail(`${error?.message ?? error}; retrying`);
      quiet = true;
      await new Promise((done) => setTimeout(done, backoff));
      backoff = Math.min(backoff * 2, RETRY_MAX_MS);
      lastHello = 0;
    }
  }
  await dropLock();
}

async function main() {
  const [command = 'help', ...rest] = process.argv.slice(2);
  if (command === 'pair') await cmdPair(rest);
  else if (command === 'run') await cmdRun(rest);
  else if (command === 'status') await cmdStatus();
  else if (command === 'use') await cmdUse(rest);
  else if (command === 'update') await cmdUpdate();
  else if (command === 'sandbox') await cmdSandbox(rest);
  else if (command === 'service') cmdService();
  else if (command === 'help' || command === '--help' || command === '-h') usage();
  else {
    fail(`unknown command: ${command}`);
    usage();
    process.exitCode = 2;
  }
}

function isEntry() {
  try {
    return Boolean(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isEntry()) await main();
