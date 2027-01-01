import { z } from 'zod';

export const BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{10,250}$/;
export const APP_TOKEN = /^xapp-[A-Za-z0-9-]{10,250}$/;
const SLACK_ID = /^[A-Z0-9]{2,30}$/;

export const MAX_BOT_CHANNELS = 100;

export const SLACK_ASKERS = ['members', 'anyone'] as const;
export type SlackAskers = (typeof SLACK_ASKERS)[number];

const id = z.string().trim().min(1).max(64);
const channelId = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => SLACK_ID.test(value), 'slack.error.channel');

export const slackSettingsSchema = z.object({
  channels: z.array(channelId).max(MAX_BOT_CHANNELS).default([]),
  allowDms: z.boolean().default(true),
  askers: z.enum(SLACK_ASKERS).default('members'),
  userIds: z.array(id).max(500).default([]),
  defaultProjectId: id.nullable().default(null),
  channelProjects: z.record(channelId, id).default({}),
  ticketRoom: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .refine((value) => value === '' || SLACK_ID.test(value), 'slack.error.channel')
    .default(''),
});
export type SlackSettings = z.infer<typeof slackSettingsSchema>;
export type SlackSettingsInput = z.input<typeof slackSettingsSchema>;

export const slackStoredSchema = slackSettingsSchema.extend({
  teamId: z.string().default(''),
  teamName: z.string().default(''),
  botUserId: z.string().default(''),
});
export type SlackStored = z.infer<typeof slackStoredSchema>;

export const slackSecretSchema = z.object({
  botToken: z.string().trim().regex(BOT_TOKEN, 'slack.error.botToken'),
  appToken: z.string().trim().regex(APP_TOKEN, 'slack.error.appToken'),
});
export type SlackSecret = z.infer<typeof slackSecretSchema>;

export function slackSettingsProblem(settings: Pick<SlackSettings, 'defaultProjectId' | 'channelProjects'>, granted: ReadonlySet<string>): string | null {
  if (settings.defaultProjectId && !granted.has(settings.defaultProjectId)) return 'slack.error.defaultProject';
  if (Object.values(settings.channelProjects).some((project) => !granted.has(project))) return 'slack.error.channelProject';
  return null;
}

export const SLACK_BOT_SCOPES = ['app_mentions:read', 'chat:write', 'im:history', 'im:read', 'im:write', 'channels:history', 'groups:history', 'users:read', 'users:read.email', 'files:read'] as const;
export const SLACK_BOT_EVENTS = ['app_mention', 'message.im', 'message.channels', 'message.groups'] as const;

export function slackManifest(name: string, description: string): Record<string, unknown> {
  const display = name.trim().slice(0, 35) || 'Assistant';
  return {
    display_information: { name: display, description: description.slice(0, 139) },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: display, always_online: true },
    },
    oauth_config: { scopes: { bot: [...SLACK_BOT_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: [...SLACK_BOT_EVENTS] },
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}
