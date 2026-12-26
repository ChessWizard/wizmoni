'use client';

import { MAX_DESIGN_REFERENCE } from '@/core/bots/design';
import type { Attachments } from '@/features/claude-files/use-attachments';
import { AttachField } from '@/features/claude-files/components/attach';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Chip } from '@/shared/ui/primitives';

export function ReferenceField({ value, disabled, onChange, attachments, hint }: { value: string; disabled: boolean; onChange: (value: string) => void; attachments: Attachments; hint?: string }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack-xs">
      <AttachField attachments={attachments} disabled={disabled} hint={hint} />
      <details className="bot-drafter-reference">
        <summary>
          {t('bots.draft.reference')}
          {value ? <Chip tone="accent">{t('bots.draft.referenceSize', { count: format.number(value.length) })}</Chip> : null}
        </summary>
        <div className="field">
          <textarea className="textarea mono" rows={6} maxLength={MAX_DESIGN_REFERENCE} value={value} disabled={disabled} aria-label={t('bots.draft.reference')} placeholder={t('bots.design.referencePlaceholder')} onChange={(event) => onChange(event.target.value)} />
          <span className="hint">{t('bots.design.referenceHint')}</span>
        </div>
      </details>
    </div>
  );
}
