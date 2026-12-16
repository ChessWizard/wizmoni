'use client';

import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from './icons';

export interface SelectChoice {
  value: string;
  label: string;
  group: string | null;
  disabled: boolean;
}

export const SEARCH_FROM = 8;

type OptionProps = { value?: string | number | readonly string[]; disabled?: boolean; children?: ReactNode; label?: string };
type GroupProps = { label?: string; disabled?: boolean; children?: ReactNode };

export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

export function choicesOf(children: ReactNode, group: string | null = null, groupDisabled = false): SelectChoice[] {
  const out: SelectChoice[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const element = child as ReactElement<OptionProps & GroupProps>;
    if (element.type === 'option') {
      const label = (element.props.label ?? textOf(element.props.children)).trim();
      const raw = element.props.value;
      out.push({ value: raw === undefined ? label : String(raw), label, group, disabled: Boolean(element.props.disabled) || groupDisabled });
    } else if (element.type === 'optgroup') {
      out.push(...choicesOf(element.props.children, element.props.label ?? null, Boolean(element.props.disabled)));
    } else {
      out.push(...choicesOf(element.props.children, group, groupDisabled));
    }
  });
  return out;
}

export function foldText(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
}

export function filterChoices(choices: readonly SelectChoice[], query: string): SelectChoice[] {
  const needle = foldText(query.trim());
  if (!needle) return [...choices];
  const words = needle.split(/\s+/);
  return choices.filter((choice) => {
    const hay = foldText(`${choice.label} ${choice.value} ${choice.group ?? ''}`);
    return words.every((word) => hay.includes(word));
  });
}

interface Placement {
  left: number;
  top: number | null;
  bottom: number | null;
  width: number;
  maxHeight: number;
}

const GAP = 6;
const EDGE = 8;
const PREFERRED_HEIGHT = 360;

function placementOf(trigger: HTMLElement): Placement {
  const rect = trigger.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(Math.max(rect.width, 240), viewportWidth - EDGE * 2);
  const left = Math.min(Math.max(rect.left, EDGE), viewportWidth - width - EDGE);
  const below = viewportHeight - rect.bottom - GAP - EDGE;
  const above = rect.top - GAP - EDGE;
  const up = below < 240 && above > below;
  const maxHeight = Math.max(160, Math.min(PREFERRED_HEIGHT, up ? above : below));
  return up ? { left, top: null, bottom: viewportHeight - rect.top + GAP, width, maxHeight } : { left, top: rect.bottom + GAP, bottom: null, width, maxHeight };
}

export interface SelectBoxProps {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
  disabled?: boolean;
  id?: string;
  name?: string;
  required?: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  children?: ReactNode;
}

export function SelectBox({ value, defaultValue, onChange, disabled, id, name, required, className, style, title, children, ...aria }: SelectBoxProps) {
  const t = useTranslator();
  const listId = useId();
  const choices = useMemo(() => choicesOf(children), [children]);
  const [own, setOwn] = useState(() => (defaultValue === undefined ? (choices[0]?.value ?? '') : String(defaultValue)));
  const current = value === undefined ? own : String(value);
  const selected = choices.find((choice) => choice.value === current) ?? (value === undefined ? choices[0] : undefined) ?? choices[0] ?? null;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<Placement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchable = choices.length >= SEARCH_FROM;
  const shown = useMemo(() => filterChoices(choices, query), [choices, query]);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (refocus) triggerRef.current?.focus();
  }, []);

  const openWith = (seed = '') => {
    if (disabled) return;
    const at = Math.max(0, choices.findIndex((choice) => choice.value === selected?.value));
    setQuery(seed);
    setActive(seed ? 0 : at);
    if (triggerRef.current) setPlace(placementOf(triggerRef.current));
    setOpen(true);
  };

  const pick = (choice: SelectChoice) => {
    if (choice.disabled) return;
    if (value === undefined) setOwn(choice.value);
    close(true);
    if (choice.value !== current && onChange) {
      const target = { value: choice.value, name: name ?? '', id: id ?? '' } as unknown as HTMLSelectElement;
      onChange({ target, currentTarget: target } as ChangeEvent<HTMLSelectElement>);
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      if (triggerRef.current) setPlace(placementOf(triggerRef.current));
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      close(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    if (searchable) searchRef.current?.focus();
    else listRef.current?.focus();
  }, [open, searchable]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, shown]);

  const move = (step: number) => {
    if (!shown.length) return;
    let next = active;
    for (let tries = 0; tries < shown.length; tries += 1) {
      next = (next + step + shown.length) % shown.length;
      if (!shown[next].disabled) break;
    }
    setActive(next);
  };

  const onListKey = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(Math.max(0, shown.length - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const choice = shown[active];
      if (choice) pick(choice);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    } else if (!searchable && event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      const key = foldText(event.key);
      const start = active + 1;
      for (let step = 0; step < shown.length; step += 1) {
        const at = (start + step) % shown.length;
        if (!shown[at].disabled && foldText(shown[at].label).startsWith(key)) {
          setActive(at);
          break;
        }
      }
    }
  };

  const onTriggerKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openWith();
    } else if (searchable && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      openWith(event.key);
    }
  };

  let lastGroup: string | null = null;
  const rows: ReactNode[] = [];
  shown.forEach((choice, index) => {
    if (choice.group !== lastGroup && choice.group !== null) {
      rows.push(
        <div key={`g:${index}:${choice.group}`} className="select-box-group" role="presentation">
          {choice.group}
        </div>,
      );
    }
    lastGroup = choice.group;
    const isSelected = choice.value === selected?.value;
    rows.push(
      <div
        key={`o:${index}:${choice.value}`}
        id={`${listId}-${index}`}
        data-index={index}
        role="option"
        aria-selected={isSelected}
        aria-disabled={choice.disabled || undefined}
        className={cn('select-box-option', isSelected && 'is-selected', index === active && 'is-active', choice.disabled && 'is-disabled')}
        onPointerEnter={() => setActive(index)}
        onClick={() => pick(choice)}
      >
        <span className="select-box-label">{choice.label || ' '}</span>
        {isSelected ? <Icon name="check" size={14} /> : null}
      </div>,
    );
  });

  const popover =
    open && place && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popRef}
            className={cn('select-box-pop', place.top === null && 'is-up')}
            style={{ left: place.left, width: place.width, maxHeight: place.maxHeight, ...(place.top === null ? { bottom: place.bottom ?? 0 } : { top: place.top }) }}
            onKeyDown={onListKey}
          >
            {searchable ? (
              <div className="select-box-search">
                <Icon name="search" size={14} />
                <input
                  ref={searchRef}
                  className="select-box-input"
                  value={query}
                  placeholder={t('select.search')}
                  aria-label={t('select.search')}
                  aria-controls={listId}
                  aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
                  role="combobox"
                  aria-expanded="true"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                />
                <span className="select-box-count">{shown.length === choices.length ? t('select.count', { count: choices.length }) : `${shown.length}/${choices.length}`}</span>
              </div>
            ) : null}
            <div ref={listRef} id={listId} className="select-box-list" role="listbox" tabIndex={searchable ? -1 : 0} aria-activedescendant={!searchable && shown[active] ? `${listId}-${active}` : undefined}>
              {rows.length ? rows : <div className="select-box-empty">{choices.length ? t('select.noMatches') : t('select.noOptions')}</div>}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        title={title ?? selected?.label}
        className={cn('select-box', className)}
        style={style}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => (open ? close(false) : openWith())}
        onKeyDown={onTriggerKey}
        {...aria}
      >
        <span className="select-box-value">{selected?.label || ' '}</span>
      </button>
      {name || required ? (
        <select className="select-box-native" name={name} required={required} value={selected?.value ?? ''} tabIndex={-1} aria-hidden="true" onChange={() => undefined} onFocus={() => triggerRef.current?.focus()}>
          {choices.map((choice, index) => (
            <option key={`${index}:${choice.value}`} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : null}
      {popover}
    </>
  );
}
