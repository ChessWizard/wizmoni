'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { AttachButton, AttachmentList } from '@/features/claude-files/components/attach';
import type { Attachments } from '@/features/claude-files/use-attachments';
import { filesPasted } from '@/features/claude-files/use-attachments';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { ClaudeTextCount, overLimit } from '@/shared/ui/claude-text';
import { Icon } from '@/shared/ui/icons';

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

export function MessageNotes({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const locale = useLocale();
  if (!meta) return null;
  const cut = meta.stopReason === 'max_tokens' ? 'assistant.cut.length' : meta.stopReason === 'model_context_window_exceeded' ? 'assistant.cut.window' : null;
  return (
    <>
      {meta.stopped === true ? <div className="faint xs">{t('assistant.stopped')}</div> : null}
      {cut ? <div className="notice warn small">{t(cut)}</div> : null}
      {typeof meta.leftOut === 'number' && meta.leftOut > 0 ? <div className="faint xs">{t('assistant.leftOut', { count: meta.leftOut })}</div> : null}
      {typeof meta.error === 'string' ? <div className="notice crit small">{translateDynamic(locale, meta.error, undefined, meta.error)}</div> : null}
      {texts(meta.fileErrors).map((reason, index) => (
        <div key={`file-${index}`} className="notice warn small">
          {t('assistant.error.files', { reason })}
        </div>
      ))}
      {texts(meta.stepErrors).map((reason, index) => (
        <div key={`step-${index}`} className="notice warn small">
          {t('bots.advisor.stepError', { reason })}
        </div>
      ))}
    </>
  );
}

export function Typing() {
  return (
    <span className="typing">
      <i />
      <i />
      <i />
    </span>
  );
}

export function Composer({ attachments, busy, blocked = false, label, placeholder, above, onSend, onStop }: { attachments: Attachments | null; busy: boolean; blocked?: boolean; label: string; placeholder: string; above?: ReactNode; onSend: (question: string) => void; onStop?: () => void }) {
  const t = useTranslator();
  const [input, setInput] = useState('');
  const ready = !busy && !blocked && !attachments?.busy && !overLimit(input) && Boolean(input.trim() || attachments?.ids.length);
  const submit = () => {
    if (!ready) return;
    onSend(input.trim());
    setInput('');
  };
  return (
    <form
      className="composer is-rich"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {above}
      {attachments ? <AttachmentList attachments={attachments} /> : null}
      <div className="composer-row">
        {attachments ? <AttachButton attachments={attachments} icon /> : null}
        <textarea
          className="textarea"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={placeholder}
          aria-label={label}
          onPaste={(event) => {
            if (attachments) filesPasted(event, attachments);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        {busy && onStop ? (
          <button type="button" className="btn" onClick={onStop} title={t('assistant.stop')} aria-label={t('assistant.stop')}>
            <Icon name="stop" size={16} />
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!ready} title={t('assistant.send')} aria-label={t('assistant.send')}>
            <Icon name="send" size={16} />
          </button>
        )}
      </div>
      <ClaudeTextCount value={input} />
    </form>
  );
}
