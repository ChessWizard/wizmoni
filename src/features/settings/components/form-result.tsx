'use client';

import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import type { FormResult } from '../actions';

/** The outcome of a settings form: a translated line, and the raw detail when there is one. */
export function FormResultLine({ result }: { result: FormResult | null }) {
  const t = useTranslator();
  if (!result) return null;
  const failed = 'error' in result;
  return (
    <div className={failed ? 'error-text small' : 'ok-text small'}>
      {saidText(t, failed ? result.error : result.ok)}
      {result.detail ? <span className="mono xs"> · {result.detail}</span> : null}
    </div>
  );
}
