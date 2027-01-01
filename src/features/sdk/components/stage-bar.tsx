'use client';

import type { ReactNode } from 'react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PageKind } from '@/core/sdk/protocol';
import { PAGE_KINDS } from '@/core/sdk/protocol';
import type { Device, SetupContent } from '@/core/sdk/setup';
import { DEVICES } from '@/core/sdk/setup';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { usePopover } from '@/shared/ui/popover';
import { SelectBox } from '@/shared/ui/select-box';
import type { LabSession, StageView } from '../lib/session';

export type StageSettings = SetupContent['stage'];

const DEVICE_ICON: Record<Device, IconName> = { desktop: 'browser', tablet: 'tablet', phone: 'phoneScreen' };
const LARGEST_PICTURE = 12_000_000;

const readPicture = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('file'));
    reader.readAsDataURL(file);
  });

/** What stands around the part that is tried: the kind of page, the device, light or dark. */
export function StageBar({ stage, onChange, pages, onPicture, withPage = true, lead, look, children }: { stage: StageSettings; onChange: (stage: StageSettings) => void; pages: readonly string[]; onPicture?: (picture: string) => void; withPage?: boolean; lead?: ReactNode; look?: ReactNode; children?: ReactNode }) {
  const t = useTranslator();
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState(false);
  const kinds = PAGE_KINDS.filter((kind) => (pages.length ? pages.includes(kind) : kind !== 'picture') && (kind !== 'picture' || onPicture));
  const take = async (picked: File | undefined) => {
    if (!picked) return;
    if (!picked.type.startsWith('image/') || picked.size > LARGEST_PICTURE) return setProblem(true);
    setProblem(false);
    onPicture?.(await readPicture(picked));
    onChange({ ...stage, page: 'picture' });
  };
  return (
    <div className="sdk-stage-bar">
      {children}
      <div className="sdk-stage-tools">
        {lead}
        {withPage ? (
          <>
            <SelectBox
              className="select select-sm"
              value={stage.page}
              aria-label={t('sdk.stage.page')}
              onChange={(event) => {
                const page = event.target.value as PageKind;
                if (page === 'picture') file.current?.click();
                else onChange({ ...stage, page });
              }}
            >
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`sdk.page.${kind}`)}
                </option>
              ))}
            </SelectBox>
            {onPicture ? (
              <input
                ref={file}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                  void take(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            ) : null}
            <Segmented<Device>
              value={stage.device}
              onChange={(device) => onChange({ ...stage, device })}
              options={DEVICES.map((value) => ({
                value,
                label: (
                  <span className="sdk-device-name" title={t(`sdk.device.${value}`)}>
                    <Icon name={DEVICE_ICON[value]} size={14} />
                    <span className="sr-only">{t(`sdk.device.${value}`)}</span>
                  </span>
                ),
              }))}
            />
          </>
        ) : null}
        {look ?? (
          <button type="button" className="icon-btn" aria-pressed={stage.mode === 'dark'} title={t(stage.mode === 'dark' ? 'sdk.stage.light' : 'sdk.stage.dark')} aria-label={t(stage.mode === 'dark' ? 'sdk.stage.light' : 'sdk.stage.dark')} onClick={() => onChange({ ...stage, mode: stage.mode === 'dark' ? 'light' : 'dark' })}>
            <Icon name={stage.mode === 'dark' ? 'sun' : 'moon'} size={15} />
          </button>
        )}
      </div>
      {problem ? <span className="error-text xs">{t('sdk.stage.pictureProblem')}</span> : null}
    </div>
  );
}

const SCENES = ['closed', 'start', 'talk', 'team'] as const;

export function Scenes({ session, isReady }: { session: LabSession; isReady: boolean }) {
  const t = useTranslator();
  return (
    <div className="sdk-scenes" role="group" aria-label={t('sdk.scenes')}>
      {SCENES.map((scene) => (
        <button key={scene} type="button" className="btn btn-sm btn-ghost" disabled={!isReady} onClick={() => session.act('scene', scene)}>
          {t(`sdk.scene.${scene}`)}
        </button>
      ))}
    </div>
  );
}

const REFUSALS = ['rate_limited', 'daily_limit', 'session_expired', 'sign_in_required', 'bot_paused', 'too_large', 'answer_failed', 'unavailable'] as const;

type Situation = { act: string; text?: string; label: Parameters<ReturnType<typeof useTranslator>>[0]; icon: IconName; off?: boolean };

/** What can happen to a chat that one rarely sees: a lost line, a refusal, somebody of the team who writes. */
export function Situations({ session, view, isLive, isSignedIn, onSignedIn }: { session: LabSession; view: StageView; isLive: boolean; isSignedIn: boolean; onSignedIn: (value: boolean) => void }) {
  const t = useTranslator();
  const { button, pop, place, show, close } = usePopover(300, 420);
  const [isAway, setAway] = useState(false);
  const hasTalk = Boolean(view.state?.messages);
  const rows: Situation[] = [
    { act: 'reload', label: 'sdk.act.reload', icon: 'refresh' },
    { act: 'visitor', label: 'sdk.act.visitor', icon: 'users' },
    { act: 'new', label: 'sdk.act.new', icon: 'plus', off: !hasTalk },
    { act: 'person', label: 'sdk.act.person', icon: 'help', off: !hasTalk },
    { act: 'team', label: 'sdk.act.team', icon: 'reply', off: !hasTalk || isLive },
    { act: 'finish', label: 'sdk.act.finish', icon: 'check', off: !hasTalk },
  ];
  const run = (act: string, text?: string) => {
    session.act(act, text);
    close(true);
  };
  return (
    <>
      <button ref={button} type="button" className="btn btn-sm" aria-haspopup="menu" aria-expanded={place !== null} disabled={view.phase !== 'ready'} onClick={() => (place ? close() : show())}>
        <Icon name="flask" size={14} />
        {t('sdk.act.title')}
        <Icon name="down" size={12} />
      </button>
      {place
        ? createPortal(
            <div ref={pop} className="menu-pop sdk-acts" role="menu" aria-label={t('sdk.act.title')} style={place}>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={isSignedIn}
                className="menu-item"
                onClick={() => {
                  onSignedIn(!isSignedIn);
                  close(true);
                }}
              >
                <Icon name={isSignedIn ? 'logout' : 'identity'} size={14} />
                <span className="grow">{t(isSignedIn ? 'sdk.act.signOut' : 'sdk.act.signIn')}</span>
              </button>
              {rows.map(({ act, text, label, icon, off }) => (
                <button key={act} type="button" role="menuitem" className="menu-item" disabled={off} onClick={() => run(act, text)}>
                  <Icon name={icon} size={14} />
                  <span className="grow">{t(label)}</span>
                </button>
              ))}
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={isAway}
                className="menu-item"
                onClick={() => {
                  run(isAway ? 'back' : 'away');
                  setAway(!isAway);
                }}
              >
                <Icon name={isAway ? 'signal' : 'alert'} size={14} />
                <span className="grow">{t(isAway ? 'sdk.act.back' : 'sdk.act.away')}</span>
              </button>
              <span className="menu-label xs faint">{t('sdk.act.refuse')}</span>
              {REFUSALS.map((code) => (
                <button key={code} type="button" role="menuitem" className="menu-item" onClick={() => run('refuse', code)}>
                  <Icon name="stop" size={14} />
                  <span className="grow">{t(`sdk.refusal.${code}`)}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
