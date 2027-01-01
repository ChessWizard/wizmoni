'use client';

import { useEffect, useEffectEvent, useState, useSyncExternalStore, useTransition } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslator } from '@/shared/i18n/provider';
import { copyText } from '@/shared/lib/clipboard';
import { cn } from '@/shared/lib/cn';
import type { IconName } from './icons';
import { Icon } from './icons';

const noopSubscribe = () => () => undefined;

const openDialogs: symbol[] = [];

export function holdFocus(event: MouseEvent<HTMLElement>): void {
  if (event.target === event.currentTarget) event.preventDefault();
}

export function useDialogEscape(open: boolean, onClose: () => void): void {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!open) return;
    const own = Symbol('dialog');
    openDialogs.push(own);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && openDialogs.at(-1) === own) close();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      openDialogs.splice(openDialogs.indexOf(own), 1);
    };
  }, [open]);
}

export function DialogButtons({ form, onCancel, pending = false, disabled = false, icon, label, children }: { form: string; onCancel: () => void; pending?: boolean; disabled?: boolean; icon?: IconName; label: string; children?: ReactNode }) {
  const t = useTranslator();
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={onCancel}>
        {t('common.cancel')}
      </button>
      {children}
      <button type="submit" form={form} className="btn btn-primary" disabled={pending || disabled}>
        {pending ? <Icon name="refresh" size={14} className="spin" /> : icon ? <Icon name={icon} size={14} /> : null}
        {label}
      </button>
    </>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'md' | 'lg' | 'xl';
  className?: string;
}) {
  useDialogEscape(open, onClose);
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!open || !mounted) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={holdFocus} onClick={(event) => event.stopPropagation()}>
      <div className={cn('modal', size === 'lg' && 'modal-lg', size === 'xl' && 'modal-xl', className)} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="×">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/**
 * A button that asks before it acts. The question names exactly what will change, and
 * the action runs only on an explicit yes.
 */
export function ConfirmButton({
  label,
  title,
  body,
  confirmLabel,
  onConfirm,
  variant = 'default',
  icon,
  small,
  disabled,
}: {
  label: ReactNode;
  title: ReactNode;
  body: ReactNode;
  confirmLabel: ReactNode;
  onConfirm: () => Promise<unknown> | unknown;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  icon?: IconName;
  small?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={cn('btn', variant === 'primary' && 'btn-primary', variant === 'danger' && 'btn-danger', variant === 'ghost' && 'btn-ghost', small && 'btn-sm')}
        onClick={() => setOpen(true)}
        disabled={disabled}
      >
        {icon ? <Icon name={icon} size={small ? 14 : 16} /> : null}
        {label}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className={cn('btn', variant === 'danger' ? 'btn-danger' : 'btn-primary')}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  try {
                    await onConfirm();
                    setOpen(false);
                  } catch (failure) {
                    setError(failure instanceof Error ? failure.message : String(failure));
                  }
                })
              }
            >
              {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
              {confirmLabel}
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="muted">{body}</div>
          {error ? <div className="error-text">{error}</div> : null}
        </div>
      </Modal>
    </>
  );
}

export function CopyButton({ text, label, primary = false }: { text: string; label?: ReactNode; primary?: boolean }) {
  const t = useTranslator();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={cn('btn btn-sm', primary ? 'btn-primary' : 'btn-ghost')}
      onClick={async () => {
        if (!(await copyText(text))) return;
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      title={t('common.copy')}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
      {copied && label !== '' ? t('common.copied') : (label ?? t('common.copy'))}
    </button>
  );
}

export function CommandBlock({ command }: { command: string }) {
  return (
    <div className="cmd">
      <pre className="code">{command}</pre>
      <CopyButton text={command} label="" />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (value: T) => void }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((option) => (
        <button key={option.value} type="button" className={cn(option.value === value && 'is-on')} onClick={() => onChange(option.value)} role="tab" aria-selected={option.value === value}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Run a server action from a button and show its error in place. */
export function ActionButton({
  action,
  children,
  variant = 'default',
  icon,
  small,
  disabled,
  title,
}: {
  action: () => Promise<unknown>;
  children: ReactNode;
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  icon?: IconName;
  small?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="row" style={{ gap: 6 }}>
      <button
        type="button"
        className={cn('btn', variant === 'primary' && 'btn-primary', variant === 'ghost' && 'btn-ghost', variant === 'danger' && 'btn-danger', small && 'btn-sm')}
        disabled={pending || disabled}
        title={title}
        aria-label={title}
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              await action();
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : String(failure));
            }
          })
        }
      >
        {pending ? <Icon name="refresh" size={14} className="spin" /> : icon ? <Icon name={icon} size={small ? 14 : 16} /> : null}
        {children}
      </button>
      {error ? <span className="error-text xs">{error}</span> : null}
    </span>
  );
}

/** The control under a paged list: how many rows are shown and a button for the next page. */
export function LoadMore({ shown, next, pending, error, onMore }: { shown: number; next: string | null; pending: boolean; error: string | null; onMore: () => void }) {
  const t = useTranslator();
  if (!next && !error) return shown ? <div className="load-more faint xs">{t('paging.end', { count: shown })}</div> : null;
  return (
    <div className="load-more">
      <span className="faint xs">{t('paging.shown', { count: shown })}</span>
      {next ? (
        <button type="button" className="btn btn-sm" onClick={onMore} disabled={pending}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="down" size={14} />}
          {t('paging.more')}
        </button>
      ) : null}
      {error ? <span className="error-text xs">{error}</span> : null}
    </div>
  );
}
