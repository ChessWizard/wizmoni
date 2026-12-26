'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';

const BUBBLE_WIDTH = 300;
const MARGIN = 8;

interface Place {
  left: number;
  top: number | null;
  bottom: number | null;
}

export function HelpTip({ children, label, icon = 'info' }: { children: ReactNode; label: string; icon?: 'info' | 'help' }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [pinned, setPinned] = useState(false);

  const open = useCallback(() => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    const left = Math.max(MARGIN, Math.min(window.innerWidth - BUBBLE_WIDTH - MARGIN, box.left + box.width / 2 - BUBBLE_WIDTH / 2));
    const below = window.innerHeight - box.bottom > 180;
    setPlace({ left, top: below ? box.bottom + 6 : null, bottom: below ? null : window.innerHeight - box.top + 6 });
  }, []);

  const close = useCallback(() => {
    setPlace(null);
    setPinned(false);
  }, []);

  useEffect(() => {
    if (!place) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    const onScroll = () => close();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [place, close]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="help-tip"
        aria-label={label}
        aria-describedby={place ? id : undefined}
        aria-expanded={Boolean(place)}
        onMouseEnter={open}
        onMouseLeave={() => {
          if (!pinned) close();
        }}
        onFocus={open}
        onBlur={close}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (pinned) close();
          else {
            open();
            setPinned(true);
          }
        }}
      >
        <Icon name={icon} size={13} />
      </button>
      {place && typeof document !== 'undefined'
        ? createPortal(
            <div role="tooltip" id={id} className="help-tip-bubble" style={{ left: place.left, width: BUBBLE_WIDTH, ...(place.top === null ? {} : { top: place.top }), ...(place.bottom === null ? {} : { bottom: place.bottom }) }}>
              {children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export function FieldLabel({ htmlFor, children, help, helpLabel }: { htmlFor?: string; children: ReactNode; help?: ReactNode; helpLabel: string }) {
  return (
    <div className="field-label">
      <label htmlFor={htmlFor}>{children}</label>
      {help ? <HelpTip label={helpLabel}>{help}</HelpTip> : null}
    </div>
  );
}
