'use client';

import type { ReactNode } from 'react';
import { useRef } from 'react';
import { FILE_ACCEPT, FILE_LIMITS, TEXT_SENT_MAX } from '@/core/files/model';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { Attachment, Attachments, Problem } from '../use-attachments';
import { useFileDrop } from '../use-attachments';

export function useProblemText() {
  const locale = useLocale();
  return (problem: Problem) => translateDynamic(locale, problem.key, problem.params, problem.key);
}

export function AttachButton({ attachments, disabled = false, icon = false }: { attachments: Attachments; disabled?: boolean; icon?: boolean }) {
  const t = useTranslator();
  const input = useRef<HTMLInputElement>(null);
  const full = attachments.items.length >= FILE_LIMITS.perMessage;
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={FILE_ACCEPT}
        onChange={(event) => {
          attachments.add([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      <button type="button" className={icon ? 'icon-btn attach-btn' : 'btn btn-sm'} disabled={disabled || full} onClick={() => input.current?.click()} title={full ? t('files.error.count', { limit: FILE_LIMITS.perMessage }) : t('files.hint')} aria-label={t('files.add')}>
        <Icon name="clip" size={icon ? 18 : 14} />
        {icon ? null : t('files.add')}
      </button>
    </>
  );
}

function AttachmentChip({ item, onRemove }: { item: Attachment; onRemove: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const text = useProblemText();
  const sending = !item.file && !item.problem;
  return (
    <li className={cn('attach-chip', item.problem && 'is-failed')}>
      <span className="attach-chip-mark">
        {item.picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.picture} alt="" loading="lazy" decoding="async" />
        ) : (
          <Icon name="file" size={16} />
        )}
      </span>
      <span className="attach-chip-text">
        <b title={item.name}>{item.name}</b>
        {item.problem ? (
          <small className="error-text">{text(item.problem)}</small>
        ) : sending ? (
          <small>{item.waiting ? t('files.queued') : t('files.sending', { percent: format.percent(item.progress, 0) })}</small>
        ) : (
          <small>
            {format.bytes(item.file?.size ?? item.size)}
            {item.file?.pages ? ` · ${t('files.pages', { count: item.file.pages })}` : ''}
            {item.file?.masked ? ` · ${t('files.masked', { count: item.file.masked })}` : ''}
            {item.file?.kind === 'text' && item.file.size > TEXT_SENT_MAX ? ` · ${t('files.cut', { count: format.number(TEXT_SENT_MAX) })}` : ''}
          </small>
        )}
        {sending ? <i className="attach-chip-bar" style={{ width: `${Math.round(item.progress * 100)}%` }} /> : null}
      </span>
      <button type="button" className="icon-btn" onClick={onRemove} aria-label={t('files.remove', { name: item.name })} title={t('files.remove', { name: item.name })}>
        <Icon name="x" size={13} />
      </button>
    </li>
  );
}

const MANY = 6;

export function AttachmentList({ attachments }: { attachments: Attachments }) {
  const t = useTranslator();
  const format = useFormat();
  const text = useProblemText();
  if (!attachments.items.length && !attachments.problem) return null;
  return (
    <div className="attach-list">
      {attachments.items.length > MANY ? (
        <div className="row spread">
          <span className="small muted">{t('files.total', { count: attachments.items.length, size: format.bytes(attachments.items.reduce((sum, item) => sum + (item.file?.size ?? item.size), 0)) })}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={attachments.removeAll}>
            {t('files.clear')}
          </button>
        </div>
      ) : null}
      {attachments.items.length ? (
        <ul>
          {attachments.items.map((item) => (
            <AttachmentChip key={item.key} item={item} onRemove={() => attachments.remove(item.key)} />
          ))}
        </ul>
      ) : null}
      {attachments.problem ? <span className="error-text small">{text(attachments.problem)}</span> : null}
    </div>
  );
}

export function DropArea({ attachments, className, children }: { attachments: Attachments | null; className?: string; children: ReactNode }) {
  const t = useTranslator();
  const { over, props } = useFileDrop(attachments);
  return (
    <div className={cn('drop-area', className, over && 'is-over')} {...props}>
      {children}
      {over ? (
        <div className="drop-area-veil" aria-hidden="true">
          <Icon name="clip" size={20} />
          {t('files.drop')}
        </div>
      ) : null}
    </div>
  );
}

export function AttachField({ attachments, disabled = false, label, hint }: { attachments: Attachments; disabled?: boolean; label?: string; hint?: ReactNode }) {
  const t = useTranslator();
  return (
    <DropArea attachments={disabled ? null : attachments} className="attach-field">
      <div className="row wrap">
        <AttachButton attachments={attachments} disabled={disabled} />
        <span className="hint">
          {label ? `${label}: ` : ''}
          {hint ?? t('files.hint')}
        </span>
      </div>
      <AttachmentList attachments={attachments} />
    </DropArea>
  );
}
