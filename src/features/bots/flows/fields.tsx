'use client';

import type { ReactNode, RefObject } from 'react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SYSTEM_VARS, VAR_NAME, WORD_MAX, isJump } from '@/core/botflow/model';
import { wordKey } from '@/core/botflow/text';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import { stepName } from './bits';
import { useEditing } from './context';

const POP_WIDTH = 268;
const MARGIN = 8;

type Editable = HTMLTextAreaElement | HTMLInputElement;

export function insertAt(element: Editable | null, value: string, onChange: (value: string) => void, before: string, after = ''): void {
  const start = element?.selectionStart ?? value.length;
  const end = element?.selectionEnd ?? start;
  const picked = value.slice(start, end);
  onChange(`${value.slice(0, start)}${before}${picked}${after}${value.slice(end)}`);
  const caret = after && !picked ? start + before.length : start + before.length + picked.length + after.length;
  requestAnimationFrame(() => {
    element?.focus();
    element?.setSelectionRange(caret, caret);
  });
}

export function VariableMenu({ onPick, secrets = false }: { onPick: (name: string) => void; secrets?: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { variables, borrowed, secrets: known, openSecrets } = useEditing();
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState<{ left: number; top: number | null; bottom: number | null; height: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const box = button.current?.getBoundingClientRect();
      if (!box) return;
      const below = window.innerHeight - box.bottom - MARGIN;
      const above = box.top - MARGIN;
      const down = below > 240 || below >= above;
      setPlace({ left: Math.max(MARGIN, Math.min(window.innerWidth - POP_WIDTH - MARGIN, box.right - POP_WIDTH)), top: down ? box.bottom + 4 : null, bottom: down ? null : window.innerHeight - box.top + 4, height: Math.min(360, (down ? below : above) - 8) });
    };
    update();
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
      if (target && (pop.current?.contains(target) || button.current?.contains(target))) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const wanted = query.trim().toLowerCase();
  const match = (name: string, label = '') => !wanted || name.includes(wanted) || label.toLowerCase().includes(wanted);
  const pick = (name: string) => {
    setOpen(false);
    setQuery('');
    onPick(name);
  };
  const row = (name: string, hint: string) => (
    <button key={name} type="button" className="bf-var" onClick={() => pick(name)}>
      <code>{name}</code>
      {hint ? <span>{hint}</span> : null}
    </button>
  );
  const saved = variables.filter((name) => match(name));
  const system = SYSTEM_VARS.filter((name) => match(name, t(`botflow.var.${name}`)));
  const hidden = secrets ? known.filter((name) => match(name.toLowerCase())) : [];

  return (
    <>
      <button ref={button} type="button" className={cn('bf-mini', open && 'is-on')} aria-expanded={open} title={t('botflow.field.insertTitle')} onClick={() => setOpen((value) => !value)}>
        <Icon name="braces" size={13} />
        {t('botflow.field.insert')}
      </button>
      {open && place
        ? createPortal(
            <div ref={pop} className="bf-vars" role="dialog" aria-label={t('botflow.field.insertTitle')} style={{ left: place.left, width: POP_WIDTH, maxHeight: place.height, ...(place.top === null ? { bottom: place.bottom ?? 0 } : { top: place.top }) }}>
              <input className="input input-sm" autoFocus value={query} placeholder={t('botflow.field.search')} aria-label={t('botflow.field.search')} onChange={(event) => setQuery(event.target.value)} />
              <div className="bf-vars-list">
                {saved.length ? <h5>{t('botflow.field.saved')}</h5> : null}
                {saved.map((name) => row(name, borrowed.has(name) ? t('botflow.field.fromFlow', { name: borrowed.get(name) ?? '' }) : ''))}
                {secrets ? (
                  <>
                    <h5>{t('botflow.field.secrets')}</h5>
                    {hidden.map((name) => row(`secret.${name}`, ''))}
                    {allowed('bots.flows.secrets') ? (
                      <button type="button" className="bf-var is-more" onClick={() => (setOpen(false), openSecrets())}>
                        <Icon name="key" size={13} />
                        {t('botflow.secrets.manage')}
                      </button>
                    ) : null}
                  </>
                ) : null}
                {system.length ? <h5>{t('botflow.field.system')}</h5> : null}
                {system.map((name) => row(name, t(`botflow.var.${name}`)))}
                {!saved.length && !system.length && !hidden.length ? <p className="small muted">{t('botflow.field.nothing')}</p> : null}
              </div>
              <p className="bf-vars-tip">{t('botflow.field.filters')}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export function Labelled({ label, help, tools, count, htmlFor, children, className }: { label: string; help?: ReactNode; tools?: ReactNode; count?: ReactNode; htmlFor?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('field bf-field', className)}>
      <div className="bf-label">
        <label htmlFor={htmlFor}>{label}</label>
        {help ? <HelpTip label={label}>{help}</HelpTip> : null}
        <span className="bf-label-tools">
          {tools}
          {count}
        </span>
      </div>
      {children}
    </div>
  );
}

export function Count({ value, max }: { value: string; max: number }) {
  const format = useFormat();
  const size = value.length;
  if (size < max * 0.6) return null;
  return <span className={cn('bf-count', size > max && 'is-over')}>{`${format.number(size)}/${format.number(max)}`}</span>;
}

function useGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, rows: number) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = 'auto';
    const line = Number.parseFloat(getComputedStyle(element).lineHeight) || 20;
    element.style.height = `${Math.min(360, Math.max(element.scrollHeight + 2, rows * line + 20))}px`;
  }, [ref, value, rows]);
}

export interface TextProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  help?: ReactNode;
  hint?: ReactNode;
  placeholder?: string;
  variables?: boolean;
  secrets?: boolean;
  mono?: boolean;
  className?: string;
}

export function LineField({ label, value, onChange, max, help, hint, placeholder, variables = true, secrets = false, mono = false, className, type = 'text' }: TextProps & { type?: 'text' | 'url' }) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <Labelled label={label} help={help} htmlFor={id} className={className} count={<Count value={value} max={max} />} tools={variables ? <VariableMenu secrets={secrets} onPick={(name) => insertAt(ref.current, value, onChange, `{{${name}}}`)} /> : null}>
      <input ref={ref} id={id} className={cn('input', mono && 'mono')} value={value} inputMode={type === 'url' ? 'url' : undefined} placeholder={placeholder} spellCheck={!mono} autoCapitalize={mono ? 'off' : undefined} autoCorrect={mono ? 'off' : undefined} onChange={(event) => onChange(event.target.value)} />
      {hint ? <span className="hint">{hint}</span> : null}
    </Labelled>
  );
}

export function AreaField({ label, value, onChange, max, help, hint, placeholder, variables = true, secrets = false, mono = false, className, rows = 3, rich = false }: TextProps & { rows?: number; rich?: boolean }) {
  const t = useTranslator();
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  useGrow(ref, value, rows);
  const wrap = (mark: string) => insertAt(ref.current, value, onChange, mark, mark);
  return (
    <Labelled
      label={label}
      help={help}
      htmlFor={id}
      className={className}
      count={<Count value={value} max={max} />}
      tools={
        <>
          {rich ? (
            <span className="bf-marks">
              <button type="button" title={t('botflow.field.bold')} aria-label={t('botflow.field.bold')} onClick={() => wrap('*')}>
                <b>B</b>
              </button>
              <button type="button" title={t('botflow.field.italic')} aria-label={t('botflow.field.italic')} onClick={() => wrap('_')}>
                <i>I</i>
              </button>
              <button type="button" title={t('botflow.field.strike')} aria-label={t('botflow.field.strike')} onClick={() => wrap('~')}>
                <s>S</s>
              </button>
            </span>
          ) : null}
          {variables ? <VariableMenu secrets={secrets} onPick={(name) => insertAt(ref.current, value, onChange, `{{${name}}}`)} /> : null}
        </>
      }
    >
      <textarea ref={ref} id={id} className={cn('textarea bf-area', !mono && 'is-text')} rows={rows} value={value} placeholder={placeholder} spellCheck={!mono} onChange={(event) => onChange(event.target.value)} />
      {hint ? <span className="hint">{hint}</span> : null}
    </Labelled>
  );
}

export function NameInput({ value, onChange, label, help, required = false }: { value: string; onChange: (value: string) => void; label: string; help?: string; required?: boolean }) {
  const id = useId();
  const t = useTranslator();
  const wrong = value !== '' && !VAR_NAME.test(value);
  return (
    <Labelled label={label} help={help} htmlFor={id}>
      <input id={id} className="input mono" value={value} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-invalid={wrong} placeholder={required ? '' : t('botflow.form.notSaved')} onChange={(event) => onChange(event.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 40))} />
      {wrong ? <span className="error-text xs">{t('botflow.error.variable')}</span> : null}
    </Labelled>
  );
}

export function NumberField({ label, value, onChange, min, max, help, suffix, className }: { label: string; value: number; onChange: (value: number) => void; min: number; max: number; help?: ReactNode; suffix?: string; className?: string }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    const number = Math.round(Number(text));
    if (text.trim() && Number.isFinite(number)) onChange(Math.min(max, Math.max(min, number)));
  };
  return (
    <Labelled label={label} help={help} htmlFor={id} className={className}>
      <span className="bf-number">
        <input
          id={id}
          className="input"
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={draft ?? String(value)}
          onChange={(event) => {
            setDraft(event.target.value);
            const number = Number(event.target.value);
            if (event.target.value.trim() && Number.isInteger(number) && number >= min && number <= max) onChange(number);
          }}
          onBlur={(event) => {
            commit(event.target.value);
            setDraft(null);
          }}
        />
        {suffix ? <span>{suffix}</span> : null}
      </span>
    </Labelled>
  );
}

export function LimitField({ label, value, onChange, className }: { label: string; value: number | null; onChange: (value: number | null) => void; className?: string }) {
  const id = useId();
  return (
    <Labelled label={label} htmlFor={id} className={className}>
      <input id={id} className="input" type="number" value={value ?? ''} onChange={(event) => onChange(event.target.value.trim() === '' || !Number.isFinite(Number(event.target.value)) ? null : Number(event.target.value))} />
    </Labelled>
  );
}

export function PickField<T extends string>({ label, value, options, onChange, help, className }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; help?: ReactNode; className?: string }) {
  const id = useId();
  return (
    <Labelled label={label} help={help} htmlFor={id} className={className}>
      <SelectBox id={id} className="select" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectBox>
    </Labelled>
  );
}

export function CheckField({ label, checked, onChange, hint, disabled }: { label: ReactNode; checked: boolean; onChange: (value: boolean) => void; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn('check bf-check', disabled && 'is-disabled')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>
        {label}
        {hint ? <small>{hint}</small> : null}
      </span>
    </label>
  );
}

const NEW = '+';

export function TargetField({ label, value, step, exit, onChange, help, end, className, compact = false }: { label: string; value: string; step: string; exit: string; onChange: (to: string) => void; help?: ReactNode; end?: MessageKey; className?: string; compact?: boolean }) {
  const t = useTranslator();
  const { definition, openStep, createFor } = useEditing();
  const id = useId();
  const known = !value || isJump(value) || definition.steps.some((item) => item.id === value);
  const select = (
    <span className="bf-target">
      <SelectBox
        id={id}
        className="select"
        value={value}
        aria-label={compact ? label : undefined}
        onChange={(event) => {
          if (event.target.value === NEW) createFor(step, exit);
          else onChange(event.target.value);
        }}
      >
        <option value="">{t(end ?? 'botflow.target.end')}</option>
        <option value={NEW}>{t('botflow.target.new')}</option>
        {known ? null : <option value={value}>{t('botflow.target.missing')}</option>}
        <optgroup label={t('botflow.target.steps')}>
          {definition.steps
            .filter((item) => item.id !== step || item.id === value)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {stepName(item, t)}
              </option>
            ))}
        </optgroup>
        <optgroup label={t('botflow.target.jumps')}>
          <option value="@menu">{t('botflow.target.menu')}</option>
          <option value="@back">{t('botflow.target.back')}</option>
          <option value="@start">{t('botflow.target.start')}</option>
          <option value="@stop">{t('botflow.target.stop')}</option>
        </optgroup>
      </SelectBox>
      <button type="button" className="icon-btn" disabled={!value || isJump(value) || !known} aria-label={t('botflow.target.open')} title={t('botflow.target.open')} onClick={() => openStep(value)}>
        <Icon name="chevron" size={14} />
      </button>
    </span>
  );
  if (compact) return select;
  return (
    <Labelled label={label} help={help} htmlFor={id} className={className}>
      {select}
    </Labelled>
  );
}

export function Fold({ title, children, open = false, badge }: { title: string; children: ReactNode; open?: boolean; badge?: ReactNode }) {
  return (
    <details className="bf-fold" open={open}>
      <summary>
        <Icon name="chevron" size={13} />
        <span>{title}</span>
        {badge ? <em>{badge}</em> : null}
      </summary>
      <div className="bf-fold-body">{children}</div>
    </details>
  );
}

export function RowTools({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove?: (to: number) => void; onRemove?: () => void; label: string }) {
  const t = useTranslator();
  return (
    <span className="bf-row-tools">
      {onMove ? (
        <>
          <button type="button" className="icon-btn is-up" disabled={index === 0} aria-label={t('botflow.field.up', { name: label })} title={t('botflow.field.upShort')} onClick={() => onMove(index - 1)}>
            <Icon name="down" size={13} />
          </button>
          <button type="button" className="icon-btn" disabled={index === count - 1} aria-label={t('botflow.field.down', { name: label })} title={t('botflow.field.downShort')} onClick={() => onMove(index + 1)}>
            <Icon name="down" size={13} />
          </button>
        </>
      ) : null}
      {onRemove ? (
        <button type="button" className="icon-btn" aria-label={t('botflow.field.remove', { name: label })} title={t('botflow.field.removeShort')} onClick={onRemove}>
          <Icon name="trash" size={13} />
        </button>
      ) : null}
    </span>
  );
}

export function AddRow({ children, onClick, disabled, icon = 'plus' }: { children: ReactNode; onClick: () => void; disabled?: boolean; icon?: IconName }) {
  return (
    <button type="button" className="btn btn-sm btn-ghost bf-add-row" disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={13} />
      {children}
    </button>
  );
}

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

export function replaced<T>(list: readonly T[], index: number, item: T): T[] {
  return list.map((current, at) => (at === index ? item : current));
}

export function without<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, at) => at !== index);
}

export function WordsField({ label, value, onChange, help, hint, placeholder, max }: { label: string; value: string[]; onChange: (value: string[]) => void; help?: ReactNode; hint?: ReactNode; placeholder?: string; max: number }) {
  const t = useTranslator();
  const id = useId();
  const [draft, setDraft] = useState('');
  const add = (text: string) => {
    const words = text
      .split(/[,\n;]/)
      .map((word) => word.trim().slice(0, WORD_MAX))
      .filter(Boolean);
    const known = new Set(value.map(wordKey));
    const next = [...value];
    for (const word of words) {
      if (next.length >= max || known.has(wordKey(word))) continue;
      known.add(wordKey(word));
      next.push(word);
    }
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };
  return (
    <Labelled label={label} help={help} htmlFor={id}>
      <div className="bf-words">
        {value.map((word, index) => (
          <span key={word} className="bf-word">
            {word}
            <button type="button" aria-label={t('botflow.field.remove', { name: word })} onClick={() => onChange(without(value, index))}>
              <Icon name="x" size={11} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          placeholder={value.length ? '' : placeholder}
          onChange={(event) => (/[,;\n]/.test(event.target.value) ? add(event.target.value) : setDraft(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              add(draft);
            } else if (event.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => add(draft)}
        />
      </div>
      {hint ? <span className="hint">{hint}</span> : null}
    </Labelled>
  );
}
