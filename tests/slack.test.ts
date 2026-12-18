import { describe, expect, it } from 'vitest';
import type { ActionView } from '@/core/claude/console';
import { APPLY_ACTION, REJECT_ACTION, SeenEvents, cleanText, gate, pickProject, readCommand, readEnvelope, threadKey } from '@/core/slack/events';
import { actionBlocks, answerBlocks, chunks, toMrkdwn } from '@/core/slack/format';
import { PRESET_SHAPES, SLACK_PRESETS, SLACK_SCOPES, allowedTools, scopeForAsker, scopeOf, slackConfigSchema, slackFormSchema, slackManifest } from '@/core/slack/model';

const config = slackConfigSchema.parse({ projectIds: ['p1', 'p2'], channelProjects: { c0pay: 'p2' } });

function event(body: Record<string, unknown>, id = 'Ev1') {
  return { envelope_id: 'env-1', type: 'events_api', payload: { event_id: id, event: body } };
}

describe('slack bot settings', () => {
  it('fills safe defaults and rejects settings that point outside the chosen projects', () => {
    expect(config).toMatchObject({ allowDms: true, access: 'propose', dailyMessages: 300, userDailyMessages: 60, language: 'auto', channels: [], channelProjects: { C0PAY: 'p2' } });
    expect(config.scopes).toHaveLength(12);
    expect(slackConfigSchema.safeParse({ projectIds: [] }).error?.issues[0]?.message).toBe('slack.error.projects');
    expect(slackConfigSchema.safeParse({ projectIds: ['p1'], defaultProjectId: 'p9' }).error?.issues[0]?.message).toBe('slack.error.defaultProject');
    expect(slackConfigSchema.safeParse({ projectIds: ['p1'], channelProjects: { C1: 'p9' } }).error?.issues[0]?.message).toBe('slack.error.channelProject');
    expect(slackConfigSchema.safeParse({ projectIds: ['p1'], channels: ['not a channel'] }).success).toBe(false);
    expect(slackFormSchema.safeParse({ name: '', config: { projectIds: ['p1'] } }).error?.issues[0]?.message).toBe('slack.error.name');
  });

  it('offers only the tools of the chosen information, and proposals only above read-only', () => {
    const readOnly = scopeOf({ scopes: ['incidents', 'logs'], access: 'read', language: 'tr' });
    expect([...allowedTools(readOnly)].sort()).toEqual(['get_incident', 'list_incidents', 'search_logs']);
    expect(readOnly).toMatchObject({ propose: false, language: 'tr', channel: 'slack' });
    const proposing = scopeOf({ scopes: ['status'], access: 'apply', language: 'auto' });
    expect([...allowedTools(proposing)].sort()).toEqual(['get_status_page', 'propose_change']);
  });

  it('keeps log search and change proposals for people who can operate the project', () => {
    const scope = scopeOf(slackConfigSchema.parse({ projectIds: ['p1'], scopes: ['logs', 'incidents'], access: 'propose' }));
    const operator = allowedTools(scopeForAsker(scope, true));
    expect(operator.has('search_logs')).toBe(true);
    expect(operator.has('propose_change')).toBe(true);
    const viewer = scopeForAsker(scope, false);
    expect(allowedTools(viewer).has('search_logs')).toBe(false);
    expect(allowedTools(viewer).has('propose_change')).toBe(false);
    expect(allowedTools(viewer).has('list_incidents')).toBe(true);
    expect([...viewer.scopes]).toEqual(['incidents']);
    expect(viewer.propose).toBe(false);
    expect(scope.scopes.has('logs')).toBe(true);
  });

  it('keeps each bot role, model and effort, and offers templates with known information', () => {
    const config = slackConfigSchema.parse({ projectIds: ['p1'], purpose: '  Release bot  ', model: 'claude-sonnet-5-5', effort: 'low' });
    expect(config).toMatchObject({ purpose: 'Release bot', model: 'claude-sonnet-5-5', effort: 'low' });
    expect(slackConfigSchema.parse({ projectIds: ['p1'] })).toMatchObject({ purpose: '', model: null, effort: null });
    expect(slackConfigSchema.safeParse({ projectIds: ['p1'], model: 'not a model' }).error?.issues[0]?.message).toBe('slack.error.model');
    expect(slackConfigSchema.safeParse({ projectIds: ['p1'], purpose: 'x'.repeat(2001) }).error?.issues[0]?.message).toBe('slack.error.purpose');
    expect(scopeOf(config)).toMatchObject({ purpose: 'Release bot', model: 'claude-sonnet-5-5', effort: 'low' });
    expect(SLACK_PRESETS.length).toBe(5);
    for (const preset of SLACK_PRESETS) for (const scope of PRESET_SHAPES[preset].scopes) expect(SLACK_SCOPES).toContain(scope);
    expect(PRESET_SHAPES.costs.access).toBe('read');
  });

  it('builds a Socket Mode manifest with the scopes and events the bot reads', () => {
    const manifest = slackManifest('  wizmoni  ', 'Ask the assistant') as { settings: { socket_mode_enabled: boolean; event_subscriptions: { bot_events: string[] }; interactivity: { is_enabled: boolean } }; oauth_config: { scopes: { bot: string[] } }; display_information: { name: string } };
    expect(manifest.display_information.name).toBe('wizmoni');
    expect(manifest.settings.socket_mode_enabled).toBe(true);
    expect(manifest.settings.interactivity.is_enabled).toBe(true);
    expect(manifest.settings.event_subscriptions.bot_events).toEqual(['app_mention', 'message.im', 'message.channels', 'message.groups']);
    expect(manifest.oauth_config.scopes.bot).toContain('users:read.email');
  });
});

describe('slack events', () => {
  it('reads mentions and direct messages, and drops bot posts, edits and its own messages', () => {
    const mention = readEnvelope(event({ type: 'app_mention', user: 'U1', channel: 'C0PAY', ts: '1.1', text: '<@UBOT> why is <https://x.test|orders> slow?' }), 'UBOT');
    expect(mention.envelopeId).toBe('env-1');
    expect(mention.incoming).toMatchObject({ kind: 'message', mention: true, channel: 'C0PAY', channelType: 'channel', text: 'why is orders (https://x.test) slow?', threadTs: null });
    const dm = readEnvelope(event({ type: 'message', channel_type: 'im', user: 'U1', channel: 'D1', ts: '2.1', text: 'status?' }), 'UBOT');
    expect(dm.incoming).toMatchObject({ channelType: 'im', mention: false, text: 'status?' });
    expect(readEnvelope(event({ type: 'message', channel_type: 'channel', user: 'U1', channel: 'C1', ts: '3', text: '<@UBOT> hi' }), 'UBOT').incoming).toBeNull();
    expect(readEnvelope(event({ type: 'message', subtype: 'message_changed', channel: 'C1', ts: '3' }), 'UBOT').incoming).toBeNull();
    expect(readEnvelope(event({ type: 'message', bot_id: 'B1', user: 'U2', channel: 'D1', ts: '3', text: 'x' }), 'UBOT').incoming).toBeNull();
    expect(readEnvelope(event({ type: 'message', user: 'UBOT', channel: 'D1', ts: '3', text: 'x' }), 'UBOT').incoming).toBeNull();
    expect(readEnvelope({ type: 'hello' }, 'UBOT')).toMatchObject({ type: 'hello', envelopeId: null, incoming: null });
    expect(readEnvelope('nonsense', null).type).toBe('invalid');
  });

  it('reads Apply and Reject buttons and ignores every other interaction', () => {
    const payload = (actionId: string) => ({ envelope_id: 'e2', type: 'interactive', payload: { type: 'block_actions', user: { id: 'U1' }, channel: { id: 'C1' }, message: { ts: '9.9' }, actions: [{ action_id: actionId, value: 'act-1' }] } });
    expect(readEnvelope(payload(APPLY_ACTION), null).incoming).toEqual({ kind: 'action', actionId: APPLY_ACTION, value: 'act-1', user: 'U1', channel: 'C1', messageTs: '9.9' });
    expect(readEnvelope(payload(REJECT_ACTION), null).incoming).toMatchObject({ actionId: REJECT_ACTION });
    expect(readEnvelope(payload('wizmoni_open'), null).incoming).toBeNull();
  });

  it('answers in direct messages, mentions and threads it already joined, within the allowed channels', () => {
    const message = (over: Record<string, unknown>) => ({ kind: 'message' as const, eventId: 'e', channel: 'C1', channelType: 'channel' as const, user: 'U1', text: 'q', ts: '5', threadTs: null, mention: false, ...over });
    expect(gate(message({ channelType: 'im', channel: 'D1' }), config, false)).toBe('answer');
    expect(gate(message({ channelType: 'im', channel: 'D1' }), { ...config, allowDms: false }, false)).toBe('dmOff');
    expect(gate(message({}), config, false)).toBe('ignore');
    expect(gate(message({ threadTs: '4' }), config, true)).toBe('answer');
    expect(gate(message({ mention: true }), { ...config, channels: ['C2'] }, false)).toBe('channelOff');
    expect(gate(message({ threadTs: '4' }), { ...config, channels: ['C2'] }, true)).toBe('ignore');
    expect(threadKey(message({ threadTs: '4' }))).toBe('4');
    expect(threadKey(message({}))).toBe('5');
  });

  it('picks the project from the command, the thread, the channel, the default, or the only one', () => {
    expect(readCommand('project Payments why slow?')).toEqual({ project: 'payments', question: 'why slow?' });
    expect(readCommand('proje: api')).toEqual({ project: 'api', question: '' });
    expect(readCommand('what changed?')).toEqual({ project: null, question: 'what changed?' });
    expect(pickProject({ config, channel: 'C0PAY', current: null, requested: 'p1' })).toBe('p1');
    expect(pickProject({ config, channel: 'C0PAY', current: null, requested: 'p9' })).toBeNull();
    expect(pickProject({ config, channel: 'C0PAY', current: 'p1', requested: null })).toBe('p1');
    expect(pickProject({ config, channel: 'C0PAY', current: null, requested: null })).toBe('p2');
    expect(pickProject({ config, channel: 'C9', current: null, requested: null })).toBeNull();
    expect(pickProject({ config: { ...config, defaultProjectId: 'p1' }, channel: 'C9', current: null, requested: null })).toBe('p1');
    expect(pickProject({ config: { ...config, projectIds: ['p1'], channelProjects: {} }, channel: 'C9', current: null, requested: null })).toBe('p1');
  });

  it('remembers delivered events so Slack retries are answered once', () => {
    const seen = new SeenEvents(1_000, 10);
    expect(seen.firstTime('a', 0)).toBe(true);
    expect(seen.firstTime('a', 500)).toBe(false);
    expect(seen.firstTime('a', 2_000)).toBe(true);
    expect(cleanText('&lt;b&gt; <#C1|ops> <@U2>', null)).toBe('<b> #ops @U2');
  });
});

describe('slack formatting', () => {
  it('turns Markdown into Slack mrkdwn with absolute links', () => {
    const text = toMrkdwn('## Orders\n**p95** is *high*, see [incident](/p/shop/incidents/7) and [docs](https://x.test/a?b=1&c=2).\n- one\n- two\n---\n| a | b |\n|---|---|\n| 1 | 2 |\n```\ncode <x>\n```', 'https://w.test/wizmoni/');
    expect(text).toContain('*Orders*');
    expect(text).toContain('*p95* is _high_');
    expect(text).toContain('<https://w.test/wizmoni/p/shop/incidents/7|incident>');
    expect(text).toContain('<https://x.test/a?b=1&c=2|docs>');
    expect(text).toContain('• one\n• two');
    expect(text).toContain('```\n| a | b |\n| 1 | 2 |\n```');
    expect(text).toContain('code &lt;x&gt;');
    expect(toMrkdwn('[here](/p/x)', null)).toBe('here');
  });

  it('splits long answers into sections Slack accepts', () => {
    const long = Array.from({ length: 40 }, (_, index) => `paragraph ${index} ${'word '.repeat(30)}`).join('\n\n');
    const parts = chunks(long, 500);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((part) => part.length <= 500)).toBe(true);
    expect(chunks('x'.repeat(1200), 500).every((part) => part.length <= 500)).toBe(true);
    const blocks = answerBlocks(long, null, 'shop · wizmoni');
    expect(blocks.blocks.at(-1)).toMatchObject({ type: 'context' });
    expect(blocks.text.length).toBeLessThanOrEqual(3_000);
  });

  it('draws a proposal card with buttons only while it waits and only when allowed', () => {
    const action: ActionView = { id: 'a1', kind: 'rule.update', status: 'PENDING', reason: 'quiet nights', preview: { target: 'api.latency.high', changes: [{ field: 'minRequests', from: '100', to: '300' }] }, error: null, createdAt: 0, decidedAt: null };
    const labels = { kind: 'Update rule', status: 'Waiting', apply: 'Apply', reject: 'Reject', open: 'Open', more: (count: number) => `${count} more`, note: null };
    const card = actionBlocks(action, labels, { buttons: true, link: 'https://w.test/p/x/assistant?s=1' });
    const buttons = (card.blocks.find((block) => block.type === 'actions') as { elements: { action_id: string; value?: string }[] }).elements;
    expect(buttons.map((button) => button.action_id)).toEqual([APPLY_ACTION, REJECT_ACTION, 'wizmoni_open']);
    expect(buttons[0].value).toBe('a1');
    expect(JSON.stringify(card.blocks)).toContain('`minRequests`: 100 → 300');
    const done = actionBlocks({ ...action, status: 'APPLIED' }, { ...labels, status: 'Applied', note: 'by Ada' }, { buttons: true, link: null });
    expect(done.blocks.some((block) => block.type === 'actions')).toBe(false);
    expect(JSON.stringify(done.blocks)).toContain('Applied · by Ada');
  });
});
