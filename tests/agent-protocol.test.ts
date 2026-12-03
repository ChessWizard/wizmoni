import { describe, expect, it } from 'vitest';
import type { AgentJobRequest } from '@/core/agent/protocol';
import * as core from '@/core/agent/protocol';
import { EFFORTS } from '@/core/claude/prompts';
import { MODEL_PATTERN } from '@/core/claude/models';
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
});
