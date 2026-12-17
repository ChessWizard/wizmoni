import { z } from 'zod';
import { ARCHIVE_MODES, FINDING_BULK_ACTIONS, RESOLVE_NOTE_MAX } from '@/core/insights/lifecycle';
import { AUTO_INCIDENTS, STATUS_IMPACTS, UPDATE_STATUSES } from '@/core/status/model';
import { SHOW_LEVELS } from '@/core/status/signals';

export const ACTION_KINDS = [
  'incident.acknowledge',
  'incident.resolve',
  'incident.statusDisplay',
  'incident.statusUpdate',
  'finding.lifecycle',
  'rule.update',
  'statusPage.update',
  'resource.update',
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const ACTION_STATUSES = ['PENDING', 'APPLYING', 'APPLIED', 'REJECTED', 'FAILED', 'EXPIRED'] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const ACTION_TTL_MS = 24 * 3_600_000;
export const ACTION_REASON_MAX = 500;
export const ACTION_FINDINGS_MAX = 50;
export const CONSOLE_LIST_MAX = 50;
export const ACTION_BLOCK = 'wizmoni-action';

const reason = z.string().trim().min(1).max(ACTION_REASON_MAX);
const incident = z.number().int().positive();
const paramValue = z.union([z.number().finite(), z.string().max(500), z.boolean()]);
const wait = z.number().int().min(0).max(60);

const componentPatch = z.object({
  component: z.string().trim().min(1).max(80),
  automatic: z.boolean().optional(),
  graceMin: wait.optional(),
  recoveryMin: wait.optional(),
  show: z
    .object({ slow: z.enum(SHOW_LEVELS).optional(), errors: z.enum(SHOW_LEVELS).optional(), down: z.enum(SHOW_LEVELS).optional(), internal: z.enum(SHOW_LEVELS).optional() })
    .optional(),
});
export type ComponentPatch = z.infer<typeof componentPatch>;

export const actionInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('incident.acknowledge'), reason, incident }),
  z.object({ kind: z.literal('incident.resolve'), reason, incident, note: z.string().trim().max(4000).optional() }),
  z.object({
    kind: z.literal('incident.statusDisplay'),
    reason,
    incident,
    shown: z.boolean().optional(),
    impact: z.enum([...STATUS_IMPACTS, 'auto']).optional(),
    publicTitle: z.string().trim().max(200).optional(),
  }),
  z.object({ kind: z.literal('incident.statusUpdate'), reason, incident, text: z.string().trim().min(1).max(4000), updateStatus: z.enum(UPDATE_STATUSES).optional() }),
  z.object({
    kind: z.literal('finding.lifecycle'),
    reason,
    findings: z.array(z.string().trim().min(1)).min(1).max(ACTION_FINDINGS_MAX),
    findingAction: z.enum(FINDING_BULK_ACTIONS),
    archiveMode: z.enum(ARCHIVE_MODES).optional(),
    note: z.string().trim().max(RESOLVE_NOTE_MAX).optional(),
  }),
  z.object({
    kind: z.literal('rule.update'),
    reason,
    rule: z.string().trim().min(1).max(120),
    enabled: z.boolean().optional(),
    params: z.record(z.string(), paramValue).optional(),
    reset: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('statusPage.update'),
    reason,
    autoIncidents: z.enum(AUTO_INCIDENTS).optional(),
    components: z.array(componentPatch).max(40).optional(),
  }),
  z.object({
    kind: z.literal('resource.update'),
    reason,
    resource: z.string().trim().min(1).max(120),
    enabled: z.boolean().optional(),
    intervalSec: z.number().int().min(2).max(3600).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  }),
]);
export type ActionInput = z.infer<typeof actionInputSchema>;

export interface ActionChange {
  field: string;
  from: string;
  to: string;
}

export interface ActionPreview {
  target: string;
  changes: ActionChange[];
}

export interface ActionView {
  id: string;
  kind: ActionKind;
  status: ActionStatus;
  reason: string;
  preview: ActionPreview;
  error: string | null;
  createdAt: number;
  decidedAt: number | null;
}

const BLOCKED_KEY = /^(headers|auth|tls|password|token|key|secret|secrets|credential|credentials|apikey|api_key)$/i;

export function blockedConfigPath(patch: unknown, path: string[] = []): string | null {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return null;
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    const here = [...path, key];
    if (BLOCKED_KEY.test(key)) return here.join('.');
    const deeper = blockedConfigPath(value, here);
    if (deeper) return deeper;
  }
  return null;
}

export function mergeConfig(base: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = base && typeof base === 'object' && !Array.isArray(base) ? { ...(base as Record<string, unknown>) } : {};
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    out[key] =
      value && typeof value === 'object' && !Array.isArray(value) && current && typeof current === 'object' && !Array.isArray(current)
        ? mergeConfig(current, value as Record<string, unknown>)
        : value;
  }
  return out;
}

export function configLeaves(patch: Record<string, unknown>, path: string[] = []): string[][] {
  const out: string[][] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) out.push(...configLeaves(value as Record<string, unknown>, [...path, key]));
    else out.push([...path, key]);
  }
  return out;
}

export function valueAt(source: unknown, path: readonly string[]): unknown {
  let current: unknown = source;
  for (const key of path) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function shownValue(value: unknown): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return value === '' ? '""' : value;
  return JSON.stringify(value);
}

export function maskConfig(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskConfig);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'headers' && Array.isArray(inner)) out[key] = inner.map((header) => (header && typeof header === 'object' ? { ...(header as Record<string, unknown>), value: '•••' } : header));
    else if (/password|token|secret|apikey|api_key/i.test(key) && typeof inner === 'string' && inner) out[key] = '•••';
    else out[key] = maskConfig(inner);
  }
  return out;
}

export function actionExpired(createdAt: number, now: number): boolean {
  return now - createdAt > ACTION_TTL_MS;
}

export function actionBlocks(text: string): { text: string; blocks: string[] } {
  const blocks: string[] = [];
  const pattern = new RegExp('```' + ACTION_BLOCK + '[^\\n]*\\n([\\s\\S]*?)```', 'g');
  const stripped = text.replace(pattern, (_match, body: string) => {
    blocks.push(body.trim());
    return '';
  });
  return { text: blocks.length ? stripped.replace(/\n{3,}/g, '\n\n').trim() : text, blocks };
}

const kindList = ACTION_KINDS.join(', ');

export const CONSOLE_TOOLS = [
  {
    name: 'list_findings',
    description:
      'List the findings wizmoni raised in this project, newest first, with their rule, severity, status, resource, message, first and last time seen and the incident they belong to. Use it when the user asks about alerts, warnings or what wizmoni noticed.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: {
        status: { type: 'string', enum: ['active', 'resolved', 'archived'], description: 'active (open or acknowledged) by default.' },
        resource: { type: 'string', description: 'Only findings about this resource (name as the context shows it).' },
        limit: { type: 'integer', minimum: 1, maximum: CONSOLE_LIST_MAX, description: '20 by default.' },
      },
    },
  },
  {
    name: 'list_incidents',
    description:
      'List the incidents of this project with their number, title, severity, status, origin (auto when wizmoni opened it from findings, manual when a person did), start and end, and how the public status page shows each one (shown, impact, components). Use it whenever the user asks why something is red, whether there is an outage or what the status page shows.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: {
        status: { type: 'string', enum: ['active', 'resolved', 'all'], description: 'active by default.' },
        limit: { type: 'integer', minimum: 1, maximum: CONSOLE_LIST_MAX, description: '20 by default.' },
      },
    },
  },
  {
    name: 'get_incident',
    description: 'Read one incident by its number: its findings, its timeline (what opened it, which findings joined, resolved or are still open), its owner and its status page display.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: { incident: { type: 'integer', minimum: 1, description: 'The incident number.' } },
      required: ['incident'],
    },
  },
  {
    name: 'get_status_page',
    description:
      "Read this project's own public status page, which wizmoni serves: its settings (automatic incidents, components, the resources, checks and SLOs each component follows, each component's signal settings) and what every component shows right now and why (live signal, incidents shown on it, maintenance, availability). The status page is part of wizmoni; use this tool before answering anything about it.",
    eager_input_streaming: true,
    input_schema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'list_rules',
    description: 'List the rules that raise findings, with their default parameters and this project\'s override (enabled, parameters). Use it before proposing to change a threshold or to turn a rule off.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: {
        kind: { type: 'string', description: 'Only rules for this resource kind (api, worker, nats, endpoint, redis, postgres, clickhouse, cluster).' },
        rule: { type: 'string', description: 'Only this rule key, or keys containing this text.' },
      },
    },
  },
  {
    name: 'get_resource',
    description: "Read one resource's settings as wizmoni stores them (secrets and header values masked): its kind, configuration (for an API its health check, platform and limits), collection interval, whether it is enabled, and its live status and last error.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: { resource: { type: 'string', description: 'The resource name as the context shows it.' } },
      required: ['resource'],
    },
  },
  {
    name: 'propose_change',
    description: `Propose one change to wizmoni itself. Nothing changes when you call this: wizmoni shows the user an approval card naming what changes, and the change runs only when they apply it, with their own permissions, and is written to the audit log. Never say a change is done; say it waits for their approval. Read the current state with the other tools first. Kinds: ${kindList}. Fields per kind: incident.acknowledge (incident); incident.resolve (incident, note); incident.statusDisplay (incident, shown: whether the incident appears on the status page, impact: none | degraded | partial | major | auto, publicTitle); incident.statusUpdate (incident, text, updateStatus: investigating | identified | monitoring); finding.lifecycle (findings: finding ids, findingAction: resolve | acknowledge | archive | reopen, archiveMode: escalates | 1h | 24h | 7d, note); rule.update (rule: the rule key, enabled, params: only the parameters to change, or reset: true to go back to the defaults); statusPage.update (autoIncidents: off | CRIT | WARN | INFO, components: [{component: id or name, automatic, graceMin, recoveryMin, show: {slow, errors, down, internal: hidden | degraded | partial | major}}]); resource.update (resource: name, enabled, intervalSec, config: only the configuration fields to change, nested as get_resource shows them; headers, authentication, TLS and secrets cannot be changed this way). Always give a short reason the user will read on the card.`,
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: {
        kind: { type: 'string', enum: [...ACTION_KINDS] },
        reason: { type: 'string', description: 'Why, in one or two sentences, in the language of the conversation.' },
        incident: { type: 'integer', minimum: 1 },
        note: { type: 'string' },
        shown: { type: 'boolean' },
        impact: { type: 'string', enum: [...STATUS_IMPACTS, 'auto'] },
        publicTitle: { type: 'string' },
        text: { type: 'string' },
        updateStatus: { type: 'string', enum: [...UPDATE_STATUSES] },
        findings: { type: 'array', items: { type: 'string' }, maxItems: ACTION_FINDINGS_MAX },
        findingAction: { type: 'string', enum: [...FINDING_BULK_ACTIONS] },
        archiveMode: { type: 'string', enum: [...ARCHIVE_MODES] },
        rule: { type: 'string' },
        enabled: { type: 'boolean' },
        params: { type: 'object', additionalProperties: true },
        reset: { type: 'boolean' },
        autoIncidents: { type: 'string', enum: [...AUTO_INCIDENTS] },
        components: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              component: { type: 'string' },
              automatic: { type: 'boolean' },
              graceMin: { type: 'integer', minimum: 0, maximum: 60 },
              recoveryMin: { type: 'integer', minimum: 0, maximum: 60 },
              show: {
                type: 'object',
                properties: {
                  slow: { type: 'string', enum: [...SHOW_LEVELS] },
                  errors: { type: 'string', enum: [...SHOW_LEVELS] },
                  down: { type: 'string', enum: [...SHOW_LEVELS] },
                  internal: { type: 'string', enum: [...SHOW_LEVELS] },
                },
              },
            },
            required: ['component'],
          },
        },
        resource: { type: 'string' },
        intervalSec: { type: 'integer', minimum: 2, maximum: 3600 },
        config: { type: 'object' },
      },
      required: ['kind', 'reason'],
    },
  },
];

export const CONSOLE_INSTRUCTION = `wizmoni's own data is part of what you can work with: the findings its rules raise, the incidents it opens from them, its public status page (served by wizmoni itself at /status/<slug>, configured under Project settings → Status page), its rules and the settings of each resource. When a question is about an alert, an outage shown on the status page, a red component or a setting, look at that data first; do not assume an external status page or monitoring tool unless the context or the logs show one. A status page component turns red either from its live signals or from an incident shown on it, and an incident opened automatically keeps its severity until it is resolved, so read the incidents before blaming the system.
When you have the console tools (list_findings, list_incidents, get_incident, get_status_page, list_rules, get_resource), read what you need with them. To change anything in wizmoni, propose it with propose_change: the user sees an approval card and the change runs only when they apply it. Propose only what the user asked for or clearly needs, one change per call, and never say a change was made.
When you do not have propose_change, write each proposal as a fenced block whose language is ${ACTION_BLOCK}, holding one JSON object with the same fields as propose_change takes (kind, reason and the fields of that kind; incident numbers as numbers, finding ids from the context). wizmoni removes the block from your answer and shows it as an approval card. Kinds: ${kindList}.`;

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stableJson(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
