'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { Showing } from '@/core/sdk/protocol';
import { ALLOW, SANDBOX } from '@/core/sdk/protocol';
import type { Device } from '@/core/sdk/setup';
import { useTranslator } from '@/shared/i18n/provider';
import { useBox } from '@/shared/lib/use-box';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import type { OpenedSdk } from '../lib/load';
import { loadScripts } from '../lib/load';
import type { LabSession, StageView } from '../lib/session';

/** `desk` is where a server's work is shown: no page around it, so it may be larger. */
type Room = Device | 'desk' | 'hand' | 'bench';

const NARROW = 600;
const SMALLEST: Partial<Record<Room, number>> = { desk: 360, hand: 360, bench: 400 };
const SIZES: Record<Room, { width: number; height: number }> = { desktop: { width: 1180, height: 0 }, desk: { width: 860, height: 0 }, hand: { width: 860, height: 0 }, bench: { width: 980, height: 0 }, tablet: { width: 820, height: 1080 }, phone: { width: 390, height: 780 } };

function sizeOf(device: Room, box: { width: number; height: number }): { width: number; height: number; scale: number } {
  const wanted = SIZES[device];
  if (!box.width || !box.height) return { ...wanted, scale: 1 };
  if (!wanted.height) {
    const scale = Math.min(1, box.width / ((box.width < NARROW ? SMALLEST[device] : undefined) ?? wanted.width));
    return { width: Math.round(box.width / scale), height: Math.round(box.height / scale), scale };
  }
  return { ...wanted, scale: Math.min(1, box.width / wanted.width, box.height / wanted.height) };
}

/** The page a version of the SDK runs on, as large as the chosen device and scaled to the room there is. */
export function LabFrame({ sdk, session, view, showing, device, label, children }: { sdk: OpenedSdk; session: LabSession; view: StageView; showing: Showing | null; device: Room; label: string; children?: ReactNode }) {
  const t = useTranslator();
  const [pane, box] = useBox();
  const frame = useRef<HTMLIFrameElement>(null);
  const [round, setRound] = useState(0);
  const mode = showing?.page.mode ?? 'light';
  const { width, height, scale } = sizeOf(device, box);
  const fills = !SIZES[device].height;

  useEffect(() => {
    if (showing) session.show(showing);
  }, [session, showing]);

  useEffect(() => (frame.current ? session.attach(frame.current, () => loadScripts(sdk)) : undefined), [session, sdk, round]);

  return (
    <div className={cn('sdk-stage', `is-${device}`)}>
      <div ref={pane} className="sdk-stage-room">
        <div className="sdk-device" style={{ width: width * scale, height: fills ? '100%' : height * scale }}>
          <iframe ref={frame} title={label} sandbox={SANDBOX} allow={ALLOW} referrerPolicy="no-referrer" style={{ width, height: fills ? `${100 / scale}%` : height, transform: `scale(${scale})`, colorScheme: mode }} />
        </div>
      </div>
      {view.phase === 'starting' ? (
        <div className="sdk-stage-over" role="status">
          <Icon name="refresh" size={18} className="spin" />
          <span className="small">{t('sdk.stage.starting', { version: sdk.choice.version })}</span>
        </div>
      ) : null}
      {view.phase === 'failed' ? (
        <div className="sdk-stage-over">
          <Notice tone="crit">
            <div className="stack">
              <span>{t(`sdk.stage.${view.problem ?? 'broken'}`)}</span>
              {view.detail ? <code className="xs break">{view.detail}</code> : null}
              <button type="button" className="btn btn-sm" onClick={() => setRound((count) => count + 1)}>
                <Icon name="refresh" size={14} />
                {t('sdk.again')}
              </button>
            </div>
          </Notice>
        </div>
      ) : null}
      {children}
    </div>
  );
}
