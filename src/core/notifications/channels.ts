import { z } from 'zod';
import type { Severity } from '../rules/types';
import type { NotificationKind } from './types';
import { tellsEnd } from './types';

export const CHANNEL_KINDS = ['slack', 'webhook', 'pagerduty', 'opsgenie', 'email'] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

const httpsUrl = z
  .string()
  .trim()
  .url()
  .refine((url) => url.startsWith('https://'), 'https only');

const httpUrl = z
  .string()
  .trim()
  .url()
  .refine((url) => /^https?:\/\//.test(url), 'http or https');

export const channelConfigSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('slack'), url: httpsUrl }),
  z.object({
    kind: z.literal('webhook'),
    url: httpUrl,
    signingSecret: z.string().max(200).default(''),
    headers: z
      .array(z.object({ name: z.string().trim().regex(/^[A-Za-z0-9-]{1,64}$/), value: z.string().max(2000) }))
      .max(10)
      .default([]),
  }),
  z.object({ kind: z.literal('pagerduty'), routingKey: z.string().trim().regex(/^[A-Za-z0-9]{32}$/, 'A 32-character integration key') }),
  z.object({ kind: z.literal('opsgenie'), apiKey: z.string().trim().min(10).max(200), region: z.enum(['us', 'eu']).default('us') }),
  z.object({ kind: z.literal('email'), to: z.array(z.email()).min(1).max(20) }),
]);
export type ChannelConfig = z.infer<typeof channelConfigSchema>;
export type ChannelConfigInput = z.input<typeof channelConfigSchema>;

export function isChannelKind(value: string): value is ChannelKind {
  return (CHANNEL_KINDS as readonly string[]).includes(value);
}

export function readChannelConfig(kind: string, plain: string | null): ChannelConfig | null {
  if (!plain) return null;
  if (kind === 'slack' && plain.startsWith('https://')) return { kind: 'slack', url: plain };
  try {
    const parsed = channelConfigSchema.safeParse(JSON.parse(plain));
    return parsed.success && parsed.data.kind === kind ? parsed.data : null;
  } catch {
    return null;
  }
}

export function channelSecretOf(config: ChannelConfig): string {
  return config.kind === 'slack' ? config.url : JSON.stringify(config);
}

export function channelTarget(config: ChannelConfig): string {
  switch (config.kind) {
    case 'slack':
    case 'webhook':
      return config.url.replace(/^https?:\/\//, '').split('/')[0];
    case 'pagerduty':
      return `…${config.routingKey.slice(-4)}`;
    case 'opsgenie':
      return `${config.region.toUpperCase()} · …${config.apiKey.slice(-4)}`;
    case 'email':
      return config.to.join(', ');
  }
}

export type PagingAction = 'trigger' | 'acknowledge' | 'resolve';

const TRIGGERS = new Set<NotificationKind>(['finding.opened', 'finding.escalated', 'incident.opened', 'incident.escalated', 'incident.reopened', 'incident.page', 'backup.failed', 'backup.overdue', 'flow.failed', 'blocking.failed', 'channel.test']);

export function pagingAction(kind: NotificationKind): PagingAction | null {
  if (TRIGGERS.has(kind)) return 'trigger';
  if (kind === 'incident.acknowledged') return 'acknowledge';
  if (tellsEnd(kind)) return 'resolve';
  return null;
}

export function pagerDutySeverity(severity: Severity): 'critical' | 'warning' | 'info' {
  return severity === 'CRIT' ? 'critical' : severity === 'WARN' ? 'warning' : 'info';
}

export function opsgeniePriority(severity: Severity): 'P1' | 'P3' | 'P5' {
  return severity === 'CRIT' ? 'P1' : severity === 'WARN' ? 'P3' : 'P5';
}

export function alertKey(input: { incidentId?: string | null; findingId?: string | null; notificationId: string; kind: NotificationKind; alert?: string | null }): string {
  if (input.alert) return `wizmoni-${input.alert}`;
  if (input.incidentId && (input.kind.startsWith('incident.') || !input.findingId)) return `wizmoni-incident-${input.incidentId}`;
  if (input.findingId) return `wizmoni-finding-${input.findingId}`;
  return `wizmoni-${input.kind}-${input.notificationId}`;
}

export const CHANNEL_LABEL: Record<ChannelKind, string> = { slack: 'Slack', webhook: 'Webhook', pagerduty: 'PagerDuty', opsgenie: 'Opsgenie', email: 'Email' };

export type ChannelEditView =
  | { kind: 'slack'; url: string }
  | { kind: 'webhook'; url: string; hasSigningSecret: boolean; headers: { name: string; hasValue: boolean }[] }
  | { kind: 'pagerduty'; hint: string }
  | { kind: 'opsgenie'; region: 'us' | 'eu'; hint: string }
  | { kind: 'email'; to: string[] };

export function channelEditView(config: ChannelConfig): ChannelEditView {
  switch (config.kind) {
    case 'slack':
      return { kind: 'slack', url: config.url };
    case 'webhook':
      return { kind: 'webhook', url: config.url, hasSigningSecret: Boolean(config.signingSecret), headers: config.headers.map((header) => ({ name: header.name, hasValue: Boolean(header.value) })) };
    case 'pagerduty':
      return { kind: 'pagerduty', hint: `…${config.routingKey.slice(-4)}` };
    case 'opsgenie':
      return { kind: 'opsgenie', region: config.region, hint: `…${config.apiKey.slice(-4)}` };
    case 'email':
      return { kind: 'email', to: config.to };
  }
}

export const channelDraftSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('slack'), url: z.string().trim() }),
  z.object({
    kind: z.literal('webhook'),
    url: z.string().trim(),
    signingSecret: z.string().max(200).nullable(),
    headers: z.array(z.object({ name: z.string().trim(), value: z.string().max(2000) })).max(10),
  }),
  z.object({ kind: z.literal('pagerduty'), routingKey: z.string().trim().nullable() }),
  z.object({ kind: z.literal('opsgenie'), apiKey: z.string().trim().nullable(), region: z.enum(['us', 'eu']) }),
  z.object({ kind: z.literal('email'), to: z.array(z.string().trim()).max(20) }),
]);
export type ChannelDraft = z.infer<typeof channelDraftSchema>;

export function mergeChannelDraft(draft: ChannelDraft, previous: ChannelConfig | null): ChannelConfigInput {
  const same = previous && previous.kind === draft.kind ? previous : null;
  switch (draft.kind) {
    case 'slack':
      return { kind: 'slack', url: draft.url };
    case 'webhook': {
      const old = same?.kind === 'webhook' ? same : null;
      return {
        kind: 'webhook',
        url: draft.url,
        signingSecret: draft.signingSecret === null ? (old?.signingSecret ?? '') : draft.signingSecret,
        headers: draft.headers
          .filter((header) => header.name)
          .map((header) => ({ name: header.name, value: header.value || (old?.headers.find((item) => item.name.toLowerCase() === header.name.toLowerCase())?.value ?? '') })),
      };
    }
    case 'pagerduty':
      return { kind: 'pagerduty', routingKey: draft.routingKey || (same?.kind === 'pagerduty' ? same.routingKey : '') };
    case 'opsgenie':
      return { kind: 'opsgenie', apiKey: draft.apiKey || (same?.kind === 'opsgenie' ? same.apiKey : ''), region: draft.region };
    case 'email':
      return { kind: 'email', to: [...new Set(draft.to.filter(Boolean))] };
  }
}
