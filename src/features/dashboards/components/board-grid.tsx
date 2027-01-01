'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { Direction } from '@/core/dashboards/layout';
import { columnNear, moveInOrder, moveStep, moveTo, resizeTo, rowsOf } from '@/core/dashboards/layout';
import type { PlacedWidget, Widget } from '@/core/dashboards/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { GAP_PX, ROW_PX, cellOf, rowsHeight } from './cells';
import { KIND_ICON } from './kind-gallery';

const LIFT_PX = 5;
const EDGE_PX = 84;
const EDGE_SPEED = 16;
const OVERHANG_PX = 24;
const SMALLEST_PX = 90;
const MOTION = 'board-motion';
const MOTION_MS = 200;
const ONE_COLUMN = '(max-width: 860px)';
const STEPS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

type Hold = 'move' | 'resize';

interface Drag {
  id: string;
  hold: Hold;
  places: PlacedWidget[];
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), value));

function boxIn(home: DOMRect, frame: HTMLElement): Box {
  const box = frame.getBoundingClientRect();
  return { left: box.left - home.left, top: box.top - home.top, width: box.width, height: box.height };
}

function framesOf(grid: HTMLElement): HTMLElement[] {
  return [...grid.querySelectorAll<HTMLElement>('[data-widget-id]')];
}

function calm(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The widgets of a board on their cells. While editing they are dragged by their header, resized at their corner, or both with the arrow keys. */
export function BoardGrid({
  widgets,
  editing,
  fresh,
  full,
  titleOf,
  content,
  onChange,
  onEdit,
  onDuplicate,
  onRemove,
}: {
  widgets: PlacedWidget[];
  editing: boolean;
  fresh: readonly string[];
  full: boolean;
  titleOf: (widget: Widget) => string;
  content: (widget: PlacedWidget) => ReactNode;
  onChange: (widgets: PlacedWidget[]) => void;
  onEdit: (widget: PlacedWidget) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const t = useTranslator();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announced, setAnnounced] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);
  const release = useRef<(() => void) | null>(null);
  const before = useRef<Map<string, Box> | null>(null);
  const landed = useRef<string | null>(null);
  const focus = useRef<{ id: string; part: string } | null>(null);
  const bodies = useMemo(() => new Map(widgets.map((widget) => [widget.id, content(widget)])), [widgets, content]);
  const places = drag ? new Map(drag.places.map((place) => [place.id, place])) : null;
  const slot = drag ? places?.get(drag.id) : undefined;

  const remember = () => {
    const grid = gridRef.current;
    if (!grid) return;
    const home = grid.getBoundingClientRect();
    before.current = new Map(framesOf(grid).map((frame) => [frame.dataset.widgetId ?? '', boxIn(home, frame)]));
  };

  const announce = (list: readonly PlacedWidget[], id: string) => {
    const place = list.find((item) => item.id === id);
    if (place) setAnnounced(t('dashboards.a11y.placed', { title: titleOf(place), row: place.row + 1, col: place.col + 1, w: place.w, h: place.h }));
  };

  useEffect(() => () => release.current?.(), []);

  useEffect(() => {
    const first = fresh[0];
    if (!first) return;
    const frame = gridRef.current?.querySelector<HTMLElement>(`[data-widget-id="${first}"]`);
    frame?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  }, [fresh]);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    const old = before.current;
    const dropped = landed.current;
    before.current = null;
    landed.current = null;
    if (!grid) return;
    if (focus.current) {
      grid.querySelector<HTMLElement>(`[data-widget-id="${focus.current.id}"] ${focus.current.part}`)?.focus();
      focus.current = null;
    }
    if (!old || calm()) return;
    const home = grid.getBoundingClientRect();
    for (const frame of framesOf(grid)) {
      const id = frame.dataset.widgetId ?? '';
      const was = old.get(id);
      if (!was || id === drag?.id) continue;
      for (const animation of frame.getAnimations()) if (animation.id === MOTION) animation.cancel();
      const now = boxIn(home, frame);
      const left = was.left - now.left;
      const top = was.top - now.top;
      const sized = id === dropped && (Math.abs(was.width - now.width) > 1 || Math.abs(was.height - now.height) > 1);
      if (Math.abs(left) < 1 && Math.abs(top) < 1 && !sized) continue;
      const above = id === dropped ? { zIndex: 5 } : {};
      const size = (box: Box) => (sized ? { width: `${box.width}px`, height: `${box.height}px` } : {});
      frame.animate(
        [
          { transform: `translate(${left}px, ${top}px)`, ...size(was), ...above },
          { transform: 'none', ...size(now), ...above },
        ],
        { duration: MOTION_MS, easing: 'cubic-bezier(.2, .7, .2, 1)', id: MOTION },
      );
    }
  }, [widgets, drag]);

  const hold = (event: ReactPointerEvent<HTMLElement>, from: PlacedWidget, how: Hold) => {
    const grid = gridRef.current;
    const frame = event.currentTarget.closest<HTMLElement>('[data-widget-id]');
    if (!grid || !frame || release.current || event.button !== 0 || !event.isPrimary || window.matchMedia(ONE_COLUMN).matches) return;
    const list = widgets;
    const pointer = event.pointerId;
    const start = { x: event.clientX, y: event.clientY, scroll: window.scrollY };
    const hand = { x: event.clientX, y: event.clientY };
    let home: { box: Box; width: number; column: number } | null = null;
    let next = list;
    let cell = '';
    let raf = 0;

    const show = (places: PlacedWidget[]) => {
      if (places === next) return;
      remember();
      next = places;
      setDrag({ id: from.id, hold: how, places });
    };

    const follow = () => {
      if (!home) return;
      const { box, width, column } = home;
      const x = hand.x - start.x;
      const y = hand.y - start.y + window.scrollY - start.scroll;
      const floor = grid.offsetHeight;
      if (how === 'move') {
        frame.style.transform = `translate3d(${between(x, -box.left - OVERHANG_PX, width - box.left - box.width + OVERHANG_PX)}px, ${between(y, -box.top - OVERHANG_PX, floor - box.top - box.height)}px, 0)`;
        const col = columnNear(list, from.id, from.col + x / column);
        const row = Math.max(0, Math.round(from.row + y / (ROW_PX + GAP_PX)));
        if (cell === `${col}:${row}`) return;
        cell = `${col}:${row}`;
        show(moveTo(list, from.id, col, row));
        return;
      }
      frame.style.width = `${between(box.width + x, SMALLEST_PX, width - box.left)}px`;
      frame.style.height = `${between(box.height + y, SMALLEST_PX, floor - box.top)}px`;
      const w = Math.min(Math.round(from.w + x / column), 12 - from.col);
      const h = Math.round(from.h + y / (ROW_PX + GAP_PX));
      if (cell === `${w}:${h}`) return;
      cell = `${w}:${h}`;
      show(resizeTo(list, from.id, w, h));
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const up = hand.y < EDGE_PX && hand.y < start.y - LIFT_PX ? hand.y - EDGE_PX : 0;
      const down = hand.y > window.innerHeight - EDGE_PX && hand.y > start.y + LIFT_PX ? hand.y - window.innerHeight + EDGE_PX : 0;
      if (up || down) window.scrollBy(0, between((up || down) / 4, -EDGE_SPEED, EDGE_SPEED));
      follow();
    };

    const lift = () => {
      const bounds = grid.getBoundingClientRect();
      home = { box: boxIn(bounds, frame), width: bounds.width, column: (bounds.width + GAP_PX) / 12 };
      window.getSelection()?.removeAllRanges();
      document.body.classList.add('is-board-dragging');
      try {
        grid.setPointerCapture(pointer);
      } catch {
        end(false);
        return;
      }
      setDrag({ id: from.id, hold: how, places: list });
      raf = requestAnimationFrame(tick);
    };

    const end = (keep: boolean) => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      release.current = null;
      if (!home) return;
      document.body.classList.remove('is-board-dragging');
      remember();
      landed.current = from.id;
      frame.style.transform = '';
      frame.style.width = '';
      frame.style.height = '';
      setDrag(null);
      if (!keep || next === list) return;
      onChange(next);
      announce(next, from.id);
    };

    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== pointer) return;
      hand.x = moved.clientX;
      hand.y = moved.clientY;
      if (!home && Math.hypot(hand.x - start.x, hand.y - start.y) >= LIFT_PX) lift();
    };
    const drop = (up: PointerEvent) => {
      if (up.pointerId !== pointer) return;
      hand.x = up.clientX;
      hand.y = up.clientY;
      follow();
      end(true);
    };
    const cancel = (lost: PointerEvent) => {
      if (lost.pointerId === pointer) end(false);
    };
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape' || !home) return;
      pressed.preventDefault();
      pressed.stopPropagation();
      end(false);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    release.current = () => end(false);
  };

  const holdHead = (event: ReactPointerEvent<HTMLElement>, widget: PlacedWidget) => {
    const control = (event.target as HTMLElement).closest('button, a, input, select, textarea');
    const grip = control?.classList.contains('widget-grip') ?? false;
    if ((control && !grip) || (event.pointerType === 'touch' && !grip)) return;
    hold(event, widget, 'move');
  };

  const nudge = (event: ReactKeyboardEvent<HTMLElement>, widget: PlacedWidget, part: '.widget-grip' | '.widget-resize') => {
    const direction = STEPS[event.key];
    if (!direction || release.current) return;
    event.preventDefault();
    const across = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;
    const along = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
    const next = part === '.widget-resize' || event.shiftKey ? resizeTo(widgets, widget.id, widget.w + (across > 0 && widget.col + widget.w >= 12 ? 0 : across), widget.h + along) : moveStep(widgets, widget.id, direction);
    announce(next, widget.id);
    if (next === widgets) return;
    remember();
    focus.current = { id: widget.id, part };
    onChange(next);
  };

  const step = (widget: PlacedWidget, delta: 1 | -1) => {
    const next = moveInOrder(widgets, widget.id, delta);
    announce(next, widget.id);
    if (next === widgets) return;
    remember();
    onChange(next);
  };

  return (
    <>
      <div className="sr-only" aria-live="polite">
        {announced}
      </div>
      <div
        ref={gridRef}
        className={cn('dash-grid', editing && 'is-editing', drag && 'is-dragging', drag?.hold === 'resize' && 'is-resizing')}
        style={drag ? { minHeight: rowsHeight(rowsOf(drag.places) + (slot?.h ?? 1)) } : undefined}
      >
        {widgets.map((widget, index) => {
          const held = drag?.id === widget.id;
          const title = titleOf(widget);
          return (
            <section
              key={widget.id}
              data-widget-id={widget.id}
              className={cn('panel dash-widget', `kind-${widget.kind}`, widget.w < 4 && 'is-slim', held && 'is-held', fresh.includes(widget.id) && 'is-fresh')}
              style={cellOf(held ? widget : (places?.get(widget.id) ?? widget))}
              aria-label={title}
            >
              <header className="dash-widget-head" onPointerDown={editing ? (event) => holdHead(event, widget) : undefined} onDoubleClick={editing ? (event) => ((event.target as HTMLElement).closest('button') ? undefined : onEdit(widget)) : undefined}>
                {editing ? (
                  <button type="button" className="widget-grip" aria-label={t('dashboards.a11y.grip', { title })} title={t('dashboards.a11y.gripHint')} onKeyDown={(event) => nudge(event, widget, '.widget-grip')}>
                    <Icon name="grip" size={15} />
                  </button>
                ) : (
                  <span className="widget-kind">
                    <Icon name={KIND_ICON[widget.kind]} size={14} />
                  </span>
                )}
                <h3 className="trunc grow" title={title}>
                  {title}
                </h3>
                {editing ? (
                  <div className="widget-tools">
                    <button type="button" className="icon-btn widget-order" title={t('dashboards.moveEarlier')} aria-label={t('dashboards.moveEarlier')} disabled={index === 0} onClick={() => step(widget, -1)}>
                      <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                    </button>
                    <button type="button" className="icon-btn widget-order" title={t('dashboards.moveLater')} aria-label={t('dashboards.moveLater')} disabled={index === widgets.length - 1} onClick={() => step(widget, 1)}>
                      <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
                    </button>
                    <button type="button" className="icon-btn" title={t('common.edit')} aria-label={t('common.edit')} onClick={() => onEdit(widget)}>
                      <Icon name="edit" size={14} />
                    </button>
                    <button type="button" className="icon-btn" title={t('dashboards.duplicateWidget')} aria-label={t('dashboards.duplicateWidget')} disabled={full} onClick={() => onDuplicate(widget.id)}>
                      <Icon name="copy" size={14} />
                    </button>
                    <button type="button" className="icon-btn" title={t('common.remove')} aria-label={t('common.remove')} onClick={() => onRemove(widget.id)}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ) : null}
              </header>
              <div className="dash-widget-body">{bodies.get(widget.id)}</div>
              {editing ? (
                <button
                  type="button"
                  className="widget-resize"
                  aria-label={t('dashboards.a11y.resize')}
                  title={t('dashboards.a11y.resizeHint')}
                  onPointerDown={(event) => hold(event, widget, 'resize')}
                  onKeyDown={(event) => nudge(event, widget, '.widget-resize')}
                />
              ) : null}
              {held && drag.hold === 'resize' && slot ? (
                <span className="dash-size num">
                  {slot.w} × {slot.h}
                </span>
              ) : null}
            </section>
          );
        })}
        {slot ? <div className="dash-slot" style={cellOf(slot)} aria-hidden="true" /> : null}
      </div>
    </>
  );
}
