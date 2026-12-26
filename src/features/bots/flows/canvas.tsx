'use client';

import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IssueLevel } from '@/core/botflow/check';
import type { FlowEdge, NodeBox } from '@/core/botflow/layout';
import { EXIT_H, GRID, NODE_HEAD, boundsOf, boxesOf, edgePath, edgesOf, placeAll } from '@/core/botflow/layout';
import type { FlowDefinition, FlowStep } from '@/core/botflow/model';
import { exitsOf, isJump } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { KIND_ICON, KIND_TONE, exitName, stepName, stepSnippet, targetName } from './bits';

interface View {
  x: number;
  y: number;
  k: number;
}

interface Size {
  w: number;
  h: number;
}

type Gesture =
  | { kind: 'pan'; id: number; x: number; y: number; view: View; moved: boolean; edge: string | null }
  | { kind: 'node'; id: number; x: number; y: number; step: string; box: NodeBox; moved: boolean }
  | { kind: 'link'; id: number; x: number; y: number; step: string; exit: string; moved: boolean }
  | { kind: 'pinch'; ids: [number, number]; distance: number; center: { x: number; y: number }; view: View };

const MIN_K = 0.12;
const MAX_K = 1.75;
const PAD = 40;
const EDGE = 64;
const SLOP = 4;

const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const snap = (value: number) => Math.round(value / GRID) * GRID;

function dotGap(k: number): number {
  let gap = GRID * 3 * k;
  while (gap < 14) gap *= 2;
  return gap;
}

function fitView(boxes: Iterable<NodeBox>, size: Size, closest = 1): View {
  const bounds = boundsOf(boxes);
  const k = clampK(Math.min(closest, (size.w - PAD * 2) / bounds.w, (size.h - EDGE * 2) / bounds.h));
  return { k, x: (size.w - bounds.w * k) / 2 - bounds.x * k, y: (size.h - bounds.h * k) / 2 - bounds.y * k };
}

function openingView(boxes: ReadonlyMap<string, NodeBox>, start: string, size: Size): View {
  const fit = fitView(boxes.values(), size);
  if (fit.k >= 0.6 || !boxes.size) return fit;
  const k = size.w < 640 ? 0.7 : 0.8;
  const box = boxes.get(start) ?? [...boxes.values()][0];
  return { k, x: PAD - box.x * k, y: Math.max(EDGE, size.h / 3) - box.y * k };
}

export interface CanvasProps {
  definition: FlowDefinition;
  flows: ReadonlyMap<string, string>;
  selected: string | null;
  edge: string | null;
  current: string | null;
  levels: ReadonlyMap<string, IssueLevel>;
  reach: Record<string, number>;
  started: number;
  focus: { id: string; tick: number } | null;
  onSelect(step: string | null): void;
  onEdge(key: string | null): void;
  onMove(step: string, x: number, y: number): void;
  onConnect(step: string, exit: string, to: string): void;
  onExit(step: string, exit: string, at: { x: number; y: number } | null): void;
  onTidy(): void;
  onAdd(): void;
}

const Node = memo(function Node({ step, box, definition, flows, start, on, live, level, share, linking, target }: { step: FlowStep; box: NodeBox; definition: FlowDefinition; flows: ReadonlyMap<string, string>; start: boolean; on: boolean; live: boolean; level: IssueLevel | undefined; share: string | null; linking: string | null; target: boolean }) {
  const t = useTranslator();
  const name = stepName(step, t);
  return (
    <div data-node={step.id} className={cn('bf-node', `is-${KIND_TONE[step.kind]}`, on && 'is-on', live && 'is-live', target && 'is-target')} style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }}>
      <button type="button" className="bf-node-head" style={{ height: NODE_HEAD }} data-open={step.id} aria-pressed={on} title={name}>
        <span className="bf-node-icon">
          <Icon name={KIND_ICON[step.kind]} size={16} />
        </span>
        <span className="bf-node-text">
          <strong>{name}</strong>
          <small>{stepSnippet(step, t, flows)}</small>
        </span>
      </button>
      {start ? <span className="bf-node-start">{t('botflow.canvas.start')}</span> : null}
      {share ? (
        <span className="bf-node-share" title={t('botflow.canvas.reach')}>
          {share}
        </span>
      ) : null}
      {level ? (
        <span className={`bf-node-flag is-${level}`} title={t(level === 'error' ? 'botflow.checks.hasError' : 'botflow.checks.hasWarn')}>
          <Icon name="alert" size={11} />
        </span>
      ) : null}
      {exitsOf(step).map((exit) => (
        <button key={exit.key} type="button" className={cn('bf-exit', `is-${exit.role}`, exit.to && 'is-set', linking === exit.key && 'is-linking')} style={{ height: EXIT_H }} data-port={exit.key} data-from={step.id} title={t('botflow.canvas.exitTitle', { exit: exitName(exit, step, t), target: targetName(definition, exit.to, t) })}>
          <span className="trunc">{exitName(exit, step, t)}</span>
          {isJump(exit.to) || !exit.to ? <em>{targetName(definition, exit.to, t)}</em> : null}
          <i aria-hidden="true" />
        </button>
      ))}
    </div>
  );
});

function Edge({ edge, on, hot }: { edge: FlowEdge; on: boolean; hot: boolean }) {
  const path = edgePath(edge);
  return (
    <g className={cn('bf-edge', `is-${edge.exit.role}`, on && 'is-on', hot && 'is-hot')} data-edge={edge.key}>
      <path className="bf-edge-hit" d={path} />
      <path className="bf-edge-line" d={path} />
      <path className="bf-edge-tip" d={`M${edge.x2 - 7} ${edge.y2 - 4.5} L${edge.x2} ${edge.y2} L${edge.x2 - 7} ${edge.y2 + 4.5}`} />
    </g>
  );
}

export function FlowCanvas({ definition, flows, selected, edge, current, levels, reach, started, focus, onSelect, onEdge, onMove, onConnect, onExit, onTidy, onAdd }: CanvasProps) {
  const t = useTranslator();
  const format = useFormat();
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View>({ x: PAD, y: PAD, k: 1 });
  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null);
  const [link, setLink] = useState<{ step: string; exit: string; x: number; y: number; over: string | null } | null>(null);

  const boxes = useMemo(() => boxesOf(definition), [definition]);
  const shown = useMemo(() => {
    if (!moving) return boxes;
    const box = boxes.get(moving.id);
    return box ? new Map(boxes).set(moving.id, { ...box, x: moving.x, y: moving.y }) : boxes;
  }, [boxes, moving]);
  const edges = useMemo(() => edgesOf(definition, shown), [definition, shown]);

  const latest = useRef({ boxes, start: definition.start, size, view });
  useEffect(() => {
    latest.current = { boxes, start: definition.start, size, view };
  }, [boxes, definition.start, size, view]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const next = { w: element.clientWidth, h: element.clientHeight };
      if (!next.w || !next.h) return;
      if (!latest.current.size) setView(openingView(latest.current.boxes, latest.current.start, next));
      setSize((old) => (old && old.w === next.w && old.h === next.h ? old : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setView((old) => {
        if (!event.ctrlKey && !event.metaKey) return { ...old, x: old.x - event.deltaX, y: old.y - event.deltaY };
        const k = clampK(old.k * Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.008)));
        return { k, x: px - ((px - old.x) / old.k) * k, y: py - ((py - old.y) / old.k) * k };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const bring = useCallback((id: string) => {
    const { boxes: known, size: at } = latest.current;
    const box = known.get(id);
    if (!box || !at) return;
    setView((old) => {
      const left = box.x * old.k + old.x;
      const top = box.y * old.k + old.y;
      const inside = left > 12 && top > 12 && left + box.w * old.k < at.w - 12 && top + box.h * old.k < at.h - 12;
      return inside ? old : { ...old, x: at.w / 2 - (box.x + box.w / 2) * old.k, y: at.h / 2 - (box.y + Math.min(box.h, 200) / 2) * old.k };
    });
  }, []);

  const focusId = focus?.id;
  const focusTick = focus?.tick;
  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => bring(focusId));
    return () => cancelAnimationFrame(frame);
  }, [bring, focusId, focusTick]);

  const onFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
    const id = event.target.closest<HTMLElement>('[data-node]')?.dataset.node;
    if (id && event.target.matches(':focus-visible')) bring(id);
  };

  const tidy = () => {
    onTidy();
    if (size) setView(fitView(boxesOf(placeAll(definition)).values(), size));
  };

  const zoom = useCallback((factor: number) => {
    setView((old) => {
      const at = latest.current.size;
      if (!at) return old;
      const k = clampK(old.k * factor);
      return { k, x: at.w / 2 - ((at.w / 2 - old.x) / old.k) * k, y: at.h / 2 - ((at.h / 2 - old.y) / old.k) * k };
    });
  }, []);

  const worldOf = (clientX: number, clientY: number) => {
    const rect = stage.current?.getBoundingClientRect();
    return rect ? { x: (clientX - rect.left - view.x) / view.k, y: (clientY - rect.top - view.y) / view.k } : { x: 0, y: 0 };
  };

  const nodeAt = (clientX: number, clientY: number): string | null => document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-node]')?.dataset.node ?? null;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const element = event.target as Element;
    if (element.closest('.bf-tools')) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.entries()];
      gesture.current = { kind: 'pinch', ids: [a[0], b[0]], distance: Math.hypot(a[1].x - b[1].x, a[1].y - b[1].y) || 1, center: { x: (a[1].x + b[1].x) / 2, y: (a[1].y + b[1].y) / 2 }, view };
      setMoving(null);
      setLink(null);
      return;
    }
    const port = element.closest<HTMLElement>('[data-port]');
    const node = element.closest<HTMLElement>('[data-node]');
    const base = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    if (port?.dataset.port && port.dataset.from) gesture.current = { kind: 'link', ...base, step: port.dataset.from, exit: port.dataset.port };
    else if (node?.dataset.node) {
      const box = boxes.get(node.dataset.node);
      if (box) gesture.current = { kind: 'node', ...base, step: node.dataset.node, box };
    } else gesture.current = { kind: 'pan', ...base, view, edge: element.closest<SVGGElement>('[data-edge]')?.dataset.edge ?? null };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active) return;
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (active.kind === 'pinch') {
      const [a, b] = active.ids.map((id) => pointers.current.get(id));
      const rect = stage.current?.getBoundingClientRect();
      if (!a || !b || !rect) return;
      const k = clampK((active.view.k * Math.hypot(a.x - b.x, a.y - b.y)) / active.distance);
      const cx = (a.x + b.x) / 2 - rect.left;
      const cy = (a.y + b.y) / 2 - rect.top;
      const ox = active.center.x - rect.left;
      const oy = active.center.y - rect.top;
      setView({ k, x: cx - ((ox - active.view.x) / active.view.k) * k, y: cy - ((oy - active.view.y) / active.view.k) * k });
      return;
    }
    if (active.id !== event.pointerId) return;
    const dx = event.clientX - active.x;
    const dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < SLOP) return;
    active.moved = true;
    if (active.kind === 'pan') setView({ ...active.view, x: active.view.x + dx, y: active.view.y + dy });
    else if (active.kind === 'node') setMoving({ id: active.step, x: snap(active.box.x + dx / view.k), y: snap(active.box.y + dy / view.k) });
    else {
      const over = nodeAt(event.clientX, event.clientY);
      setLink({ step: active.step, exit: active.exit, ...worldOf(event.clientX, event.clientY), over });
    }
  };

  const release = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    pointers.current.delete(event.pointerId);
    const active = gesture.current;
    if (!active) return;
    if (active.kind === 'pinch') {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    if (active.id !== event.pointerId) return;
    gesture.current = null;
    setMoving(null);
    setLink(null);
    if (cancelled) return;
    if (active.kind === 'node') {
      if (active.moved && moving) onMove(active.step, moving.x, moving.y);
      onSelect(active.step);
    } else if (active.kind === 'link') {
      if (!active.moved) {
        onExit(active.step, active.exit, null);
        return;
      }
      const over = nodeAt(event.clientX, event.clientY);
      if (over) onConnect(active.step, active.exit, over);
      else {
        const at = worldOf(event.clientX, event.clientY);
        onExit(active.step, active.exit, { x: snap(at.x), y: snap(at.y - NODE_HEAD / 2) });
      }
    } else if (!active.moved) {
      if (active.edge) onEdge(active.edge);
      else {
        onSelect(null);
        onEdge(null);
      }
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const element = event.target as Element;
    const port = element.closest<HTMLElement>('[data-port]');
    const open = element.closest<HTMLElement>('[data-open]');
    if (port?.dataset.port && port.dataset.from) {
      event.preventDefault();
      onExit(port.dataset.from, port.dataset.port, null);
    } else if (open?.dataset.open) {
      event.preventDefault();
      onSelect(open.dataset.open);
    }
  };

  const linkFrom = link ? shown.get(link.step) : undefined;
  const linkStep = link ? definition.steps.find((step) => step.id === link.step) : undefined;
  const linkRow = link && linkStep ? exitsOf(linkStep).findIndex((exit) => exit.key === link.exit) : -1;
  const chosen = edge ? edges.find((item) => item.key === edge) : undefined;

  return (
    <div className="bf-canvas">
      <div
        ref={stage}
        className={cn('bf-stage', link && 'is-linking', moving && 'is-moving')}
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${dotGap(view.k)}px ${dotGap(view.k)}px` }}
        role="group"
        aria-label={t('botflow.canvas.label')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => release(event, false)}
        onPointerCancel={(event) => release(event, true)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
      >
        <div className="bf-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, visibility: size ? 'visible' : 'hidden' }}>
          <svg className="bf-edges" width="1" height="1" aria-hidden="true">
            {edges.map((item) => (
              <Edge key={item.key} edge={item} on={item.key === edge} hot={selected !== null && (item.from === selected || item.to === selected)} />
            ))}
            {link && linkFrom && linkRow >= 0 ? <path className="bf-edge-draft" d={edgePath({ x1: linkFrom.x + linkFrom.w, y1: linkFrom.y + NODE_HEAD + linkRow * EXIT_H + EXIT_H / 2, x2: link.x, y2: link.y, back: link.x < linkFrom.x + linkFrom.w })} /> : null}
          </svg>
          {definition.steps.map((step) => {
            const box = shown.get(step.id);
            if (!box) return null;
            const count = reach[step.id] ?? 0;
            return (
              <Node
                key={step.id}
                step={step}
                box={box}
                definition={definition}
                flows={flows}
                start={step.id === definition.start}
                on={step.id === selected}
                live={step.id === current}
                level={levels.get(step.id)}
                share={started > 0 && count > 0 ? format.percent(Math.min(1, count / started), 0) : null}
                linking={link?.step === step.id ? link.exit : null}
                target={link?.over === step.id}
              />
            );
          })}
          {chosen ? (
            <button
              type="button"
              className="bf-edge-cut"
              style={{ transform: `translate(${(chosen.x1 + chosen.x2) / 2 - 13}px, ${(chosen.y1 + chosen.y2) / 2 - 13}px)` }}
              aria-label={t('botflow.canvas.cut')}
              title={t('botflow.canvas.cut')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onConnect(chosen.from, chosen.exit.key, '')}
            >
              <Icon name="x" size={13} />
            </button>
          ) : null}
        </div>
        <div className="bf-tools">
          <button type="button" className="btn btn-sm btn-primary" onClick={onAdd}>
            <Icon name="plus" size={14} />
            {t('botflow.canvas.add')}
          </button>
          <span className="bf-tools-group">
            <button type="button" className="icon-btn" aria-label={t('botflow.canvas.zoomOut')} title={t('botflow.canvas.zoomOut')} onClick={() => zoom(1 / 1.25)}>
              <Icon name="minus" size={15} />
            </button>
            <span className="bf-zoom">{format.percent(view.k, 0)}</span>
            <button type="button" className="icon-btn" aria-label={t('botflow.canvas.zoomIn')} title={t('botflow.canvas.zoomIn')} onClick={() => zoom(1.25)}>
              <Icon name="plus" size={15} />
            </button>
            <button type="button" className="icon-btn" aria-label={t('botflow.canvas.fit')} title={t('botflow.canvas.fit')} onClick={() => (size ? setView(fitView(boxes.values(), size)) : undefined)}>
              <Icon name="fit" size={15} />
            </button>
            <button type="button" className="icon-btn" aria-label={t('botflow.canvas.tidy')} title={t('botflow.canvas.tidy')} onClick={tidy}>
              <Icon name="tidy" size={15} />
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
