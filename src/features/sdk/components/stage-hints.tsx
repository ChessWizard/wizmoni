'use client';

import type { Device } from '@/core/sdk/setup';
import type { Settings } from '@/core/sdk/settings';
import { useTranslator } from '@/shared/i18n/provider';
import { Notice } from '@/shared/ui/primitives';

export function StageHints({ settings, device, isPlacing, onPlaced }: { settings: Settings; device: Device; isPlacing: boolean; onPlaced: () => void }) {
  const t = useTranslator();
  const isElsewhere = (settings.devices === 'phone' && device === 'desktop') || (settings.devices === 'desktop' && device === 'phone');
  return (
    <>
      {isPlacing ? (
        <Notice tone="info">
          <span className="row wrap">
            <span className="grow">{t('sdk.place.hint')}</span>
            <button type="button" className="btn btn-sm btn-primary" onClick={onPlaced}>
              {t('sdk.place.done')}
            </button>
          </span>
        </Notice>
      ) : null}
      {isElsewhere ? <Notice tone="info">{t(settings.devices === 'phone' ? 'sdk.hint.phoneOnly' : 'sdk.hint.desktopOnly')}</Notice> : null}
      {Array.isArray(settings.pages) && settings.pages.length ? <Notice tone="info">{t('sdk.hint.pages')}</Notice> : null}
    </>
  );
}
