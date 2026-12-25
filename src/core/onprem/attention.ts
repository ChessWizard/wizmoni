import type { InstallAccess } from './access';
import { ACCESS_TRAITS } from './access';
import { daysSince, daysUntil } from './dates';
import type { LicenceState } from './licence';
import type { Offer, SupportState } from './release';

export const SILENT_AFTER_MS = 24 * 3_600_000;

export const ATTENTION_KEYS = [
  'noServer',
  'noLicence',
  'licenceWithdrawn',
  'licenceWaiting',
  'licenceExpired',
  'licenceExpiring',
  'updatesEnded',
  'updatesEnding',
  'licenceNotInstalled',
  'versionUnknown',
  'versionsDiffer',
  'versionWithdrawn',
  'security',
  'newVersion',
  'unsupported',
  'supportEnding',
  'silent',
  'unhealthy',
  'noAnswer',
  'tooManyServers',
  'machineChanged',
  'machineNotCovered',
  'remoteConfirm',
  'remoteAway',
  'approval',
  'upgradeFailed',
] as const;
export type AttentionKey = (typeof ATTENTION_KEYS)[number];
export type AttentionTone = 'crit' | 'warn' | 'info';
export type AttentionTab = 'licence' | 'upgrades' | 'servers' | 'remote';

export interface Attention {
  key: AttentionKey;
  tone: AttentionTone;
  tab: AttentionTab;
  params: Record<string, string | number>;
}

export interface AttentionServer {
  name: string;
  connected: boolean;
  lastSeenAt: number | null;
  version: string | null;
  licence: string | null;
  machine: string | null;
  machineChanged: boolean;
  troubled: number;
  answers: boolean | null;
  remote: 'waiting' | 'away' | null;
}

export interface AttentionInput {
  access: InstallAccess;
  version: string | null;
  withdrawn: boolean;
  support: SupportState;
  offer: Offer;
  licence: { serial: string; state: LicenceState; startsAt: number; expiresAt: number | null; updatesUntil: number | null; servers: number | null; machines: readonly string[] } | null;
  withdrawnLicence: string | null;
  servers: readonly AttentionServer[];
  approval: { version: string } | null;
  failed: { version: string; state: 'failed' | 'rolledback' } | null;
}

const TONES: Record<AttentionTone, number> = { crit: 0, warn: 1, info: 2 };

export function attentionOf(input: AttentionInput, now: number): Attention[] {
  const out: Attention[] = [];
  const add = (key: AttentionKey, tone: AttentionTone, tab: AttentionTab, params: Attention['params'] = {}) => out.push({ key, tone, tab, params });
  const traits = ACCESS_TRAITS[input.access];
  const { licence, offer, servers } = input;
  const connected = servers.filter((server) => server.connected);

  if (input.failed) add('upgradeFailed', input.failed.state === 'failed' ? 'crit' : 'warn', 'upgrades', { version: input.failed.version });
  if (traits.reports ? !connected.length : !servers.length) add('noServer', 'info', 'servers');

  if (!licence && input.withdrawnLicence) add('licenceWithdrawn', 'warn', 'licence', { serial: input.withdrawnLicence });
  else if (!licence) add('noLicence', 'warn', 'licence');
  else if (licence.state === 'waiting') add('licenceWaiting', 'info', 'licence', { days: daysUntil(licence.startsAt, now) });
  else if (licence.state === 'expired') add('licenceExpired', 'crit', 'licence', { days: daysSince(licence.expiresAt ?? now, now) });
  else if (licence.state === 'expiring') add('licenceExpiring', daysUntil(licence.expiresAt ?? now, now) <= 7 ? 'crit' : 'warn', 'licence', { days: daysUntil(licence.expiresAt ?? now, now) });
  if (licence && (licence.state === 'active' || licence.state === 'expiring') && licence.updatesUntil !== null && licence.updatesUntil !== licence.expiresAt) {
    const left = daysUntil(licence.updatesUntil, now);
    if (now > licence.updatesUntil) add('updatesEnded', 'warn', 'licence');
    else if (left <= 30) add('updatesEnding', 'info', 'licence', { days: left });
  }
  if (licence && licence.state !== 'withdrawn' && licence.state !== 'replaced') {
    const missing = connected.filter((server) => server.licence !== licence.serial);
    if (missing.length) add('licenceNotInstalled', 'info', 'servers', { servers: missing.map((server) => server.name).join(', ') });
    if (licence.servers !== null && servers.length > licence.servers) add('tooManyServers', 'warn', 'servers', { count: servers.length, limit: licence.servers });
    const outside = licence.machines.length ? servers.filter((server) => server.machine && !licence.machines.includes(server.machine)) : [];
    if (outside.length) add('machineNotCovered', 'warn', 'licence', { servers: outside.map((server) => server.name).join(', ') });
  }

  if (!input.version && servers.some((server) => server.version === null)) add('versionUnknown', 'info', 'servers');
  if (new Set(servers.flatMap((server) => (server.version ? [server.version] : []))).size > 1) add('versionsDiffer', 'warn', 'servers');
  if (input.withdrawn && input.version) add('versionWithdrawn', 'warn', 'upgrades', { version: input.version });
  if (offer.security) add('security', 'crit', 'upgrades', { version: offer.security });
  else if (offer.next && input.version) add('newVersion', 'info', 'upgrades', { version: offer.target ?? offer.next });
  if (input.support === 'ended' && input.version) add('unsupported', 'warn', 'upgrades', { version: input.version });
  if (input.support === 'ending' && input.version) add('supportEnding', 'info', 'upgrades', { version: input.version });

  const silent = connected.filter((server) => server.lastSeenAt !== null && now - server.lastSeenAt > SILENT_AFTER_MS);
  if (silent.length) add('silent', 'warn', 'servers', { servers: silent.map((server) => server.name).join(', ') });
  const sick = connected.filter((server) => server.troubled > 0);
  if (sick.length) add('unhealthy', 'warn', 'servers', { servers: sick.map((server) => server.name).join(', '), count: sick.reduce((sum, server) => sum + server.troubled, 0) });
  const mute = connected.filter((server) => server.answers === false && !server.troubled);
  if (mute.length) add('noAnswer', 'warn', 'servers', { servers: mute.map((server) => server.name).join(', ') });
  const moved = servers.filter((server) => server.machineChanged);
  if (moved.length) add('machineChanged', 'warn', 'servers', { servers: moved.map((server) => server.name).join(', ') });
  const waiting = servers.filter((server) => server.remote === 'waiting');
  if (waiting.length) add('remoteConfirm', 'warn', 'remote', { servers: waiting.map((server) => server.name).join(', ') });
  const away = servers.filter((server) => server.remote === 'away');
  if (away.length) add('remoteAway', 'warn', 'remote', { servers: away.map((server) => server.name).join(', ') });
  if (input.approval) add('approval', 'info', 'upgrades', { version: input.approval.version });

  return out.map((item, index) => ({ item, index })).sort((a, b) => TONES[a.item.tone] - TONES[b.item.tone] || a.index - b.index).map(({ item }) => item);
}
