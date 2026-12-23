'use client';

import { useRef, useState } from 'react';
import { MAX_DESIGN_PDF_BYTES, MAX_DESIGN_REFERENCE } from '@/core/bots/design';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';

const TEXT_FILES = '.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.html,.xml,text/*';

export interface PdfAttachment {
  name: string;
  data: string;
  bytes: number;
}

function base64Of(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result.slice(reader.result.indexOf(',') + 1) : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

export function ReferenceField({
  value,
  disabled,
  onChange,
  pdf,
  hint,
  open,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  pdf?: { file: PdfAttachment | null; onChange: (file: PdfAttachment | null) => void };
  hint?: string;
  open?: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const input = useRef<HTMLInputElement | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const read = async (file: File | undefined) => {
    if (!file) return;
    if (input.current) input.current.value = '';
    if (pdf && isPdf(file)) {
      if (file.size > MAX_DESIGN_PDF_BYTES) return setProblem('botflow.claude.pdfSize');
      const data = await base64Of(file);
      if (!data || !data.startsWith('JVBER')) return setProblem('bots.draft.fileUnreadable');
      setProblem(null);
      pdf.onChange({ name: file.name, data, bytes: file.size });
      return;
    }
    const text = await file.text().catch(() => null);
    if (text === null || text.includes('\0') || text.includes('\uFFFD')) return setProblem('bots.draft.fileUnreadable');
    const next = value.trim() ? `${value.trimEnd()}\n\n${text.trim()}` : text.trim();
    if (next.length > MAX_DESIGN_REFERENCE) return setProblem('bots.design.error.reference');
    setProblem(null);
    onChange(next);
  };
  return (
    <details className="bot-drafter-reference" open={open}>
      <summary>
        {t('bots.draft.reference')}
        {value ? <Chip tone="accent">{t('bots.draft.referenceSize', { count: format.number(value.length) })}</Chip> : null}
        {pdf?.file ? <Chip tone="accent">{pdf.file.name}</Chip> : null}
      </summary>
      <div className="field">
        <textarea className="textarea mono" rows={6} maxLength={MAX_DESIGN_REFERENCE} value={value} disabled={disabled} aria-label={t('bots.draft.reference')} placeholder={t('bots.design.referencePlaceholder')} onChange={(event) => onChange(event.target.value)} />
        <div className="row wrap">
          <input ref={input} type="file" accept={pdf ? `${TEXT_FILES},.pdf,application/pdf` : TEXT_FILES} hidden onChange={(event) => void read(event.target.files?.[0])} />
          <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => input.current?.click()}>
            <Icon name="upload" size={13} />
            {t('bots.draft.file')}
          </button>
          <span className="hint">{hint ?? t('bots.design.referenceHint')}</span>
        </div>
        {pdf?.file ? (
          <div className="row wrap">
            <Icon name="file" size={14} />
            <span className="small trunc">{pdf.file.name}</span>
            <span className="xs muted">{t('botflow.claude.pdfBytes', { size: format.number(Math.max(1, Math.round(pdf.file.bytes / 1024))) })}</span>
            <button type="button" className="btn btn-sm btn-ghost" disabled={disabled} aria-label={t('botflow.claude.pdfRemove', { name: pdf.file.name })} onClick={() => pdf.onChange(null)}>
              <Icon name="x" size={13} />
              {t('bots.access.remove')}
            </button>
          </div>
        ) : null}
        {problem ? <span className="error-text small">{t(problem)}</span> : null}
      </div>
    </details>
  );
}
