'use client';

import { useMemo } from 'react';
import type { FlowStep, FlowView } from '@/core/botflow/model';
import { previewStep } from '@/core/botflow/sim';
import { formatFor } from '@/core/botflow/text';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { flowWords } from '../flow-words';
import { OutBubble } from './bubble';
import { SAMPLE_CONTACT } from '../try/use-sim';

const PREVIEW_AT = Date.UTC(2027, 0, 1, 7, 30);

export function StepPreview({ step, flow, bot, locale }: { step: FlowStep; flow: FlowView; bot: { name: string; timeZone: string }; locale: Locale }) {
  const t = useTranslator();
  const outs = useMemo(
    () => previewStep({ flows: new Map([[flow.id, flow]]), bot: bot.name, contact: SAMPLE_CONTACT, words: flowWords(locale), format: formatFor(locale, bot.timeZone), now: () => PREVIEW_AT, random: () => 0.5 }, flow, step),
    [step, flow, bot.name, bot.timeZone, locale],
  );
  if (!outs.length) return null;
  return (
    <section className="bf-preview" aria-label={t('botflow.preview.title')}>
      <h4>{t('botflow.preview.title')}</h4>
      <div className="wa-chat is-static">
        {outs.map((out, index) => (
          <OutBubble key={index} out={out} expand />
        ))}
      </div>
    </section>
  );
}
