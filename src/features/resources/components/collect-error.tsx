'use client';

import type { FailureClass } from '@/core/insights/reach';
import { accessGap, classifyFailure } from '@/core/insights/reach';
import { useTranslator } from '@/shared/i18n/provider';
import { Notice } from '@/shared/ui/primitives';

export function gapOf(error: string): Extract<FailureClass, 'agent' | 'policy'> | null {
  const failure = classifyFailure(error);
  return accessGap(failure) ? (failure as 'agent' | 'policy') : null;
}

export function CollectNotice({ error }: { error: string | null }) {
  const t = useTranslator();
  return error && !gapOf(error) ? <Notice tone="crit">{t('resources.lastError', { error })}</Notice> : null;
}

export function GapLine({ error }: { error: string | null }) {
  const t = useTranslator();
  const gap = error ? gapOf(error) : null;
  return gap ? <div className="muted xs trunc">{t(`remote.card.${gap}`)}</div> : null;
}

export function CollectLine({ error }: { error: string | null }) {
  if (!error) return null;
  return gapOf(error) ? (
    <GapLine error={error} />
  ) : (
    <div className="error-text xs trunc" title={error}>
      {error}
    </div>
  );
}
