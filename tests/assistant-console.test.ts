import { describe, expect, it } from 'vitest';
import {
  ACTION_TTL_MS,
  CONSOLE_TOOLS,
  actionBlocks,
  actionExpired,
  actionInputSchema,
  blockedConfigPath,
  configLeaves,
  maskConfig,
  mergeConfig,
  shownValue,
  stableJson,
  valueAt,
} from '@/core/claude/console';
import { CHAT_SYSTEM } from '@/core/claude/prompts';

describe('assistant console', () => {
  it('accepts each kind of proposal with a reason and refuses unknown or reasonless ones', () => {
    expect(actionInputSchema.safeParse({ kind: 'incident.acknowledge', reason: 'on it', incident: 46 }).success).toBe(true);
    expect(actionInputSchema.safeParse({ kind: 'incident.statusDisplay', reason: 'internal', incident: 46, shown: false, impact: 'auto' }).success).toBe(true);
    expect(actionInputSchema.safeParse({ kind: 'rule.update', reason: 'quiet nights', rule: 'api.latency.high', params: { minRequests: 200 } }).success).toBe(true);
    expect(actionInputSchema.safeParse({ kind: 'statusPage.update', reason: 'fewer alarms', autoIncidents: 'CRIT', components: [{ component: 'API', graceMin: 5 }] }).success).toBe(true);
    expect(actionInputSchema.safeParse({ kind: 'finding.lifecycle', reason: 'noise', findings: ['f1'], findingAction: 'archive', archiveMode: '24h' }).success).toBe(true);
    expect(actionInputSchema.safeParse({ kind: 'incident.acknowledge', incident: 46 }).success).toBe(false);
    expect(actionInputSchema.safeParse({ kind: 'incident.acknowledge', reason: ' ', incident: 46 }).success).toBe(false);
    expect(actionInputSchema.safeParse({ kind: 'resource.delete', reason: 'x', resource: 'db' }).success).toBe(false);
    expect(actionInputSchema.safeParse({ kind: 'resource.update', reason: 'x', resource: 'db', intervalSec: 1 }).success).toBe(false);
  });

  it('keeps credentials out of reach: blocked paths, masked reads', () => {
    expect(blockedConfigPath({ url: 'https://x', timeoutMs: 500 })).toBeNull();
    expect(blockedConfigPath({ tls: { insecure: true } })).toBe('tls');
    expect(blockedConfigPath({ probe: { headers: [] } })).toBe('probe.headers');
    expect(blockedConfigPath({ nested: { apiKey: 'x' } })).toBe('nested.apiKey');
    expect(maskConfig({ url: 'https://x', password: 'p', headers: [{ name: 'Authorization', value: 'Bearer y' }], inner: { token: 't', empty: '' } })).toEqual({
      url: 'https://x',
      password: '•••',
      headers: [{ name: 'Authorization', value: '•••' }],
      inner: { token: '•••', empty: '' },
    });
  });

  it('merges a config patch deeply and lists the leaves it touches', () => {
    const base = { url: 'https://x', probe: { timeoutMs: 500, path: '/health' }, list: [1] };
    expect(mergeConfig(base, { probe: { timeoutMs: 900 }, list: [2] })).toEqual({ url: 'https://x', probe: { timeoutMs: 900, path: '/health' }, list: [2] });
    expect(base.probe.timeoutMs).toBe(500);
    expect(configLeaves({ probe: { timeoutMs: 900 }, url: 'y' })).toEqual([['probe', 'timeoutMs'], ['url']]);
    expect(valueAt(base, ['probe', 'path'])).toBe('/health');
    expect(valueAt(base, ['probe', 'missing', 'deep'])).toBeUndefined();
    expect([shownValue(undefined), shownValue(''), shownValue('a'), shownValue({ a: 1 })]).toEqual(['—', '""', 'a', '{"a":1}']);
  });

  it('compares snapshots whatever the key order', () => {
    expect(stableJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe(stableJson({ a: { d: [1, { x: 1, y: 2 }] }, b: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
    expect(stableJson(undefined)).toBe(stableJson(null));
  });

  it('lifts proposal blocks out of a Claude Code answer and leaves the rest', () => {
    const answer = 'Two changes help.\n\n```wizmoni-action\n{"kind":"incident.acknowledge","reason":"r","incident":4}\n```\n\nAnd one more:\n```wizmoni-action json\n{"kind":"statusPage.update","reason":"r","autoIncidents":"CRIT"}\n```\nDone.';
    const found = actionBlocks(answer);
    expect(found.blocks.map((block) => JSON.parse(block).kind)).toEqual(['incident.acknowledge', 'statusPage.update']);
    expect(found.text).toBe('Two changes help.\n\nAnd one more:\n\nDone.');
    expect(actionBlocks('```json\n{}\n```')).toEqual({ text: '```json\n{}\n```', blocks: [] });
  });

  it('expires proposals after a day and describes its tools and block to Claude', () => {
    expect(actionExpired(0, ACTION_TTL_MS)).toBe(false);
    expect(actionExpired(0, ACTION_TTL_MS + 1)).toBe(true);
    expect(CONSOLE_TOOLS.map((tool) => tool.name)).toEqual(['list_findings', 'list_incidents', 'get_incident', 'get_status_page', 'list_releases', 'list_pipelines', 'list_pull_requests', 'list_deploy_checks', 'list_test_runs', 'list_job_runs', 'get_costs', 'list_dashboards', 'read_dashboard', 'list_environments', 'get_installation', 'get_security', 'list_rules', 'get_resource', 'propose_change']);
    expect(CHAT_SYSTEM).toContain('wizmoni-action');
  });
});
