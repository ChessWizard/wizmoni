import type { DraftField } from '@/core/bots/draft';
import type { BotPurpose, BotProvider } from '@/core/bots/model';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';

export const PROVIDER_ICON: Record<BotProvider, IconName> = { slack: 'message', whatsapp: 'phone', meet: 'video', web: 'globe' };

export const CHANNEL_STATUSES = ['connected', 'connecting', 'reconnecting', 'error', 'idle'] as const;
export type ChannelStatus = (typeof CHANNEL_STATUSES)[number];

const CHANNEL_TONE: Record<ChannelStatus, Tone> = { connected: 'ok', connecting: 'warn', reconnecting: 'warn', error: 'crit', idle: 'muted' };

export function channelStatus(value: string): ChannelStatus {
  return (CHANNEL_STATUSES as readonly string[]).includes(value) ? (value as ChannelStatus) : 'idle';
}

export function channelTone(enabled: boolean, status: string): Tone {
  return enabled ? CHANNEL_TONE[channelStatus(status)] : 'muted';
}

export const CONVERSATION_TONE: Record<string, Tone> = { open: 'info', handoff: 'warn', closed: 'muted' };

export const MEETING_TONE: Record<string, Tone> = { scheduled: 'muted', joining: 'info', waiting: 'warn', in_call: 'ok', ended: 'muted', failed: 'crit' };

export const REPORT_TONE: Record<string, Tone> = { none: 'muted', pending: 'info', ready: 'ok', failed: 'crit' };

const PERSONA_KEYS: Partial<Record<BotPurpose, MessageKey>> = {
  team: 'bots.purpose.teamPersona',
  support: 'bots.purpose.supportPersona',
  meetings: 'bots.purpose.meetingsPersona',
  reporter: 'bots.purpose.reporterPersona',
};

export function presetPersona(t: Translator, purpose: BotPurpose): string {
  const key = PERSONA_KEYS[purpose];
  return key ? t(key) : '';
}

export const FIELD_LABEL: Record<DraftField, MessageKey> = {
  name: 'bots.field.name',
  description: 'bots.field.description',
  purpose: 'bots.field.purpose',
  audience: 'bots.field.audience',
  persona: 'bots.field.persona',
  greeting: 'bots.field.greeting',
  projects: 'bots.field.projects',
  language: 'bots.field.language',
  languages: 'bots.field.languages',
  primaryLanguage: 'bots.field.primaryLanguage',
  tone: 'bots.field.tone',
  addressForm: 'bots.field.addressForm',
  emoji: 'bots.field.emoji',
  answerLength: 'bots.field.length',
  unknownPolicy: 'bots.field.unknown',
  handoffMessage: 'bots.field.handoffMessage',
  avoid: 'bots.field.avoid',
  actions: 'bots.field.actions',
  knowledge: 'bots.tab.knowledge',
};
