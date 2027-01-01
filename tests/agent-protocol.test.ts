import { describe, expect, it } from 'vitest';
import type { AgentJobRequest } from '@/core/agent/protocol';
import * as core from '@/core/agent/protocol';
import { EFFORTS } from '@/core/claude/prompts';
import { MODEL_PATTERN } from '@/core/claude/models';
import type { SandboxJobRequest, SandboxService, SandboxSpec } from '@/core/agent/sandbox';
import * as sandbox from '@/core/agent/sandbox';
import { evaluateAssertion } from '@/core/checks/model';
import { statusMatches } from '@/core/endpoints/derive';
import { evaluateHttp, evaluateProtocol } from '@/core/tests/assertions';
import { jsonShape, observe } from '@/core/tests/baseline';
import { breach, percentile, pointOf, rateAt, runLoad } from '@/core/tests/load';
import type { HttpStep, LoadPoint, ProtocolStep, ScenarioType, TestStep } from '@/core/tests/model';
import { LOAD_DEFAULT, settingsSchema } from '@/core/tests/model';
import { sandboxJob } from '@/core/tests/sandbox';
// @ts-expect-error the agent is plain JavaScript served to people's machines
import * as agent from '../public/wizmoni-agent.mjs';

const HELP = `Usage: claude [options] [command] [prompt]

Options:
  --allowedTools, --allowed-tools <tools...>
  --append-system-prompt <prompt>       Add text to the end of the default
  --disallowedTools, --disallowed-tools <tools...>
  --effort <level>                      Effort level for the current session
  --include-partial-messages            Include partial message chunks as they
  --json-schema <schema>                JSON Schema for structured output
  -p, --print                           Print response and exit
  --restricted                          removes the built-in tools unless --tools names
                                        them, add --strict-mcp-config to skip MCP servers
  --safe-mode                           Start with all customizations disabled
  --tools <tools...>                    Built-in tools to make available`;

const OLD_HELP = `Options:
  -p, --print                 Print response and exit
  --allowedTools <tools...>   Tools to allow
  --model <model>             Model for the current session`;

function job(overrides: Partial<AgentJobRequest> = {}): AgentJobRequest {
  return {
    id: 'job1',
    kind: 'claude',
    label: 'chat',
    timeoutMs: 60_000,
    prompt: 'How healthy is the order pipeline?',
    system: 'You are the operations assistant.',
    input: '<context>\n{}\n</context>\n',
    format: 'stream',
    persist: true,
    ...overrides,
  };
}

describe('pairing', () => {
  it('formats, normalises and checks codes', () => {
    expect(core.formatPairingCode('ABCD2345')).toBe('ABCD-2345');
    expect(core.normalisePairingCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(core.isPairingCode('abcd-2345')).toBe(true);
    expect(core.isPairingCode('ABCD-0O12')).toBe(false);
    expect(core.isPairingCode('ABC-234')).toBe(false);
  });

  it('counts a machine online for ninety seconds after it was last seen', () => {
    const now = 1_000_000;
    expect(core.isAgentOnline(now - 89_000, now)).toBe(true);
    expect(core.isAgentOnline(now - 91_000, now)).toBe(false);
    expect(core.isAgentOnline(null, now)).toBe(false);
  });
});

describe('claude switches', () => {
  it('reads the optional switches from --help and ignores mentions in descriptions', () => {
    expect(core.claudeFlagsFromHelp(HELP)).toEqual(['--tools', '--safe-mode', '--effort', '--json-schema', '--include-partial-messages']);
    expect(core.claudeFlagsFromHelp(OLD_HELP)).toEqual([]);
  });

  it('starts a current Claude Code with no tools, no MCP and no customisations', () => {
    const flags = ['--tools', '--strict-mcp-config', '--safe-mode', '--permission-prompts', '--effort', '--include-partial-messages'];
    const args = core.claudeArgs(job({ model: 'claude-opus-5-5', effort: 'high', resumeId: '3f2b9c1e-8d4a-4f6b-9a2e-1c3d5e7f9a0b' }), flags);
    expect(args.slice(0, 4)).toEqual(['-p', 'How healthy is the order pipeline?', '--output-format', 'stream-json']);
    expect(args).toContain('--verbose');
    expect(args).toContain('--include-partial-messages');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--safe-mode');
    expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none');
    expect(args[args.indexOf('--model') + 1]).toBe('claude-opus-5-5');
    expect(args[args.indexOf('--effort') + 1]).toBe('high');
    expect(args.slice(-2)).toEqual(['--resume', '3f2b9c1e-8d4a-4f6b-9a2e-1c3d5e7f9a0b']);
    expect(args).not.toContain('--disallowedTools');
  });

  it('refuses the tools one by one on a version without --tools, and leaves out switches it does not know', () => {
    const args = core.claudeArgs(job({ format: 'json', persist: false, effort: 'max', schema: '{"type":"object"}' }), []);
    expect(args.slice(0, 4)).toEqual(['-p', 'How healthy is the order pipeline?', '--output-format', 'json']);
    expect(args).not.toContain('--verbose');
    expect(args).toContain('--disallowedTools');
    for (const tool of ['Bash', 'Read', 'WebFetch', 'Write']) expect(args).toContain(tool);
    for (const missing of ['--tools', '--effort', '--json-schema', '--no-session-persistence', '--safe-mode']) expect(args).not.toContain(missing);
  });

  it('keeps a question that starts with a dash from being read as a switch', () => {
    expect(core.claudeArgs(job({ prompt: '--help me' }), [])[1]).toBe(' --help me');
  });

  it('passes the schema and skips saving the session for a one-shot analysis', () => {
    const args = core.claudeArgs(job({ format: 'json', persist: false, schema: '{"type":"object"}' }), ['--json-schema', '--no-session-persistence']);
    expect(args[args.indexOf('--json-schema') + 1]).toBe('{"type":"object"}');
    expect(args).toContain('--no-session-persistence');
  });
});

describe('the environment Claude Code starts with', () => {
  it('drops the variables of the session that started the agent and keeps deliberate settings', () => {
    for (const name of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_HOST_SESSION_ID', 'CLAUDE_EFFORT', 'CLAUDE_PID']) {
      expect(core.isClaudeSessionVar(name)).toBe(true);
    }
    for (const name of ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'ANTHROPIC_API_KEY', 'HTTPS_PROXY', 'PATH']) {
      expect(core.isClaudeSessionVar(name)).toBe(false);
    }
    for (const name of ['CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CONFIG_DIR', 'PATH']) expect(agent.isClaudeSessionVar(name)).toBe(core.isClaudeSessionVar(name));
  });
});

describe('the sign-in check', () => {
  it('asks for the login state only where an auth command is listed', () => {
    const current = 'Options:\n  -p, --print  Print\n\nCommands:\n  agents [options]   Manage\n  auth               Manage authentication\n  doctor             Check';
    expect(core.claudeHasAuthCommand(current)).toBe(true);
    expect(core.claudeHasAuthCommand('Options:\n  -p, --print   Print\n  --auth-token  not a command')).toBe(false);
    expect(core.claudeLoginFrom('{"loggedIn":false,"authMethod":"none"}')).toEqual({ loggedIn: false, authMethod: 'none' });
    expect(core.claudeLoginFrom('not json')).toEqual({});
    expect(agent.claudeHasAuthCommand(current)).toBe(true);
    expect(agent.claudeLoginFrom('{"loggedIn":true,"authMethod":"claude.ai"}')).toEqual(core.claudeLoginFrom('{"loggedIn":true,"authMethod":"claude.ai"}'));
  });
});

describe('refusing a request', () => {
  it('accepts a well-formed request', () => {
    expect(core.refuseClaudeJob(job())).toBeNull();
  });

  it.each([
    [{ kind: 'exec' as never }, 'unknown kind exec'],
    [{ prompt: '   ' }, 'prompt'],
    [{ format: 'text' as never }, 'format'],
    [{ model: 'opus; rm -rf /' }, 'model'],
    [{ effort: 'extreme' as never }, 'effort'],
    [{ resumeId: '../../etc/passwd' }, 'resume id'],
    [{ schema: '{not json' }, 'schema'],
    [{ timeoutMs: 999_999_999 }, 'timeout'],
    [{ input: 'x'.repeat(8_000_001) }, 'input'],
  ])('refuses %j', (overrides, reason) => {
    expect(core.refuseClaudeJob(job(overrides))).toBe(reason);
  });
});

describe('the agent script stays in step with wizmoni', () => {
  it('shares the limits and the lists', () => {
    expect(agent.PROTOCOL).toBe(core.AGENT_PROTOCOL_VERSION);
    expect(agent.AGENT_VERSION).toBe(core.CURRENT_AGENT_VERSION);
    expect(agent.CLAUDE_OPTIONAL_FLAGS).toEqual([...core.CLAUDE_OPTIONAL_FLAGS]);
    expect(agent.CLAUDE_DENIED_TOOLS).toEqual(core.CLAUDE_DENIED_TOOLS);
    expect(agent.CLAUDE_KEPT_VARS).toEqual(core.CLAUDE_KEPT_VARS);
    expect(agent.CLAUDE_JOB_LIMITS).toEqual(core.CLAUDE_JOB_LIMITS);
    expect(agent.ARGUMENT_MAX).toBe(core.ARGUMENT_MAX);
    expect(agent.PLAIN_INPUT_MAX).toBe(core.PLAIN_INPUT_MAX);
    expect(agent.EFFORTS).toEqual([...EFFORTS]);
    expect(agent.MODEL_PATTERN.source).toBe(MODEL_PATTERN.source);
  });

  it('builds the same command line and refuses the same requests', () => {
    const cases: [Partial<AgentJobRequest>, string[]][] = [
      [{}, []],
      [{ model: 'sonnet', effort: 'low' }, [...core.CLAUDE_OPTIONAL_FLAGS]],
      [{ format: 'json', persist: false, schema: '{}' }, ['--json-schema', '--no-session-persistence', '--tools']],
      [{ prompt: '-x', resumeId: '3f2b9c1e-8d4a-4f6b-9a2e-1c3d5e7f9a0b' }, ['--safe-mode']],
    ];
    for (const [overrides, flags] of cases) expect(agent.claudeArgs(job(overrides), flags)).toEqual(core.claudeArgs(job(overrides), flags));
    for (const overrides of [{}, { model: 'a b' }, { kind: 'x' as never }, { schema: '[' }, { persist: 'yes' as never }]) {
      expect(agent.refuseClaudeJob(job(overrides))).toBe(core.refuseClaudeJob(job(overrides)));
    }
    expect(agent.claudeFlagsFromHelp(HELP)).toEqual(core.claudeFlagsFromHelp(HELP));
  });

  it('sends files the same way and refuses the same ones', () => {
    const picture = { name: 'graph.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' };
    const pdf = { name: 'brief.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' };
    const withFiles = job({ files: [picture, pdf] });
    for (const format of ['stream', 'json'] as const) expect(agent.claudeArgs({ ...withFiles, format }, ['--tools'])).toEqual(core.claudeArgs({ ...withFiles, format }, ['--tools']));
    expect(core.claudeArgs(withFiles, []).slice(0, 5)).toEqual(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json']);
    expect(core.claudeArgs(withFiles, []).join(' ')).not.toContain('How healthy');
    expect(agent.claudeStdin(withFiles)).toBe(core.claudeStdin(withFiles));
    expect(core.claudeStdin(job())).toBe(job().input);
    const sent = JSON.parse(core.claudeStdin(withFiles)) as { type: string; message: { role: string; content: { type: string; text?: string; title?: string }[] } };
    expect(sent.type).toBe('user');
    expect(sent.message.content.map((block) => block.type)).toEqual(['text', 'image', 'document', 'text']);
    expect(sent.message.content[3].text).toContain('How healthy is the order pipeline?');
    const bad = [
      [{ ...picture, mediaType: 'text/html' }],
      [{ ...picture, data: 'not base64!' }],
      [{ ...picture, name: '' }],
      Array.from({ length: 601 }, () => picture),
      'nothing' as never,
      [{ ...picture, data: 'A'.repeat(32_000_001) }],
    ];
    for (const files of bad) {
      expect(core.refuseClaudeJob(job({ files: files as never }))).toBe('files');
      expect(agent.refuseClaudeJob(job({ files: files as never }))).toBe('files');
    }
    expect(core.refuseClaudeJob(withFiles)).toBeNull();
    expect(agent.refuseClaudeJob(withFiles)).toBeNull();
  });

  it('sends a long question through standard input, never on the command line', () => {
    const prompt = 'Bütün ayrıntılar: '.repeat(120_000);
    const long = job({ prompt, format: 'json' });
    expect(core.refuseClaudeJob(long)).toBeNull();
    expect(agent.refuseClaudeJob(long)).toBeNull();
    for (const half of [core, agent] as (typeof core)[]) {
      expect(half.claudeStreams(job())).toBe(false);
      expect(half.claudeStreams(job({ prompt: 'x'.repeat(core.ARGUMENT_MAX) }))).toBe(false);
      expect(half.claudeStreams(long)).toBe(true);
      expect(half.claudeStreams(job({ input: 'x'.repeat(core.PLAIN_INPUT_MAX + 1) }))).toBe(true);
      const args = half.claudeArgs(long, ['--tools']);
      expect(Math.max(...args.map((arg) => arg.length))).toBeLessThan(1_000);
      const sent = JSON.parse(half.claudeStdin(long)) as { message: { content: { type: string; text: string }[] } };
      expect(sent.message.content).toEqual([{ type: 'text', text: `${long.input}\n${prompt}` }]);
    }
    expect(core.refuseClaudeJob(job({ prompt: 'x'.repeat(core.CLAUDE_JOB_LIMITS.prompt + 1) }))).toBe('prompt');
    expect(agent.refuseClaudeJob(job({ prompt: 'x'.repeat(core.CLAUDE_JOB_LIMITS.prompt + 1) }))).toBe('prompt');
  });

  it('knows which agent versions take files and large questions', () => {
    for (const [version, files, long] of [
      ['1.2.9', false, false],
      ['1.3.0', true, false],
      ['1.4.0', true, true],
      ['2.0.0', true, true],
      [null, false, false],
    ] as const) {
      expect(core.agentTakesFiles(version)).toBe(files);
      expect(core.agentTakesLong(version)).toBe(long);
    }
    const picture = { name: 'graph.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' };
    expect(core.needsLongAgent(job())).toBe(false);
    expect(core.needsLongAgent(job({ prompt: 'x'.repeat(64_001) }))).toBe(true);
    expect(core.needsLongAgent(job({ files: [picture] }))).toBe(false);
    expect(core.needsLongAgent(job({ files: Array.from({ length: 11 }, () => picture) }))).toBe(true);
    expect(core.needsLongAgent(job({ files: [{ ...picture, data: 'A'.repeat(9_600_000) }] }))).toBe(true);
  });

  it('finds the result among the lines of a streamed answer', () => {
    const line = JSON.stringify({ type: 'result', subtype: 'success', result: 'ok' });
    const out = [JSON.stringify({ type: 'system' }), JSON.stringify({ type: 'assistant', text: '"result"' }), line, ''].join('\n');
    expect(core.claudeResultLine(out)).toBe(line);
    expect(agent.claudeResultLine(out)).toBe(line);
    expect(core.claudeResultLine('plain text')).toBe('plain text');
  });

  it('knows which agents take files', () => {
    expect(['1.3.0', '1.3.1', '1.10.0', '2.0.0'].map(core.agentTakesFiles)).toEqual([true, true, true, true]);
    expect(['1.2.9', '0.9.0', '', null, undefined].map(core.agentTakesFiles)).toEqual([false, false, false, false, false]);
  });
});

const SANDBOX_RUN = 'run7k2m9q4x';

function sandboxService(overrides: Partial<SandboxService> = {}): SandboxService {
  return {
    name: 'orders-api',
    role: 'primary',
    kind: 'api',
    image: 'registry.example.com/orders-api:1.4.2',
    ports: [8080],
    env: [
      { name: 'TOKEN', value: '', placeholder: true },
      { name: 'LOG_LEVEL', value: 'debug', placeholder: false },
    ],
    args: [],
    memoryMb: 512,
    ready: { port: 8080, path: '/healthz' },
    ...overrides,
  };
}

const CACHE: SandboxService = { name: 'orders-cache', role: 'dependency', kind: 'redis', image: 'redis:7.2.4', ports: [6379], env: [], args: [], memoryMb: 512, ready: { port: 6379, path: '' } };

const ORDERS: HttpStep = {
  kind: 'http',
  name: 'orders',
  method: 'GET',
  url: '{{base}}/orders?run={{run}}',
  headers: [{ name: 'Authorization', value: 'Bearer {{secret.TOKEN}}' }],
  body: '',
  auth: 'none',
  assertions: [
    { target: 'status', path: '', op: 'equals', value: '200' },
    { target: 'json', path: '$.state', op: 'equals', value: 'open' },
  ],
  compare: { headers: ['content-type'], values: ['$.state'], ignore: [] },
  contract: null,
};

function sandboxRequest(type: ScenarioType, steps: TestStep[], spec: SandboxSpec, load = LOAD_DEFAULT): SandboxJobRequest {
  const settings = { ...settingsSchema.parse({}), load };
  return { id: 'job1', ...sandboxJob({ runId: SANDBOX_RUN, label: 'orders-api · test', type, steps, settings, spec }) };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function bulk(text: string): string {
  return `$${Buffer.byteLength(text)}\r\n${text}\r\n`;
}

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

function fakeMachine(options: { failRun?: string; onInspect?: () => void; replies?: (payload: string) => string } = {}) {
  const state = { calls: [] as string[][], urls: [] as string[], headers: [] as Record<string, string>[], sent: [] as string[], envFiles: {} as Record<string, string>, removed: [] as string[], events: [] as Record<string, unknown>[], now: 0 };
  const published: Record<string, number> = { '8080/tcp': 49001, '6379/tcp': 49002 };
  const deps = {
    emit: (event: Record<string, unknown>) => {
      state.events.push(event);
    },
    exec: async (args: string[]): Promise<Exec> => {
      state.calls.push(args);
      if (args[0] === 'run' && options.failRun && args.includes(`wizmoni.service=${options.failRun}`)) return { code: 125, stdout: '', stderr: 'Unable to find image locally\npull access denied for orders-cache' };
      if (args[0] === 'port') return { code: 0, stdout: `127.0.0.1:${published[args[2]]}\n`, stderr: '' };
      if (args[0] === 'inspect') {
        options.onInspect?.();
        return { code: 0, stdout: 'true 0\n', stderr: '' };
      }
      if (args[0] === 'ps') return { code: 0, stdout: 'abc123def456\n0123456789ab\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    },
    request: async (url: string, init: { method: string; headers: Record<string, string> }) => {
      state.urls.push(`${init.method} ${url}`);
      state.headers.push(init.headers);
      if (url.endsWith('/healthz')) return { status: 200, headers: {}, body: 'ok' };
      return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"state":"open","items":[{"id":"ord-1"}]}' };
    },
    tcp: async (_port: number, init: { send: string | null }) => {
      state.sent.push(init.send ?? '');
      return { data: options.replies ? options.replies(init.send ?? '') : '+PONG\r\n', ms: 2 };
    },
    values: { TOKEN: 'tok-from-machine' },
    envPath: '~/.wizmoni-agent/sandbox.env',
    now: () => state.now,
    sleep: async (ms: number) => {
      state.now += ms;
      await tick();
    },
    writeEnv: async (runId: string, name: string, text: string) => {
      state.envFiles[name] = text;
      return `/sandbox/${runId}/${name}.env`;
    },
    removeFile: async (file: string) => {
      state.removed.push(file);
    },
  };
  return { state, deps };
}

describe('the agent runs sandboxes the way wizmoni plans them', () => {
  it('shares the sandbox limits, lists and patterns', () => {
    expect(agent.SANDBOX_LIMITS).toEqual(sandbox.SANDBOX_LIMITS);
    expect(agent.SANDBOX_KINDS).toEqual([...sandbox.SANDBOX_KINDS]);
    expect(agent.SANDBOX_OPS).toEqual([...sandbox.SANDBOX_OPS]);
    expect(agent.SANDBOX_EVENTS).toEqual([...sandbox.SANDBOX_EVENTS]);
    expect(agent.SANDBOX_END_REASONS).toEqual([...sandbox.SANDBOX_END_REASONS]);
    for (const name of ['IMAGE_PATTERN', 'SERVICE_NAME', 'ENV_NAME', 'RUN_ID'] as const) expect(agent[name].source).toBe(sandbox[name].source);
    expect(sandbox.agentSupportsSandbox(agent.AGENT_VERSION)).toBe(true);
    expect(sandbox.agentSupportsSandbox('1.1.9')).toBe(false);
  });

  it('fingerprints, refuses and builds Docker arguments identically', () => {
    const job = sandboxRequest('load', [ORDERS], { name: 'orders-api', services: [sandboxService(), CACHE] }, { ...LOAD_DEFAULT, rps: 4, rampSec: 0, durationSec: 3 });
    expect(agent.specFingerprint(job.spec)).toBe(sandbox.specFingerprint(job.spec));
    const load = job.plan.load!;
    const variants: unknown[] = [
      job,
      { ...job, runId: 'UPPER' },
      { ...job, timeoutMs: 1 },
      { ...job, fingerprint: '0000000000000000' },
      { ...job, kind: 'claude' },
      { ...job, spec: { ...job.spec, services: [] } },
      { ...job, spec: { ...job.spec, services: [sandboxService({ ready: { port: 9999, path: '' } })] } },
      { ...job, spec: { ...job.spec, services: [sandboxService({ memoryMb: 64 })] } },
      { ...job, plan: { ...job.plan, steps: [] } },
      { ...job, plan: { ...job.plan, steps: [{ ...job.plan.steps[0], url: 'https://orders.example.com/' }] } },
      { ...job, plan: { ...job.plan, load: { ...load, concurrency: 0 } } },
      { ...job, plan: { ...job.plan, load: { ...load, stages: [{ fromSec: 0, toSec: 99_999, fromRps: 1, toRps: 1 }] } } },
    ];
    const refusals = variants.map((variant) => sandbox.refuseSandboxJob(variant as SandboxJobRequest));
    expect(refusals).toEqual([null, 'run id', 'timeout', 'fingerprint', 'unknown kind claude', 'services', 'ready', 'memory', 'steps', 'url', 'concurrency', 'stage']);
    expect(variants.map((variant) => agent.refuseSandboxJob(variant))).toEqual(refusals);
    const service = sandboxService();
    for (const file of [null, '/sandbox/x/orders-api.env']) expect(agent.sandboxRunArgs(SANDBOX_RUN, service, file)).toEqual(sandbox.sandboxRunArgs(SANDBOX_RUN, service, file));
    expect(agent.sandboxNetworkArgs(SANDBOX_RUN)).toEqual(sandbox.sandboxNetworkArgs(SANDBOX_RUN));
    for (const runId of [null, SANDBOX_RUN]) expect(agent.sandboxListArgs(runId)).toEqual(sandbox.sandboxListArgs(runId));
    expect(agent.sandboxRemoveArgs(['abc123def456'])).toEqual(sandbox.sandboxRemoveArgs(['abc123def456']));
    expect(agent.sandboxNetworkRemoveArgs(SANDBOX_RUN)).toEqual(sandbox.sandboxNetworkRemoveArgs(SANDBOX_RUN));
    const env = [...service.env, { name: 'BROKEN', value: 'a\nb', placeholder: false }, { name: 'GONE', value: '', placeholder: true }];
    expect(agent.envFileText(env, { TOKEN: 't' })).toEqual(sandbox.envFileText(env, { TOKEN: 't' }));
    const file = 'export TOKEN=t\n# note\nQUOTED="a b"\n1BAD=x\nEMPTY=\n';
    expect(agent.parseEnvFile(file)).toEqual(sandbox.parseEnvFile(file));
  });

  it('judges answers and load the same way', () => {
    const observed = { status: 404, headers: { 'content-type': 'application/json' }, body: '{"error":"missing","items":[1,2]}', ms: 87.4 };
    const assertions: HttpStep['assertions'] = [
      { target: 'status', path: '', op: 'equals', value: '4xx' },
      { target: 'status', path: '', op: 'notEquals', value: '200-299' },
      { target: 'latency', path: '', op: 'below', value: '50' },
      { target: 'body', path: '', op: 'matches', value: '"error":"\\w+"' },
      { target: 'json', path: '$.items[1]', op: 'equals', value: '2' },
      { target: 'json', path: '$.nothing', op: 'notExists', value: '' },
      { target: 'header', path: 'Content-Type', op: 'contains', value: 'xml' },
    ];
    expect(agent.evaluateHttp(assertions, observed)).toEqual(evaluateHttp(assertions, observed));
    expect(agent.evaluateHttp([], observed)).toEqual(evaluateHttp([], observed));
    const protocolChecks: ProtocolStep['assertions'] = [
      { target: 'latency', path: '', op: 'below', value: '5' },
      { target: 'count', path: '', op: 'above', value: '1' },
      { target: 'body', path: '', op: 'contains', value: '7.2' },
    ];
    for (const answer of [{ ms: 3.6, value: '7.2.4', count: 2 }, { ms: 9, value: '', count: null }]) expect(agent.evaluateProtocol(protocolChecks, answer)).toEqual(evaluateProtocol(protocolChecks, answer));
    expect(agent.evaluateAssertion(assertions[4], true, 2)).toEqual(evaluateAssertion(assertions[4], true, 2));
    for (const [expected, status] of [['200-299', 204], ['2xx', 302], ['200, 204', 204], ['404', 404], ['5xx', 503], ['', 200]] as const) expect(agent.statusMatches(expected, status)).toBe(statusMatches(expected, status));
    const value = { items: [{ id: 'a', n: 1 }, { id: 'b', extra: true }], meta: null, deep: { a: { b: { c: [1] } } } };
    expect(agent.jsonShape(value)).toEqual(jsonShape(value));
    const settings = { headers: ['content-type', 'x-missing'], values: ['$.error', '$.items[1]'] };
    expect(agent.observe(observed, settings)).toEqual(observe(observed, settings));
    const stages = [
      { fromSec: 0, toSec: 10, fromRps: 0, toRps: 50 },
      { fromSec: 10, toSec: 20, fromRps: 50, toRps: 50 },
    ];
    for (const second of [0, 3, 9, 10, 19, 20]) expect(agent.rateAt(stages, second)).toBe(rateAt(stages, second));
    expect(agent.percentile([1, 2, 3, 4], 95)).toBe(percentile([1, 2, 3, 4], 95));
    expect(agent.pointOf(4, [5, 1, 3], 2, 1)).toEqual(pointOf(4, [5, 1, 3], 2, 1));
    const points: LoadPoint[] = [
      { at: 0, sent: 12, ok: 12, failed: 0, p50: 20, p95: 40, p99: 60 },
      { at: 1, sent: 12, ok: 10, failed: 2, p50: 25, p95: 900, p99: 1200 },
    ];
    for (const rails of [{ abortErrorPct: 5, abortP95Ms: 3000 }, { abortErrorPct: 50, abortP95Ms: 300 }, { abortErrorPct: 50, abortP95Ms: 3000 }]) expect(agent.breach(points, rails)).toBe(breach(points, rails));
  });
});

describe('a sandbox run on the machine', () => {
  it('starts the copy, runs the steps and the load, streams the results and cleans up', async () => {
    const job = sandboxRequest('load', [ORDERS], { name: 'orders-api', services: [sandboxService(), CACHE] }, { ...LOAD_DEFAULT, rps: 4, rampSec: 0, durationSec: 3 });
    const { state, deps } = fakeMachine();
    const outcome = await agent.runSandboxJob(job, deps);
    expect(outcome).toEqual({ reason: 'finished', error: null });
    expect(state.calls[0]).toEqual(sandbox.sandboxNetworkArgs(SANDBOX_RUN));
    expect(state.events.filter((event) => event.t === 'service').map((event) => `${event.name} ${event.state}`)).toEqual(['orders-cache starting', 'orders-cache ready', 'orders-api starting', 'orders-api ready']);
    expect(state.calls.filter((args) => args[0] === 'run')).toEqual([sandbox.sandboxRunArgs(SANDBOX_RUN, CACHE, null), sandbox.sandboxRunArgs(SANDBOX_RUN, sandboxService(), `/sandbox/${SANDBOX_RUN}/orders-api.env`)]);
    expect(state.envFiles).toEqual({ 'orders-api': 'TOKEN=tok-from-machine\nLOG_LEVEL=debug\n' });
    const step = state.events.find((event) => event.t === 'step' && event.state === 'passed');
    expect(step).toMatchObject({ index: 0, status: 200, error: null, observation: { status: 200, headers: { 'content-type': 'application/json' }, values: { '$.state': 'open' } } });
    expect(sandbox.parseSandboxEvent(JSON.stringify(step))).toMatchObject({ t: 'step', index: 0, state: 'passed', status: 200 });
    expect(state.urls).toContain(`GET http://127.0.0.1:49001/orders?run=${SANDBOX_RUN}`);
    expect(state.urls.every((url) => url.includes('http://127.0.0.1:'))).toBe(true);
    expect(state.headers.find((headers) => headers.authorization)?.authorization).toBe('Bearer tok-from-machine');
    const points = state.events.filter((event) => event.t === 'point').map((event) => {
      const copy = { ...event };
      delete copy.t;
      return copy;
    });
    let now = 0;
    const planned: LoadPoint[] = [];
    await runLoad(
      { stages: job.plan.load!.stages, concurrency: job.plan.load!.concurrency, expected: '200', rails: { abortErrorPct: job.plan.load!.abortErrorPct, abortP95Ms: job.plan.load!.abortP95Ms }, drainMs: job.plan.timeoutMs },
      {
        now: () => now,
        sleep: async (ms) => {
          now += ms;
          await tick();
        },
        send: async () => ({ status: 200, ms: 0 }),
        signal: new AbortController().signal,
      },
      (item) => planned.push(item),
    );
    const counts = (item: Record<string, unknown>) => ({ at: item.at, sent: item.sent, ok: item.ok, failed: item.failed });
    expect(points.map(counts)).toEqual(planned.map((item) => counts({ ...item })));
    expect(points.every((item) => typeof item.p95 === 'number')).toBe(true);
    expect(points.reduce((total, item) => total + Number(item.sent), 0)).toBe(12);
    expect(state.calls.slice(-3)).toEqual([sandbox.sandboxListArgs(SANDBOX_RUN), sandbox.sandboxRemoveArgs(['abc123def456', '0123456789ab']), sandbox.sandboxNetworkRemoveArgs(SANDBOX_RUN)]);
    expect(state.removed).toEqual([`/sandbox/${SANDBOX_RUN}/orders-api.env`]);
    expect(state.events.at(-1)).toEqual({ t: 'done', reason: 'finished', error: null });
    for (const event of state.events) expect(sandbox.parseSandboxEvent(JSON.stringify(event))).not.toBeNull();
  });

  it('runs protocol checks inside the copy', async () => {
    const steps: ProtocolStep[] = [
      { kind: 'protocol', name: 'round trip', op: 'ping', subject: '', query: '', key: '', assertions: [{ target: 'latency', path: '', op: 'below', value: '1000' }] },
      { kind: 'protocol', name: 'version', op: 'info', subject: '', query: '', key: '', assertions: [{ target: 'body', path: '', op: 'equals', value: '7.2.4' }] },
      { kind: 'protocol', name: 'keys', op: 'query', subject: '', query: 'DBSIZE', key: '', assertions: [{ target: 'body', path: '', op: 'equals', value: '42' }] },
      { kind: 'protocol', name: 'write', op: 'write', subject: '', query: '', key: '', assertions: [] },
    ];
    const job = sandboxRequest('protocol', steps, { name: 'orders-cache', services: [{ ...CACHE, role: 'primary' }] });
    const replies = (payload: string) => (payload.includes('INFO') ? bulk('# Server\r\nredis_version:7.2.4\r\n') : payload.includes('DBSIZE') ? ':42\r\n' : payload.includes('SET') ? '+OK\r\n' : '+PONG\r\n');
    const { state, deps } = fakeMachine({ replies });
    const outcome = await agent.runSandboxJob(job, deps);
    expect(outcome).toEqual({ reason: 'finished', error: null });
    expect(state.events.filter((event) => event.t === 'step' && event.state !== 'running').map((event) => `${event.index} ${event.state}`)).toEqual(['0 passed', '1 passed', '2 passed', '3 passed']);
    expect(state.sent.some((payload) => payload.includes(`_wizmoni:test:${SANDBOX_RUN}`))).toBe(true);
  });

  it('stops when wizmoni calls the run off, and still removes everything', async () => {
    const external = new AbortController();
    const job = sandboxRequest('smoke', [ORDERS], { name: 'orders-api', services: [sandboxService()] });
    const { state, deps } = fakeMachine({ onInspect: () => external.abort() });
    const outcome = await agent.runSandboxJob(job, { ...deps, signal: external.signal });
    expect(outcome).toEqual({ reason: 'stopped', error: null });
    expect(state.events.some((event) => event.t === 'step')).toBe(false);
    expect(state.calls.some((args) => args[0] === 'rm')).toBe(true);
    expect(state.calls.at(-1)).toEqual(sandbox.sandboxNetworkRemoveArgs(SANDBOX_RUN));
    expect(state.events.at(-1)).toEqual({ t: 'done', reason: 'stopped', error: null });
  });

  it('reports a service that cannot start and cleans up', async () => {
    const job = sandboxRequest('smoke', [ORDERS], { name: 'orders-api', services: [sandboxService(), CACHE] });
    const { state, deps } = fakeMachine({ failRun: 'orders-cache' });
    const outcome = await agent.runSandboxJob(job, deps);
    expect(outcome).toEqual({ reason: 'not-ready', error: 'orders-cache did not start' });
    expect(state.events.find((event) => event.t === 'service' && event.state === 'failed')).toMatchObject({ name: 'orders-cache', detail: 'pull access denied for orders-cache' });
    expect(state.calls.filter((args) => args[0] === 'run')).toHaveLength(1);
    expect(state.calls.at(-1)).toEqual(sandbox.sandboxNetworkRemoveArgs(SANDBOX_RUN));
  });

  it('refuses a job outside the limits before touching Docker', async () => {
    const job = sandboxRequest('smoke', [ORDERS], { name: 'orders-api', services: [sandboxService()] });
    const { state, deps } = fakeMachine();
    const outcome = await agent.runSandboxJob({ ...job, spec: { ...job.spec, services: [sandboxService({ image: 'not an image' })] } }, deps);
    expect(outcome).toEqual({ reason: 'error', error: 'refused: image' });
    expect(state.calls).toEqual([]);
    expect(state.events).toEqual([{ t: 'done', reason: 'error', error: 'refused: image' }]);
  });

  it('cleans every labelled container and network on demand', async () => {
    const { state, deps } = fakeMachine();
    expect(await agent.cleanupSandbox(null, deps)).toBe(2);
    expect(state.calls).toEqual([sandbox.sandboxListArgs(null), sandbox.sandboxRemoveArgs(['abc123def456', '0123456789ab']), ['network', 'prune', '--force', '--filter', 'label=wizmoni.sandbox']]);
  });
});
