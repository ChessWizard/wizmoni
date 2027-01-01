import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { isClaudeSessionVar } from '@/core/agent/protocol';

/**
 * Every external program wizmoni runs goes through here: never a shell, always an
 * argument list, always a timeout, and only a binary from the allowlist.
 */
export const ALLOWED_BINARIES = ['claude', 'nats', 'docker', 'sftp', 'ssh-keyscan', 'pg_dump', 'pg_dumpall'] as const;
export type Binary = (typeof ALLOWED_BINARIES)[number];

export class BinaryMissing extends Error {
  constructor(readonly binary: Binary) {
    super(`${binary} is not on PATH for the wizmoni server. Install it or set ${binary.toUpperCase().replace(/-/g, '_')}_BIN.`);
    this.name = 'BinaryMissing';
  }
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  command: string;
  timedOut: boolean;
}

const cache = new Map<Binary, string | null>();

export async function which(binary: Binary): Promise<string | null> {
  if (cache.has(binary)) return cache.get(binary) ?? null;
  const pinned = process.env[`${binary.toUpperCase().replace(/-/g, '_')}_BIN`]?.trim();
  const candidates = pinned ? [pinned] : (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, binary));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      cache.set(binary, candidate);
      return candidate;
    } catch {
    }
  }
  cache.set(binary, null);
  return null;
}

/** The environment a child starts with; Claude Code started from inside a Claude Code session would think it belongs to that session. */
function childEnv(binary: Binary, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  if (binary === 'claude') for (const name of Object.keys(env)) if (isClaudeSessionVar(name)) delete env[name];
  return env;
}

/** The command as a person would type it, with secrets replaced. */
export function displayCommand(binary: Binary, args: string[], secrets: string[] = []): string {
  const shown = args.map((arg) => {
    let value = arg;
    for (const secret of secrets) if (secret) value = value.split(secret).join('••••');
    return /[\s"'$`\\]/.test(value) ? `'${value.replace(/'/g, `'\\''`)}'` : value;
  });
  return [binary, ...shown].join(' ');
}

export async function run(
  binary: Binary,
  args: string[],
  options: { cwd?: string; timeoutMs?: number; input?: string; env?: Record<string, string>; secrets?: string[] } = {},
): Promise<ExecResult> {
  const path = await which(binary);
  if (!path) throw new BinaryMissing(binary);
  const command = displayCommand(binary, args, options.secrets);

  return new Promise((resolve) => {
    const child = spawn(/*turbopackIgnore: true*/ path, args, {
      cwd: options.cwd,
      env: childEnv(binary, options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, options.timeoutMs ?? 120_000);

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr || error.message, command, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, command, timedOut });
    });
    child.stdin.on('error', () => undefined);
    if (options.input !== undefined) child.stdin.write(options.input);
    child.stdin.end();
  });
}

export type StreamChunk = { stream: 'stdout' | 'stderr'; line: string } | { exit: number };

/** Run a program and yield its output line by line as it is written. */
export async function* stream(
  binary: Binary,
  args: string[],
  options: { cwd?: string; timeoutMs?: number; input?: string; env?: Record<string, string>; signal?: AbortSignal } = {},
): AsyncGenerator<StreamChunk> {
  const path = await which(binary);
  if (!path) throw new BinaryMissing(binary);
  const child = spawn(/*turbopackIgnore: true*/ path, args, {
    cwd: options.cwd,
    env: childEnv(binary, options.env),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const queue: StreamChunk[] = [];
  let wake: (() => void) | null = null;
  let done = false;
  const push = (chunk: StreamChunk) => {
    queue.push(chunk);
    wake?.();
  };
  const timer = setTimeout(() => child.kill('SIGTERM'), options.timeoutMs ?? 600_000);
  options.signal?.addEventListener('abort', () => child.kill('SIGTERM'));

  const tails: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  const lines = (name: 'stdout' | 'stderr') => (data: string) => {
    tails[name] += data;
    let index = tails[name].indexOf('\n');
    while (index !== -1) {
      push({ stream: name, line: tails[name].slice(0, index) });
      tails[name] = tails[name].slice(index + 1);
      index = tails[name].indexOf('\n');
    }
  };
  child.stdout.setEncoding('utf8').on('data', lines('stdout'));
  child.stderr.setEncoding('utf8').on('data', lines('stderr'));
  child.on('error', (error) => {
    push({ stream: 'stderr', line: error.message });
  });
  child.on('close', (code) => {
    clearTimeout(timer);
    for (const [name, rest] of Object.entries(tails)) if (rest) push({ stream: name as 'stdout' | 'stderr', line: rest });
    push({ exit: code ?? -1 });
    done = true;
  });
  child.stdin.on('error', () => undefined);
  if (options.input !== undefined) child.stdin.write(options.input);
  child.stdin.end();

  while (true) {
    if (queue.length) {
      const chunk = queue.shift() as StreamChunk;
      yield chunk;
      if ('exit' in chunk) return;
      continue;
    }
    if (done) return;
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
    wake = null;
  }
}
