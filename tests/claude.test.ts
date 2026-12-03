import { describe, expect, it } from 'vitest';
import { analysisSchema, extractJsonObject } from '@/core/claude/prompts';
import { parseCliLine } from '@/core/claude/stream';

describe('parseCliLine', () => {
  it('reads the session id from the init line', () => {
    expect(parseCliLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'abc-123' }))).toEqual([{ kind: 'session', id: 'abc-123' }]);
  });

  it('streams text and thinking deltas', () => {
    const text = { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } };
    const thinking = { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } } };
    expect(parseCliLine(JSON.stringify(text))).toEqual([{ kind: 'delta', text: 'Hel' }]);
    expect(parseCliLine(JSON.stringify(thinking))).toEqual([{ kind: 'thinking', text: 'hmm' }]);
  });

  it('names a tool when one starts', () => {
    const line = { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'Read' } } };
    expect(parseCliLine(JSON.stringify(line))).toEqual([{ kind: 'tool', name: 'Read' }]);
  });

  it('collects the final result and its accounting', () => {
    const line = { type: 'result', subtype: 'success', result: 'Done.', is_error: false, session_id: 's1', total_cost_usd: 0.012, duration_ms: 3400 };
    expect(parseCliLine(JSON.stringify(line))).toEqual([
      { kind: 'result', text: 'Done.', isError: false, sessionId: 's1', costUsd: 0.012, durationMs: 3400 },
    ]);
  });

  it('ignores noise', () => {
    expect(parseCliLine('')).toEqual([]);
    expect(parseCliLine('not json')).toEqual([]);
    expect(parseCliLine('{"broken"')).toEqual([]);
    expect(parseCliLine(JSON.stringify({ type: 'user' }))).toEqual([]);
  });
});

describe('analysis output', () => {
  const analysis = {
    summary: 'The fulfiller cannot keep up.',
    risk: 'high',
    causes: ['Three instances for 160 msg/s'],
    actions: [{ title: 'Scale out', detail: 'Run 8 instances', urgency: 'now', kind: 'scale', automatable: true }],
    watch: ['consumer.ORDERS/fulfiller.backlog'],
  };

  it('accepts the documented shape', () => {
    expect(analysisSchema.safeParse(analysis).success).toBe(true);
    expect(analysisSchema.safeParse({ ...analysis, risk: 'apocalyptic' }).success).toBe(false);
  });

  it('finds the JSON object inside a chatty answer', () => {
    const text = `Here is the analysis:\n\`\`\`json\n${JSON.stringify(analysis)}\n\`\`\`\nHope it helps.`;
    expect(analysisSchema.parse(extractJsonObject(text))).toEqual(analysis);
  });
});
