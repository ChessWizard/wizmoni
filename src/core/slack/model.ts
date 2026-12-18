import { z } from 'zod';
import { EFFORTS } from '@/core/claude/prompts';
import type { Effort } from '@/core/claude/prompts';
import { MODEL_PATTERN } from '@/core/claude/models';

export const SLACK_SCOPES = ['resources', 'findings', 'incidents', 'status', 'metrics', 'logs', 'automation', 'delivery', 'tests', 'jobs', 'costs', 'dashboards'] as const;
export type SlackScope = (typeof SLACK_SCOPES)[number];

export const SLACK_ACCESS = ['read', 'propose', 'apply'] as const;
export type SlackAccess = (typeof SLACK_ACCESS)[number];

export const SLACK_LANGUAGES = ['auto', 'en', 'tr'] as const;
export type SlackLanguage = (typeof SLACK_LANGUAGES)[number];

export const BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{10,250}$/;
export const APP_TOKEN = /^xapp-[A-Za-z0-9-]{10,250}$/;
const SLACK_ID = /^[A-Z0-9]{2,30}$/;

export const MAX_BOT_PROJECTS = 20;
export const MAX_BOT_CHANNELS = 100;
export const MAX_BOT_PURPOSE = 2000;

const id = z.string().trim().min(1).max(64);
const channelId = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => SLACK_ID.test(value), 'slack.error.channel');

export const slackConfigSchema = z
  .object({
    projectIds: z.array(id).min(1, 'slack.error.projects').max(MAX_BOT_PROJECTS),
    defaultProjectId: id.nullable().default(null),
    channelProjects: z.record(channelId, id).default({}),
    channels: z.array(channelId).max(MAX_BOT_CHANNELS).default([]),
    allowDms: z.boolean().default(true),
    userIds: z.array(id).max(500).default([]),
    scopes: z.array(z.enum(SLACK_SCOPES)).default([...SLACK_SCOPES]),
    access: z.enum(SLACK_ACCESS).default('propose'),
    dailyMessages: z.number().int().min(1).max(100_000).default(300),
    userDailyMessages: z.number().int().min(1).max(10_000).default(60),
    language: z.enum(SLACK_LANGUAGES).default('auto'),
    purpose: z.string().trim().max(MAX_BOT_PURPOSE, 'slack.error.purpose').default(''),
    model: z.string().trim().regex(MODEL_PATTERN, 'slack.error.model').nullable().default(null),
    effort: z.enum(EFFORTS).nullable().default(null),
  })
  .superRefine((config, context) => {
    const projects = new Set(config.projectIds);
    if (config.defaultProjectId && !projects.has(config.defaultProjectId)) context.addIssue({ code: 'custom', path: ['defaultProjectId'], message: 'slack.error.defaultProject' });
    for (const [channel, project] of Object.entries(config.channelProjects)) {
      if (!projects.has(project)) context.addIssue({ code: 'custom', path: ['channelProjects', channel], message: 'slack.error.channelProject' });
    }
  });
export type SlackConfig = z.infer<typeof slackConfigSchema>;

export const slackSecretSchema = z.object({
  botToken: z.string().trim().regex(BOT_TOKEN, 'slack.error.botToken'),
  appToken: z.string().trim().regex(APP_TOKEN, 'slack.error.appToken'),
});
export type SlackSecret = z.infer<typeof slackSecretSchema>;

export const slackFormSchema = z.object({
  name: z.string().trim().min(1, 'slack.error.name').max(80, 'slack.error.name'),
  enabled: z.boolean().default(true),
  botToken: z.string().trim().default(''),
  appToken: z.string().trim().default(''),
  config: slackConfigSchema,
});
export type SlackForm = z.input<typeof slackFormSchema>;

export const SCOPE_TOOLS: Record<SlackScope, readonly string[]> = {
  resources: ['get_resource'],
  findings: ['list_findings', 'list_rules'],
  incidents: ['list_incidents', 'get_incident'],
  status: ['get_status_page'],
  metrics: ['list_metrics', 'metric_history'],
  logs: ['search_logs'],
  automation: ['list_releases'],
  delivery: ['list_pipelines', 'list_pull_requests', 'list_deploy_checks'],
  tests: ['list_test_runs'],
  jobs: ['list_job_runs'],
  costs: ['get_costs'],
  dashboards: ['list_dashboards', 'read_dashboard'],
};

export const PROPOSE_TOOL = 'propose_change';

export interface AssistantScope {
  scopes: ReadonlySet<SlackScope>;
  propose: boolean;
  channel: 'slack';
  language: SlackLanguage;
  purpose: string;
  model: string | null;
  effort: Effort | null;
}

export function allowedTools(scope: Pick<AssistantScope, 'scopes' | 'propose'>): Set<string> {
  const names = new Set<string>();
  for (const item of scope.scopes) for (const name of SCOPE_TOOLS[item]) names.add(name);
  if (scope.propose) names.add(PROPOSE_TOOL);
  return names;
}

export function scopeOf(config: Pick<SlackConfig, 'scopes' | 'access' | 'language'> & Partial<Pick<SlackConfig, 'purpose' | 'model' | 'effort'>>): AssistantScope {
  return { scopes: new Set(config.scopes), propose: config.access !== 'read', channel: 'slack', language: config.language, purpose: config.purpose ?? '', model: config.model ?? null, effort: config.effort ?? null };
}

export const OPERATOR_SCOPES: readonly SlackScope[] = ['logs'];

export function scopeForAsker(scope: AssistantScope, canOperate: boolean): AssistantScope {
  if (canOperate) return scope;
  return { ...scope, scopes: new Set([...scope.scopes].filter((item) => !OPERATOR_SCOPES.includes(item))), propose: false };
}

export const SLACK_PRESETS = ['general', 'release', 'incidents', 'costs', 'reporter'] as const;
export type SlackPreset = (typeof SLACK_PRESETS)[number];

export const PRESET_SHAPES: Record<SlackPreset, { scopes: readonly SlackScope[]; access: SlackAccess }> = {
  general: { scopes: SLACK_SCOPES, access: 'propose' },
  release: { scopes: ['delivery', 'automation', 'tests', 'jobs', 'resources', 'incidents'], access: 'propose' },
  incidents: { scopes: ['incidents', 'findings', 'resources', 'metrics', 'logs', 'status'], access: 'propose' },
  costs: { scopes: ['costs', 'resources', 'dashboards'], access: 'read' },
  reporter: { scopes: ['dashboards', 'status', 'incidents', 'delivery', 'costs'], access: 'read' },
};

export const BOT_SCOPES = ['app_mentions:read', 'chat:write', 'im:history', 'im:read', 'im:write', 'channels:history', 'groups:history', 'users:read', 'users:read.email'] as const;
export const BOT_EVENTS = ['app_mention', 'message.im', 'message.channels', 'message.groups'] as const;

export function slackManifest(name: string, description: string): Record<string, unknown> {
  const display = name.trim().slice(0, 35) || 'wizmoni';
  return {
    display_information: { name: display, description: description.slice(0, 139) },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: display, always_online: true },
    },
    oauth_config: { scopes: { bot: [...BOT_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: [...BOT_EVENTS] },
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

export function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}
