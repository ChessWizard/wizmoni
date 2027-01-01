'use client';

import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/shared/lib/cn';

const GAP = 6;
const EDGE = 8;
const FIELDS = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';

export interface PopPlace {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

function placeOf(button: HTMLElement, width: number, room: number): PopPlace {
  const rect = button.getBoundingClientRect();
  const wide = Math.min(width, window.innerWidth - EDGE * 2);
  const left = Math.min(Math.max(EDGE, rect.right - wide), window.innerWidth - wide - EDGE);
  const below = window.innerHeight - rect.bottom - GAP - EDGE;
  const above = rect.top - GAP - EDGE;
  return below < room && above > below ? { left, width: wide, maxHeight: above, bottom: window.innerHeight - rect.top + GAP } : { left, width: wide, maxHeight: below, top: rect.bottom + GAP };
}

export interface PopoverHandle {
  button: RefObject<HTMLButtonElement | null>;
  pop: RefObject<HTMLDivElement | null>;
  place: PopPlace | null;
  show: () => void;
  close: (refocus?: boolean) => void;
}

/** Something that opens beside its button above everything else: it follows the button, and Esc or a press elsewhere closes it. */
export function usePopover(width: number, room = 260): PopoverHandle {
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<PopPlace | null>(null);
  const open = place !== null;

  const show = useCallback(() => {
    if (button.current) setPlace(placeOf(button.current, width, room));
  }, [width, room]);

  const close = useCallback((refocus = false) => {
    setPlace(null);
    if (refocus) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const follow = (event: Event) => {
      if (!(event.target instanceof Node && pop.current?.contains(event.target))) show();
    };
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
    };
  }, [open, show]);

  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>(FIELDS)?.focus();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!pop.current?.contains(target) && !button.current?.contains(target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      close(true);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close]);

  return { button, pop, place, show, close };
}

function stayInside(event: ReactKeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'Tab') return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FIELDS)];
  const edge = event.shiftKey ? items[0] : items.at(-1);
  if (!items.length || document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
}

export function Popover({ label, className, buttonClassName, width = 320, trigger, children }: { label: string; className?: string; buttonClassName?: string; width?: number; trigger: ReactNode; children: (close: () => void) => ReactNode }) {
  const { button, pop, place, show, close } = usePopover(width, 300);
  return (
    <>
      <button ref={button} type="button" className={buttonClassName ?? 'btn btn-sm'} aria-haspopup="dialog" aria-expanded={place !== null} title={label} aria-label={label} onClick={() => (place ? close() : show())}>
        {trigger}
      </button>
      {place
        ? createPortal(
            <div ref={pop} className={cn('panel-pop', className)} role="dialog" aria-label={label} style={place} onKeyDown={stayInside}>
              {children(() => close(true))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
