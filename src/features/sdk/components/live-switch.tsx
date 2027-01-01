'use client';

import type { SdkSubject } from '@/core/sdk/setup';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { Segmented } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import type { LiveSwitch as Live } from '../lib/use-live';

export const useMayLive = (): boolean => {
  const allowed = useAllowed();
  return allowed('sdk.live') && allowed('bots.try.live');
};

/** Whether the answers are made up here or come from the real bot. */
export function LiveSwitch({ bot, live }: { bot: SdkSubject | null; live: Live }) {
  const t = useTranslator();
  const may = useMayLive();
  if (!bot || !may) return null;
  return <Segmented value={live.isOn ? 'real' : 'made-up'} onChange={(value) => live.set(value === 'real')} options={[{ value: 'made-up', label: t('sdk.live.off') }, { value: 'real', label: t('sdk.live.on') }]} />;
}

export function LiveNotice({ bot, live }: { bot: SdkSubject | null; live: Live }) {
  const t = useTranslator();
  if (!bot || !live.isOn) return null;
  if (live.error) return <Notice tone="crit">{saidText(t, live.error)}</Notice>;
  return <Notice tone="warn">{t(live.live ? 'sdk.live.notice' : 'sdk.live.connecting', { name: bot.name })}</Notice>;
}
