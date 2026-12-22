'use client';

import { describeError } from '@/core/format/errors';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { ConfirmButton } from '@/shared/ui/interactive';
import { saveAppearanceAction } from '../actions';
import { useAppearance } from './appearance-provider';

function ApplyLookButton() {
  const t = useTranslator();
  const { look, mode, published } = useAppearance();
  const name = t(`look.${look}.name`);
  const apply = async () => {
    const next = { look, mode };
    const result = await saveAppearanceAction(next).catch((failed: unknown) => ({ error: describeError(failed) }));
    if (result && 'error' in result) throw new Error(hasKey(result.error) ? t(result.error as MessageKey) : result.error);
    published(next);
  };
  return (
    <ConfirmButton
      small
      variant="primary"
      icon="check"
      label={t('appearance.applyAll')}
      title={t('appearance.applyTitle', { name })}
      body={t('appearance.applyBody')}
      confirmLabel={t('appearance.applyAll')}
      onConfirm={apply}
    />
  );
}

export function LookBar() {
  const t = useTranslator();
  const { preview, tryLook } = useAppearance();
  if (!preview) return null;
  return (
    <div className="look-bar" role="status">
      <span className="look-bar-text">{t('appearance.previewing', { name: t(`look.${preview}.name`) })}</span>
      <button type="button" className="btn btn-sm" onClick={() => tryLook(null)}>
        {t('appearance.stopPreview')}
      </button>
      <ApplyLookButton />
    </div>
  );
}
