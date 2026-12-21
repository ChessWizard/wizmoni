import { LOG_TOOL_FULL_TEXT_MAX, LOG_TOOL_FULL_TOTAL_MAX, LOG_TOOL_TEXT_MAX, LOG_TOOLS, searchLogsSchema, toolLogQuery } from '@/core/claude/logs';
import { describeError } from '@/core/format/errors';
import { logsHref } from '@/core/logs/query';
import { audit } from '@/services/audit/log';
import { readLogs } from '@/services/logs/read';
import { listResources } from '@/services/resources/repo';
import { translateDynamic } from '@/shared/i18n/translate';
import type { ChatTools } from './engines';

const iso = (at: number) => new Date(at).toISOString();

/**
 * The assistant's log tool for one conversation. Conversations need the operate role, the
 * same as the Logs Explorer, and every read is written to the audit log like one made on the
 * screen, marked as coming from the assistant.
 */
function fullLines(entries: { at: number; level: string; source: string; text: string; fields?: Record<string, unknown> }[]) {
  let total = 0;
  const lines: { at: string; level: string; source: string; text: string; fields?: Record<string, unknown> }[] = [];
  for (const entry of entries) {
    const text = entry.text.length > LOG_TOOL_FULL_TEXT_MAX ? `${entry.text.slice(0, LOG_TOOL_FULL_TEXT_MAX)}…` : entry.text;
    const fields = entry.fields && Object.keys(entry.fields).length ? entry.fields : undefined;
    const size = text.length + (fields ? JSON.stringify(fields).length : 0);
    if (total + size > LOG_TOOL_FULL_TOTAL_MAX && lines.length) return { lines, cut: `Stopped after ${lines.length} of ${entries.length} lines to stay within ${LOG_TOOL_FULL_TOTAL_MAX} characters; narrow the window or the text filter for the rest.` };
    total += size;
    lines.push({ at: iso(entry.at), level: entry.level, source: entry.source, text, ...(fields ? { fields } : {}) });
  }
  return { lines };
}

export function logTools(project: { id: string; slug: string }, userId: string | null): ChatTools {
  return {
    definitions: LOG_TOOLS,
    status: (_name, input) => {
      const resource = (input as { resource?: unknown } | null)?.resource;
      return `logs.search:${typeof resource === 'string' ? resource : ''}`;
    },
    run: async (_name, input) => {
      const parsed = searchLogsSchema.safeParse(input);
      if (!parsed.success) return { content: `Invalid input: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`, isError: true };
      const wanted = parsed.data.resource.toLowerCase();
      const resource = (await listResources(project.id)).find((item) => item.name.toLowerCase() === wanted || item.id === parsed.data.resource);
      if (!resource) return { content: `No resource named "${parsed.data.resource}" in this project.`, isError: true };
      const query = toolLogQuery(parsed.data, Date.now());
      const full = parsed.data.detail === 'full';
      const link = logsHref(project.slug, resource.id, query);
      try {
        const page = await readLogs(resource, query);
        await audit(
          'logs.read',
          { resource: resource.name, from: iso(query.from), to: iso(query.to), level: query.level, text: query.text, source: query.source, via: 'assistant', ...(full ? { detail: 'full' } : {}) },
          { projectId: project.id, userId },
        );
        return {
          content: JSON.stringify({
            resource: resource.name,
            from: iso(query.from),
            to: iso(query.to),
            level: query.level,
            ...(query.text ? { text: query.text } : {}),
            ...(query.source ? { source: query.source } : {}),
            origin: page.origin,
            truncated: page.truncated,
            link,
            ...(page.sources.length ? { sources: page.sources } : {}),
            ...(page.notes.length ? { notes: page.notes.map((note) => ({ source: note.source, error: note.error.startsWith('logs.') ? translateDynamic('en', note.error, undefined, note.error) : note.error })) } : {}),
            ...(full ? fullLines(page.entries) : { columns: ['at', 'level', 'source', 'text'], lines: page.entries.map((entry) => [iso(entry.at), entry.level, entry.source, entry.text.length > LOG_TOOL_TEXT_MAX ? `${entry.text.slice(0, LOG_TOOL_TEXT_MAX)}…` : entry.text]) }),
          }),
        };
      } catch (error) {
        return { content: `The logs could not be read: ${describeError(error)}. The Logs Explorer path of this query is ${link}.`, isError: true };
      }
    },
  };
}
