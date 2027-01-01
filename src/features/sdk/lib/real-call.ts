import type { ToldRequest } from '@/core/sdk/protocol';
import { withBasePath } from '@/shared/lib/base-path';

export interface RealAnswer {
  status: number;
  requestId: string | null;
}

/** Sends the request of a call to the real API through the console. Pieces of a stream are handed on as they come. */
export async function sendReally({ bot, request, signal, onAnswer, onText }: { bot: string; request: ToldRequest; signal: AbortSignal; onAnswer: (answer: RealAnswer) => void; onText: (text: string) => void }): Promise<{ refused: string } | null> {
  const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : null;
  const response = await fetch(withBasePath('/api/sdk/relay'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bot, method: request.method, path: request.path, body }), signal });
  if (response.headers.get('x-wizmoni-refused')) {
    const told = (await response.json()) as { refused?: string };
    return { refused: told.refused ?? 'sdk.error.unreached' };
  }
  onAnswer({ status: response.status, requestId: response.headers.get('x-request-id') });
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  for (let part = await reader?.read(); reader && part && !part.done; part = await reader.read()) onText(decoder.decode(part.value, { stream: true }));
  const rest = decoder.decode();
  if (rest) onText(rest);
  return null;
}

const readRow = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

/** What came back, as values: one, or the pieces of a stream. */
export function readAnswer(text: string): unknown {
  if (!text.trim()) return null;
  if (/^(?:event|data|id|:)/.test(text)) {
    return text.split(/\r?\n\r?\n/).flatMap((block) => {
      const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      return data ? [readRow(data)] : [];
    });
  }
  const whole = readRow(text);
  if (typeof whole !== 'string') return whole;
  const lines = text.trim().split('\n');
  return lines.length > 1 ? lines.map(readRow) : whole;
}
