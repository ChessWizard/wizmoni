'use client';

import { useCallback, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import type { InstallAccess } from '@/core/onprem/access';
import type { LicenceState } from '@/core/onprem/licence';
import type { Channel, ReleaseKind, ReleaseState, SupportState } from '@/core/onprem/release';
import type { ToolPlace } from '@/core/onprem/tool';
import { placesOf, scriptPath, toolCommand } from '@/core/onprem/tool';
import type { UpgradeState } from '@/core/onprem/upgrade';
import type { InstallationView, ServerView } from '@/services/onprem/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';

export type Failure = { error: string; detail?: string };
export type Flash = { tone: 'ok' | 'info' | 'warn'; text: string } | null;

export interface Rights {
  configure: boolean;
  operate: boolean;
  products: boolean;
  productSetup: boolean;
  resources: boolean;
}

export const LICENCE_TONE: Record<LicenceState, Tone> = { waiting: 'info', active: 'ok', expiring: 'warn', expired: 'crit', replaced: 'muted', withdrawn: 'crit' };
export const SUPPORT_TONE: Record<SupportState, Tone> = { current: 'ok', supported: 'ok', ending: 'warn', ended: 'crit', unknown: 'muted' };
export const UPGRADE_TONE: Record<UpgradeState, Tone> = { planned: 'info', approved: 'accent', running: 'accent', done: 'ok', failed: 'crit', rolledback: 'warn', declined: 'warn', cancelled: 'muted', missed: 'warn' };
export const RELEASE_TONE: Record<ReleaseState, Tone> = { draft: 'muted', pilot: 'info', stable: 'ok', withdrawn: 'crit' };
export const KIND_TONE: Record<ReleaseKind, Tone> = { feature: 'accent', patch: 'muted', security: 'crit' };
export const ACCESS_ICON: Record<InstallAccess, IconName> = { connected: 'link', limited: 'package', offline: 'lock' };

export function useProblem(): (failure: Failure) => string {
  const t = useTranslator();
  return useCallback(
    ({ error, detail }) => {
      const text = t(error as MessageKey, { detail: detail ?? '' });
      return detail && text === t(error as MessageKey, { detail: '' }) ? `${text} (${detail})` : text;
    },
    [t],
  );
}

export function Problem({ failure }: { failure: Failure | null }) {
  const text = useProblem();
  return failure ? (
    <div className="error-text small break" role="alert">
      {text(failure)}
    </div>
  ) : null;
}

export function FlashNote({ flash, onClose }: { flash: Flash; onClose: () => void }) {
  const t = useTranslator();
  return (
    <div className="op-flash" role="status">
      {flash ? (
        <div className={cn('notice', flash.tone !== 'info' && flash.tone)}>
          <span className="break">{flash.text}</span>
          <button type="button" className="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function useRun() {
  const [pending, start] = useTransition();
  const [failure, setFailure] = useState<Failure | null>(null);
  const run = <T,>(work: () => Promise<T | Failure>, done?: (value: T) => void) =>
    start(async () => {
      setFailure(null);
      const outcome = await work();
      if (outcome && typeof outcome === 'object' && 'error' in outcome) setFailure(outcome as Failure);
      else done?.(outcome as T);
    });
  return { pending, failure, setFailure, run };
}

export function useConfirmed(): <T>(work: Promise<T | Failure>) => Promise<T> {
  const text = useProblem();
  return useCallback(
    async <T,>(work: Promise<T | Failure>) => {
      const outcome = await work;
      if (outcome && typeof outcome === 'object' && 'error' in outcome) throw new Error(text(outcome as Failure));
      return outcome as T;
    },
    [text],
  );
}

export function useSince(): (at: number) => string {
  const t = useTranslator();
  const format = useFormat();
  return (at) => t('delivery.ago', { time: format.ago(at) });
}

export function useWhen(): (at: number) => string {
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  return (at) => new Date(at).toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone });
}

function nameOf(header: string | null, fallback: string): string {
  const match = /filename="([^"]+)"/.exec(header ?? '');
  return match ? match[1] : fallback;
}

export async function saveFile(path: string, fallback: string): Promise<Failure | { ok: true }> {
  try {
    const response = await fetch(withBasePath(path), { cache: 'no-store' });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as Failure | null;
      return body?.error ? body : { error: 'onprem.error.download', detail: `HTTP ${response.status}` };
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = nameOf(response.headers.get('content-disposition'), fallback);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true };
  } catch (error) {
    return { error: 'onprem.error.download', detail: error instanceof Error ? error.message : String(error) };
  }
}

export function DownloadButton({ path, name, children, primary = false, disabled = false }: { path: string; name: string; children: ReactNode; primary?: boolean; disabled?: boolean }) {
  const { pending, failure, run } = useRun();
  return (
    <span className="op-download">
      <button type="button" className={cn('btn btn-sm', primary && 'btn-primary')} disabled={pending || disabled} onClick={() => run(() => saveFile(path, name))}>
        <Icon name={pending ? 'refresh' : 'download'} size={14} className={pending ? 'spin' : undefined} />
        {children}
      </button>
      <Problem failure={failure} />
    </span>
  );
}

export const commandsAt = (place: ToolPlace, lines: readonly string[]) => lines.map((words) => toolCommand(place, words)).join('\n');

export function ToolCommand({ installation, lines, servers = installation.servers }: { installation: InstallationView; lines: readonly string[]; servers?: readonly ServerView[] }) {
  const t = useTranslator();
  const places = placesOf(installation.place, servers, lines);
  return (
    <>
      {places.map((place) => (
        <div key={scriptPath(place)} className="op-command">
          {places.length > 1 ? <span className="xs muted break">{t('onprem.script.on', { servers: place.servers.join(', ') })}</span> : null}
          <CommandBlock command={commandsAt(place, lines)} />
        </div>
      ))}
    </>
  );
}

export interface Choice<T extends string> {
  value: T;
  title: ReactNode;
  about?: ReactNode;
  icon?: IconName;
  disabled?: boolean;
}

export function Choices<T extends string>({ name, label, value, options, onChange }: { name: string; label: ReactNode; value: T; options: readonly Choice<T>[]; onChange: (value: T) => void }) {
  return (
    <fieldset className="field full op-choices">
      <legend className="label">{label}</legend>
      <div className="env-options">
        {options.map((option) => (
          <label key={option.value} className={cn('env-option', value === option.value && 'is-on', option.disabled && 'is-disabled')}>
            <input type="radio" className="sr-only" name={name} checked={value === option.value} disabled={option.disabled} onChange={() => onChange(option.value)} />
            <span className="row">
              {option.icon ? <Icon name={option.icon} size={15} /> : null}
              <strong>{option.title}</strong>
            </span>
            {option.about ? <span className="xs muted">{option.about}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function LicenceChip({ state }: { state: LicenceState }) {
  const t = useTranslator();
  return <Chip tone={LICENCE_TONE[state]}>{t(`onprem.licenceState.${state}`)}</Chip>;
}

export function SupportChip({ state }: { state: SupportState }) {
  const t = useTranslator();
  return (
    <Chip tone={SUPPORT_TONE[state]} title={t(`onprem.support.${state}Hint`)}>
      {t(`onprem.support.${state}`)}
    </Chip>
  );
}

export function UpgradeChip({ state }: { state: UpgradeState }) {
  const t = useTranslator();
  return (
    <Chip tone={UPGRADE_TONE[state]} title={t(`onprem.upgradeState.${state}Hint`)}>
      {state === 'running' ? <Icon name="refresh" size={11} className="spin" /> : null}
      {t(`onprem.upgradeState.${state}`)}
    </Chip>
  );
}

export function ReleaseChip({ state }: { state: ReleaseState }) {
  const t = useTranslator();
  return (
    <Chip tone={RELEASE_TONE[state]} title={t(`products.releaseState.${state}Hint`)}>
      {t(`products.releaseState.${state}`)}
    </Chip>
  );
}

export function KindChip({ kind }: { kind: ReleaseKind }) {
  const t = useTranslator();
  return (
    <Chip tone={KIND_TONE[kind]} title={t(`products.releaseKind.${kind}Hint`)}>
      {kind === 'security' ? <Icon name="shield" size={11} /> : null}
      {t(`products.releaseKind.${kind}`)}
    </Chip>
  );
}

export function ChannelChip({ channel }: { channel: Channel }) {
  const t = useTranslator();
  return channel === 'pilot' ? (
    <Chip tone="info" title={t('onprem.channel.pilotHint')}>
      {t('onprem.channel.pilot')}
    </Chip>
  ) : null;
}

export function AccessMark({ access }: { access: InstallAccess }) {
  const t = useTranslator();
  return (
    <span className="row xs muted op-access" title={t(`onprem.access.${access}Hint`)}>
      <Icon name={ACCESS_ICON[access]} size={13} />
      {t(`onprem.access.${access}`)}
    </span>
  );
}

export function Notes({ text }: { text: string }) {
  return text ? <div className="op-notes small">{text}</div> : null;
}
