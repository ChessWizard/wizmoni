'use client';

import type { KeyboardEvent } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

export type LineMark = 'error' | 'warning' | 'info' | 'conflict' | 'changed';

const LINE_HEIGHT = 20;

function lineStartOf(text: string, position: number): number {
  return text.lastIndexOf('\n', position - 1) + 1;
}

export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  marks,
  focus,
  label,
  minLines = 12,
  maxLines = 32,
}: {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  marks?: ReadonlyMap<number, LineMark>;
  focus?: { line: number; nonce: number } | null;
  label: string;
  minLines?: number;
  maxLines?: number;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const pending = useRef<[number, number] | null>(null);
  const trapTab = useRef(true);
  const latest = useRef(value);
  const count = useMemo(() => value.split('\n').length, [value]);
  const rows = Math.min(maxLines, Math.max(minLines, count + 1));

  useLayoutEffect(() => {
    latest.current = value;
    if (pending.current && area.current) {
      area.current.setSelectionRange(pending.current[0], pending.current[1]);
      pending.current = null;
    }
  }, [value]);

  useEffect(() => {
    const element = area.current;
    if (!focus || !element) return;
    const lines = latest.current.split('\n');
    const index = Math.min(Math.max(focus.line, 1), lines.length) - 1;
    const start = lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0);
    element.focus();
    element.setSelectionRange(start, start + lines[index].length);
    element.scrollTop = Math.max(0, (index - 3) * LINE_HEIGHT);
    if (gutter.current) gutter.current.scrollTop = element.scrollTop;
  }, [focus]);

  const edit = (next: string, start: number, end: number) => {
    pending.current = [start, end];
    onChange?.(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !onChange) return;
    if (event.key === 'Escape') {
      if (trapTab.current) event.preventDefault();
      trapTab.current = false;
      return;
    }
    const element = event.currentTarget;
    const text = element.value;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    if (event.key === 'Tab') {
      if (!trapTab.current) return;
      event.preventDefault();
      const multi = start !== end && text.slice(start, end).includes('\n');
      if (!event.shiftKey && !multi) {
        edit(`${text.slice(0, start)}  ${text.slice(end)}`, start + 2, start + 2);
        return;
      }
      const from = lineStartOf(text, start);
      const segment = text.slice(from, end);
      const lines = segment.split('\n');
      const changed = lines.map((line) => (event.shiftKey ? line.replace(/^ {1,2}/, '') : `  ${line}`));
      const joined = changed.join('\n');
      const firstShift = changed[0].length - lines[0].length;
      edit(text.slice(0, from) + joined + text.slice(end), Math.max(from, start + firstShift), end + (joined.length - segment.length));
      return;
    }
    trapTab.current = true;
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      const from = lineStartOf(text, start);
      const current = text.slice(from, start);
      const indent = /^ */.exec(current)?.[0] ?? '';
      const deeper = /:\s*$/.test(current) || /^\s*- [^\s:]+:\s/.test(current) || /^\s*- [^\s:]+:\s*$/.test(current) ? '  ' : '';
      const insert = `\n${indent}${deeper}`;
      event.preventDefault();
      edit(text.slice(0, start) + insert + text.slice(end), start + insert.length, start + insert.length);
    }
  };

  return (
    <div className="code-editor">
      <div className="code-editor-gutter" ref={gutter} aria-hidden style={{ height: rows * LINE_HEIGHT + 18 }}>
        {Array.from({ length: count }, (_, index) => {
          const mark = marks?.get(index + 1);
          return (
            <div key={index} className={mark ? `is-${mark}` : undefined}>
              {index + 1}
            </div>
          );
        })}
      </div>
      <textarea
        ref={area}
        className="code-editor-area"
        value={value}
        readOnly={readOnly || !onChange}
        onChange={(event) => onChange?.(event.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(event) => {
          if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
        }}
        rows={rows}
        wrap="off"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        aria-label={label}
        style={{ height: rows * LINE_HEIGHT + 18 }}
      />
    </div>
  );
}
