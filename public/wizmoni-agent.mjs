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
import { homedir, hostname, platform } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const AGENT_VERSION = '1.1.0';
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
export const CLAUDE_JOB_LIMITS = { prompt: 64_000, system: 32_000, input: 8_000_000, schema: 32_000, timeoutMs: 30 * 60_000 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CONFIG_DIR = join(homedir(), '.wizmoni-agent');
const CONFIG_PATH = join(CONFIG_DIR, 'agent.json');
const INSTALL_PATH = join(CONFIG_DIR, 'wizmoni-agent.mjs');
const LOCK_PATH = join(CONFIG_DIR, 'agent.pid');
const WORK_DIR = join(CONFIG_DIR, 'work');

const HELLO_EVERY_MS = 30_000;
const POLL_WAIT_MS = 25_000;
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
  if (typeof job.timeoutMs !== 'number' || job.timeoutMs < 1_000 || job.timeoutMs > CLAUDE_JOB_LIMITS.timeoutMs) return 'timeout';
  return null;
}

/** The only command line this agent ever starts, built here from the request. */
export function claudeArgs(job, flags) {
  const has = (flag) => flags.includes(flag);
  const prompt = job.prompt.startsWith('-') ? ` ${job.prompt}` : job.prompt;
  const args = ['-p', prompt, '--output-format', job.format === 'stream' ? 'stream-json' : 'json'];
  if (job.format === 'stream') {
    args.push('--verbose');
    if (has('--include-partial-messages')) args.push('--include-partial-messages');
  }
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
  };
}

class Panel {
  constructor(base, token) {
    this.base = base.replace(/\/+$/, '');
    this.token = token;
  }

  async call(path, { method = 'GET', body, timeoutMs = 35_000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.base}${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': `wizmoni-agent/${AGENT_VERSION}`, ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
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
    const reader = (stream) => (chunk) => {
      const text = chunk.toString('utf8');
      if (stream === 'stdout' && !onLine) stdout += text;
      if (stream === 'stderr') stderr += text;
      if (!onLine) return;
      buffers[stream] += text;
      const lines = buffers[stream].split('\n');
      buffers[stream] = lines.pop() ?? '';
      for (const line of lines) onLine(stream, line);
    };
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
    child.stdin.end(job.input);
    runClaude.current = child;
  });
}

function describeJob(job) {
  const size = job.input.length >= 1024 ? `${Math.round(job.input.length / 1024)} kB` : `${job.input.length} B`;
  return `claude ${job.label} · ${job.model ?? 'default model'}${job.effort ? ` · ${job.effort}` : ''} · ${size} context${job.resumeId ? ' · resumed' : ''}`;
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
    await report({ result: { code: result.code, stdout: result.stdout, stderr: result.stderr, timedOut: result.timedOut } });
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
  ${self} run [--once] [--dry-run]
  ${self} status
  ${self} use claude <path|auto>
  ${self} update
  ${self} service

Get the agent from the wizmoni it pairs with:
  curl -fsSL <wizmoni>/wizmoni-agent.mjs -o wizmoni-agent.mjs

The pairing code comes from wizmoni: Settings -> My machines -> Pair a machine.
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
  const quit = () => {
    stop = true;
    runClaude.current?.kill('SIGTERM');
    void dropLock().finally(() => process.exit(0));
  };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);

  const api = new Panel(config.panel, config.token);
  const status = await claudeStatus(config);
  log(`${bold(config.agentName ?? hostname())} → ${config.panel}`);
  if (status.available) log(dim(`claude ${status.version} at ${status.path}`));
  else fail(`claude is not usable here: ${status.error}. Requests will be refused until it is (see: status, use claude <path>).`);
  if (dryRun) log(red('dry run: every request is refused, nothing is started'));
  log('waiting for requests. ctrl-c to stop.');

  let lastHello = 0;
  let backoff = RETRY_MIN_MS;
  let quiet = false;
  while (!stop) {
    try {
      if (Date.now() - lastHello > HELLO_EVERY_MS) {
        const live = await readConfig();
        const hello = await api.call('/api/agent/hello', { method: 'POST', body: await helloBody({ ...config, claudeBin: live.claudeBin }) });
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
      if (job) {
        const live = await readConfig();
        await handle(api, job, { ...config, claudeBin: live.claudeBin }, dryRun);
      }
      if (once && job) break;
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
