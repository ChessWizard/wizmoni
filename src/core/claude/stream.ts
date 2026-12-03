/**
 * Claude Code's `--output-format stream-json` writes one JSON object per line. This turns
 * a line into what the chat screen needs: a session id to resume with, text as it is
 * written, the finished answer, and the accounting at the end.
 */
export type CliEvent =
  | { kind: 'session'; id: string }
  | { kind: 'delta'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string }
  | { kind: 'status'; status: string }
  | {
      kind: 'result';
      text: string;
      isError: boolean;
      sessionId: string | null;
      costUsd: number | null;
      durationMs: number | null;
    };

export function parseCliLine(line: string): CliEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const event = parsed as Record<string, unknown>;

  if (event.type === 'system') {
    const out: CliEvent[] = [];
    if (event.subtype === 'init' && typeof event.session_id === 'string') {
      out.push({ kind: 'session', id: event.session_id });
    }
    if (event.subtype === 'status' && typeof event.status === 'string') {
      out.push({ kind: 'status', status: event.status });
    }
    return out;
  }

  if (event.type === 'stream_event') {
    const inner = (event.event ?? {}) as Record<string, unknown>;
    if (inner.type === 'content_block_delta') {
      const delta = (inner.delta ?? {}) as Record<string, unknown>;
      if (delta.type === 'text_delta' && typeof delta.text === 'string') return [{ kind: 'delta', text: delta.text }];
      if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        return [{ kind: 'thinking', text: delta.thinking }];
      }
    }
    if (inner.type === 'content_block_start') {
      const block = (inner.content_block ?? {}) as Record<string, unknown>;
      if (block.type === 'tool_use' && typeof block.name === 'string') return [{ kind: 'tool', name: block.name }];
    }
    return [];
  }

  if (event.type === 'assistant') {
    const message = event.message as { content?: unknown[] } | undefined;
    const out: CliEvent[] = [];
    for (const part of message?.content ?? []) {
      const block = part as Record<string, unknown>;
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        out.push({ kind: 'text', text: block.text });
      }
    }
    return out;
  }

  if (event.type === 'result') {
    return [
      {
        kind: 'result',
        text: typeof event.result === 'string' ? event.result : '',
        isError: event.is_error === true || event.subtype === 'error',
        sessionId: typeof event.session_id === 'string' ? event.session_id : null,
        costUsd: typeof event.total_cost_usd === 'number' ? event.total_cost_usd : null,
        durationMs: typeof event.duration_ms === 'number' ? event.duration_ms : null,
      },
    ];
  }

  return [];
}
