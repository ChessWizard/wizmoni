import { z } from 'zod';
import type { LogQuery } from '@/core/logs/query';
import { LOG_LEVEL_FILTERS } from '@/core/logs/query';

/**
 * The tool that lets the assistant read a resource's logs the way the Logs Explorer does,
 * within limits that keep an answer small: at most 200 lines, each cut to 400 characters.
 */
export const LOG_TOOL_LINES_MAX = 200;
export const LOG_TOOL_TEXT_MAX = 400;
export const LOG_TOOL_FULL_TEXT_MAX = 20_000;
export const LOG_TOOL_FULL_TOTAL_MAX = 150_000;

export const searchLogsSchema = z.object({
  resource: z.string().trim().min(1),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  minutes: z.number().int().min(1).max(10_080).optional(),
  level: z.enum(LOG_LEVEL_FILTERS).optional(),
  text: z.string().trim().max(200).optional(),
  source: z.string().trim().max(200).optional(),
  limit: z.number().int().min(10).max(LOG_TOOL_LINES_MAX).optional(),
  detail: z.enum(['summary', 'full']).optional(),
});
export type SearchLogsInput = z.infer<typeof searchLogsSchema>;

/** The Logs Explorer query a tool call stands for. A time that cannot be read falls back to now, a start to an hour before the end. */
export function toolLogQuery(input: SearchLogsInput, now: number): LogQuery {
  const to = input.to ? Date.parse(input.to) : Number.NaN;
  const end = Number.isFinite(to) ? Math.min(to, now) : now;
  const from = input.from ? Date.parse(input.from) : Number.NaN;
  const start = Number.isFinite(from) ? from : end - (input.minutes ?? 60) * 60_000;
  return { from: Math.min(start, end), to: Math.max(start, end), level: input.level ?? 'all', text: input.text ?? '', source: input.source ?? '', limit: input.limit ?? 100 };
}

export const LOG_TOOLS = [
  {
    name: 'search_logs',
    description:
      'Read the logs of one resource of this project as the Logs Explorer shows them: from its platform (Cloud Logging, Kubernetes, Docker) or, for ClickHouse, its own text log. Give a window (from and to in ISO 8601, or minutes back from now), the lowest level to show, text to find and, for a cluster, the member as the source. Returns the newest lines first (at most 200; each cut to 400 characters unless detail is full, which returns whole lines with their structured fields such as JSON payloads, request and response bodies and labels) and the Logs Explorer path of the same query, which you should give the user as a link. Use it before answering questions about errors, restarts or what happened at a given time.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: {
        resource: { type: 'string', description: 'The resource name as the context shows it.' },
        from: { type: 'string', description: 'Window start, ISO 8601.' },
        to: { type: 'string', description: 'Window end, ISO 8601; now when omitted.' },
        minutes: { type: 'integer', minimum: 1, maximum: 10080, description: 'Minutes back from `to` when `from` is not given; 60 by default.' },
        level: { type: 'string', enum: [...LOG_LEVEL_FILTERS], description: 'The lowest level shown: info shows info, warnings and errors; error shows errors only.' },
        text: { type: 'string', description: 'Text a line must contain, ignoring case.' },
        source: { type: 'string', description: 'Only lines from this source: a container, a pod or a cluster member.' },
        limit: { type: 'integer', minimum: 10, maximum: 200, description: 'How many lines at most; 100 by default.' },
        detail: { type: 'string', enum: ['summary', 'full'], description: 'full returns each whole line and its structured fields (payloads, bodies, labels); use a narrow text filter and a small limit with it.' },
      },
      required: ['resource'],
    },
  },
];
