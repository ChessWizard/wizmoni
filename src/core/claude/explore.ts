export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export const TOOL_OUTPUT_MAX = 120_000;

const RESOURCE = { type: 'string', description: 'The resource name (or id) as it appears in this project.' } as const;
const LIMIT = (max: number, fallback: number) => ({ type: 'integer', minimum: 1, maximum: max, description: `How many at most; ${fallback} by default.` }) as const;

export const EXPLORE_TOOLS: ToolDefinition[] = [
  {
    name: 'explorer_queries',
    description:
      'List the Explorer queries a resource offers (ClickHouse, PostgreSQL, Redis, NATS, platforms, HTTP probes), with their parameters, permission level and the cluster members they can run on. Call it before explorer_query when unsure which query or parameters to use.',
    input_schema: { type: 'object', properties: { resource: RESOURCE }, required: ['resource'] },
  },
  {
    name: 'explorer_query',
    description:
      'Run one Explorer query on a resource and return its rows: read-only SQL on ClickHouse (ch.sql) and PostgreSQL (pg.sql, optional database), table/part/replication/process views, Redis INFO/SCAN/key values (redis.key), NATS streams, consumers and message contents (nats.message), platform state and HTTP probes. SQL runs read-only with time and row limits; use it to fetch full request and response bodies, payloads and any stored data. For clusters, member picks one member; otherwise all members run and rows are merged.',
    input_schema: {
      type: 'object',
      properties: {
        resource: RESOURCE,
        query: { type: 'string', description: 'The query id, e.g. ch.sql, pg.sql, ch.tables, redis.key, nats.messages, nats.message.' },
        params: { type: 'object', description: 'The query parameters by name, e.g. {"sql": "SELECT …", "limit": "200"} or {"stream": "ORDERS", "seq": "42"}.', additionalProperties: true },
        member: { type: 'string', description: 'Optional cluster member name or id.' },
      },
      required: ['resource', 'query'],
    },
  },
  {
    name: 'sql_schema',
    description: 'The databases, tables and columns of a ClickHouse or PostgreSQL resource, to write correct SQL for explorer_query.',
    input_schema: {
      type: 'object',
      properties: { resource: RESOURCE, database: { type: 'string', description: 'Optional database to describe.' }, member: { type: 'string', description: 'Optional cluster member.' } },
      required: ['resource'],
    },
  },
  {
    name: 'list_trace_services',
    description: 'Services that sent traces in the last 7 days, with request, error and p95 figures for the last hour.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'search_traces',
    description: 'Find traces by service, operation, minimum duration, errors only, an attribute filter (key=value) or a trace id, within a window of minutes.',
    input_schema: {
      type: 'object',
      properties: {
        service: { type: 'string' },
        operation: { type: 'string' },
        minMs: { type: 'number', minimum: 0 },
        errorsOnly: { type: 'boolean' },
        attribute: { type: 'string', description: 'key=value, e.g. http.status_code=500' },
        traceId: { type: 'string' },
        windowMin: { type: 'integer', minimum: 5, maximum: 10080, description: 'Minutes back from now; 60 by default.' },
        limit: LIMIT(200, 50),
      },
    },
  },
  {
    name: 'get_trace',
    description: 'Every span of one trace with timings, status, attributes and events (request and response details recorded on spans included).',
    input_schema: { type: 'object', properties: { traceId: { type: 'string' } }, required: ['traceId'] },
  },
  {
    name: 'list_notifications',
    description: 'The project notifications sent most recently, newest first.',
    input_schema: { type: 'object', properties: { limit: LIMIT(200, 50) } },
  },
  {
    name: 'get_security',
    description: 'The security inventory of the project: exposed ports, keys and tokens with their age and state, certificates and accepted risks.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'search_audit',
    description: 'The audit log: who did what and when, newest first. Filter by kind prefix (e.g. explorer.read, logs.read, settings.), a person (name or email) and a time range. scope "console" also returns console-wide events.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string' },
        user: { type: 'string' },
        since: { type: 'string', description: 'ISO time' },
        until: { type: 'string', description: 'ISO time' },
        scope: { type: 'string', enum: ['project', 'console'] },
        limit: LIMIT(500, 100),
      },
    },
  },
  {
    name: 'list_bot_conversations',
    description: 'Conversations the bots had (Slack, WhatsApp, Meet, tries), newest first, optionally for one bot, a status or containing text.',
    input_schema: {
      type: 'object',
      properties: { bot: { type: 'string', description: 'Bot name' }, status: { type: 'string', enum: ['open', 'handed_off', 'closed'] }, text: { type: 'string' }, limit: LIMIT(100, 30) },
    },
  },
  {
    name: 'read_bot_conversation',
    description: 'The messages of one bot conversation with what the bot used to answer.',
    input_schema: { type: 'object', properties: { id: { type: 'string' }, limit: LIMIT(500, 200) }, required: ['id'] },
  },
  {
    name: 'list_flows',
    description: 'Flows and backup policies of the project with their latest runs, outcomes and errors.',
    input_schema: { type: 'object', properties: { limit: LIMIT(100, 20) } },
  },
];

export function capped(value: unknown, max = TOOL_OUTPUT_MAX): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…[cut at ${max} characters of ${text.length}; narrow the query, add a LIMIT, or select fewer columns]`;
}
