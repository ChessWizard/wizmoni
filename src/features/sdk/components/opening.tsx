'use client';

import type { ReactNode } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import type { SdkOpening } from '../lib/use-sdk';

/** While a version is being read, and when it cannot be. */
export function OpeningNotice({ opening, version, pickers, onAgain }: { opening: SdkOpening; version: string; pickers?: ReactNode; onAgain: () => void }) {
  const t = useTranslator();
  return (
    <>
      {pickers ? (
        <div className="sdk-bar">
          <div className="sdk-bar-group">{pickers}</div>
        </div>
      ) : null}
      {opening.state === 'failed' ? (
        <Notice tone="crit">
          <div className="stack">
            <span>{t(`sdk.load.${opening.problem.code}`, { version })}</span>
            {opening.problem.about ? <code className="xs break">{opening.problem.about}</code> : null}
            <span>
              <button type="button" className="btn btn-sm" onClick={onAgain}>
                <Icon name="refresh" size={14} />
                {t('sdk.again')}
              </button>
            </span>
          </div>
        </Notice>
      ) : (
        <p className="sdk-opening muted" role="status">
          <Icon name="refresh" size={16} className="spin" />
          {t('sdk.opening', { version })}
        </p>
      )}
    </>
  );
}
