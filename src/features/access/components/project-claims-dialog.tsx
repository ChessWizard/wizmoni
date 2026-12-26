'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ClaimOverrides, Claims } from '@/core/auth/claims';
import { PROJECT_AREAS, claimChanges, featureChanges, overridesOn } from '@/core/auth/claims';
import { sameClaims } from '@/core/auth/drafts';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { ClaimTree } from './claim-tree';

export function ProjectClaimsDialog({
  title,
  lede,
  base,
  value,
  own,
  limits,
  pending,
  disabled,
  result,
  confirmLabel,
  onClose,
  onSave,
}: {
  title: ReactNode;
  lede: ReactNode;
  base: Claims;
  value: ClaimOverrides;
  own: Claims;
  limits?: ClaimOverrides;
  pending?: boolean;
  disabled?: boolean;
  result?: ReactNode;
  confirmLabel: string;
  onClose: () => void;
  onSave: (overrides: ClaimOverrides) => void;
}) {
  const t = useTranslator();
  const saved: Claims = { ...base, ...value };
  const [draft, setDraft] = useState<Claims>(saved);
  const count = claimChanges(saved, draft).length + featureChanges(saved, draft).length;
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={title}
      footer={
        <>
          {result}
          {sameClaims(draft, base) || disabled ? null : (
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setDraft(base)}>
              {t('claims.tree.resetAll')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {disabled ? t('common.close') : t('common.cancel')}
          </button>
          {disabled ? null : (
            <button type="button" className="btn btn-primary" disabled={pending || count === 0} onClick={() => onSave(overridesOn(base, draft))}>
              <Icon name={pending ? 'refresh' : 'check'} size={14} className={pending ? 'spin' : undefined} />
              {confirmLabel}
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{lede}</p>
        <ClaimTree claims={draft} base={base} own={own} baselines={[base, saved]} areas={PROJECT_AREAS} limits={limits} disabled={disabled || pending} onChange={setDraft} />
      </div>
    </Modal>
  );
}
