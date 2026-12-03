'use client';

import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import type { FormResult } from '../actions';

/** The outcome of a settings form: a translated line, and the raw detail when there is one. */
export function FormResultLine({ result }: { result: FormResult | null }) {
  const t = useTranslator();
  if (!result) return null;
  const failed = 'error' in result;
  const key = (failed ? result.error : result.ok) as MessageKey;
  return (
    <div className={failed ? 'error-text small' : 'ok-text small'}>
      {t(key)}
      {result.detail ? <span className="mono xs"> · {result.detail}</span> : null}
    </div>
  );
}
