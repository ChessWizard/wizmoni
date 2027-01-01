'use client';

import type { KeyboardEvent, PointerEvent } from 'react';
import { useRef } from 'react';
import { readPlace, writePlace } from '@/core/sdk/settings';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';

interface Spot {
  left: number;
  top: number;
}

const DOT = 22;
const EDGE = 8;
const STEP = 1;
const LEAP = 10;
const KEYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const share = (value: number) => Math.min(100, Math.max(0, value));

export const cornerSpot = (corner: string): Spot => ({ left: corner.includes('left') ? 0 : 100, top: corner.includes('top') ? 0 : 100 });

export interface Placing {
  isOn: boolean;
  toggle: () => void;
}

export function PlaceInput({ id, label, value, usual, corner, placing, onChange }: { id: string; label: string; value: string; usual?: string; corner: string; placing?: Placing | null; onChange: (value: string) => void }) {
  const t = useTranslator();
  const page = useRef<HTMLDivElement>(null);
  const own = readPlace(value);
  const spot = own ?? readPlace(usual) ?? cornerSpot(corner);
  const put = (next: Spot) => onChange(writePlace({ left: share(next.left), top: share(next.top) }));

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = page.current?.getBoundingClientRect();
    if (!box) return;
    const room = (size: number) => size - DOT - 2 * EDGE;
    put({ left: ((event.clientX - box.left - EDGE - DOT / 2) / room(box.width)) * 100, top: ((event.clientY - box.top - EDGE - DOT / 2) / room(box.height)) * 100 });
  };
  const step = (event: KeyboardEvent) => {
    const way = KEYS[event.key];
    if (!way) return;
    event.preventDefault();
    const far = event.shiftKey ? LEAP : STEP;
    put({ left: Math.round(spot.left) + way[0] * far, top: Math.round(spot.top) + way[1] * far });
  };
  const field = (name: keyof Spot, text: string) => (
    <label className="sdk-place-number">
      <span className="xs muted">{text}</span>
      <input id={name === 'left' ? id : undefined} className="input" type="number" min={0} max={100} step={1} value={own ? own[name] : ''} placeholder={String(Math.round(spot[name]))} aria-label={`${label}: ${text}`} onChange={(event) => event.target.value !== '' && put({ ...spot, [name]: Number(event.target.value) })} />
      <span className="xs muted">%</span>
    </label>
  );

  return (
    <div className="sdk-place">
      <div
        ref={page}
        className="sdk-place-page"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          follow(event);
        }}
        onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && follow(event)}
      >
        <i />
        <i />
        <i />
        <button
          type="button"
          className={cn('sdk-place-dot', !own && 'is-usual')}
          style={{ left: `calc(${EDGE}px + (100% - ${DOT + 2 * EDGE}px) * ${spot.left / 100})`, top: `calc(${EDGE}px + (100% - ${DOT + 2 * EDGE}px) * ${spot.top / 100})` }}
          title={t('sdk.place.drag')}
          aria-label={`${label}: ${t('sdk.place.now', { left: Math.round(spot.left), top: Math.round(spot.top) })}. ${t('sdk.place.keys')}`}
          onKeyDown={step}
        />
      </div>
      <div className="sdk-place-side">
        {field('left', t('sdk.place.left'))}
        {field('top', t('sdk.place.top'))}
      </div>
      {placing ? (
        <button type="button" className={cn('btn btn-sm', placing.isOn && 'btn-primary')} aria-pressed={placing.isOn} onClick={placing.toggle}>
          <Icon name={placing.isOn ? 'check' : 'grip'} size={13} />
          {t(placing.isOn ? 'sdk.place.done' : 'sdk.place.inPreview')}
        </button>
      ) : null}
    </div>
  );
}
