'use client';

import { useState } from 'react';
import type { ColorMode, Look } from '@/core/appearance/looks';
import { COLOR_MODES, LOOKS } from '@/core/appearance/looks';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { ActionButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Panel } from '@/shared/ui/primitives';
import { saveAppearanceAction } from '../actions';
import { useAppearance } from './appearance-provider';
import { LookPreview } from './look-preview';

export interface AppearanceData {
  changedAt: number | null;
  changedBy: string | null;
}

const MODE_LABEL = { dark: 'settings.theme.dark', light: 'settings.theme.light', system: 'settings.theme.system' } as const;

export function AppearanceScreen({ data }: { data: AppearanceData }) {
  const t = useTranslator();
  const format = useFormat();
  const { look, saved, mode, preview, tryLook, published } = useAppearance();
  const [nextMode, setNextMode] = useState<ColorMode>(mode);
  const sample = { title: t('appearance.sample.title'), button: t('appearance.sample.button') };
  return (
    <div className="stack-lg">
      <Panel title={t('appearance.title')} icon="palette">
        <div className="stack">
          <p className="muted small">{t('appearance.lede')}</p>
          <div className="look-grid" role="group" aria-label={t('appearance.title')}>
            {LOOKS.map((item: Look) => (
              <button key={item} type="button" aria-pressed={look === item} className={cn('look-card', look === item && 'is-on')} onClick={() => tryLook(item)}>
                <span className="look-card-pair">
                  <LookPreview look={item} mode="dark" sample={sample} />
                  <LookPreview look={item} mode="light" sample={sample} />
                </span>
                <span className="look-card-text">
                  <span className="row wrap">
                    <b>{t(`look.${item}.name`)}</b>
                    {saved === item ? <Chip tone="ok">{t('appearance.inUse')}</Chip> : null}
                    {preview === item ? <Chip tone="info">{t('appearance.onlyYou')}</Chip> : null}
                  </span>
                  <span className="small muted">{t(`look.${item}.hint`)}</span>
                </span>
              </button>
            ))}
          </div>
          <p className="small muted" role="status">
            {preview ? t('appearance.trying', { name: t(`look.${preview}.name`) }) : data.changedAt ? t('appearance.changed', { name: data.changedBy ?? '—', at: format.dateTime(data.changedAt) }) : t('appearance.neverChanged')}
          </p>
        </div>
      </Panel>
      <Panel title={t('appearance.mode')} icon="moon">
        <div className="stack">
          <p className="muted small">{t('appearance.modeHint')}</p>
          <div className="row wrap">
            <Segmented value={nextMode} onChange={setNextMode} options={COLOR_MODES.map((value) => ({ value, label: t(MODE_LABEL[value]) }))} />
            <ActionButton
              icon="check"
              disabled={nextMode === mode}
              action={async () => {
                const next = { look: saved, mode: nextMode };
                const result = await saveAppearanceAction(next);
                if (result && 'error' in result) throw new Error(hasKey(result.error) ? t(result.error as MessageKey) : result.error);
                published(next);
              }}
            >
              {t('common.save')}
            </ActionButton>
          </div>
        </div>
      </Panel>
    </div>
  );
}
