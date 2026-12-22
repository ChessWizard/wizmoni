import { describe, expect, it } from 'vitest';
import { ASSISTANT_GRANTS, DEFAULT_ASSISTANT, FULL_ACCESS, assistantOf, assistantOverridesAgainst, explorerGrant, isFullAccess, parseAssistant, roleAssistant, scopesOfGrants, toolAllowed } from '@/core/claude/access';
import { EXPLORE_TOOLS, capped } from '@/core/claude/explore';
import { CHAT_SYSTEM } from '@/core/claude/prompts';
import { toolLogQuery, searchLogsSchema } from '@/core/claude/logs';

describe('assistant access', () => {
  it('gives owners everything whatever is stored, and lets an admin be narrowed', () => {
    expect(isFullAccess(assistantOf('OWNER', { OWNER: { data: false } }, { logs: false }))).toBe(true);
    expect(isFullAccess(assistantOf('ADMIN', { ADMIN: { data: false } }, null))).toBe(true);
    expect(assistantOf('ADMIN', {}, { audit: false }).audit).toBe(false);
  });

  it('starts other roles from defaults, then role templates, then the person', () => {
    expect(assistantOf('EDITOR', {}, null).data).toBe(false);
    expect(assistantOf('EDITOR', { EDITOR: { logs: true } }, null).logs).toBe(true);
    const person = assistantOf('EDITOR', { EDITOR: { logs: true } }, { logs: false, data: true });
    expect(person.logs).toBe(false);
    expect(person.data).toBe(true);
    expect(DEFAULT_ASSISTANT.DEVELOPER.data).toBe(true);
    expect(DEFAULT_ASSISTANT.VIEWER.data).toBe(false);
  });

  it('stores only what differs and ignores junk', () => {
    const base = roleAssistant('SUPPORT', {});
    expect(assistantOverridesAgainst(base, { ...base, data: true })).toEqual({ data: true });
    expect(parseAssistant({ data: true, nope: true, logs: 'yes' })).toEqual({ data: true });
    expect(parseAssistant(null)).toEqual({});
  });

  it('filters tools by grant', () => {
    const editor = assistantOf('EDITOR', {}, null);
    expect(toolAllowed('search_logs', editor)).toBe(false);
    expect(toolAllowed('read_dashboard', editor)).toBe(true);
    expect(toolAllowed('explorer_query', editor)).toBe(false);
    expect(toolAllowed('sql_schema', { ...editor, data: true })).toBe(true);
    expect(toolAllowed('search_audit', FULL_ACCESS)).toBe(true);
    expect(explorerGrant('view')).toBe('explorer');
    expect(explorerGrant('operate')).toBe('data');
    expect(scopesOfGrants(editor).has('logs')).toBe(false);
    expect(scopesOfGrants(FULL_ACCESS).has('logs')).toBe(true);
  });

  it('offers every explore tool with a grant and tells the model not to refuse', () => {
    for (const tool of EXPLORE_TOOLS) expect(toolAllowed(tool.name, FULL_ACCESS)).toBe(true);
    expect(ASSISTANT_GRANTS.length).toBeGreaterThan(15);
    expect(CHAT_SYSTEM).toContain('Never answer that you lack access');
    expect(CHAT_SYSTEM).toContain('explorer_query');
  });

  it('cuts long tool output with a hint', () => {
    expect(capped('x'.repeat(50), 10)).toContain('cut at 10 characters of 50');
    expect(capped({ a: 1 })).toBe('{"a":1}');
  });

  it('accepts full detail on the log tool', () => {
    const parsed = searchLogsSchema.parse({ resource: 'api', detail: 'full', minutes: 5 });
    expect(parsed.detail).toBe('full');
    expect(toolLogQuery(parsed, 1_000_000).from).toBe(1_000_000 - 300_000);
  });
});
