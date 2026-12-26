'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FlowForm } from '@/core/botflow/model';
import type { AdvicePayload, AdviceStepView } from '@/core/bots/advice';
import { describeError } from '@/core/format/errors';
import type { AdvisorData } from '@/services/bots/advisor';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { advisorAction } from '../advisor-actions';
import { Advisor } from './advisor';

export function AdvisorPane({ botId, flowId, form, locale, hold, onApplyFlow, onStep }: { botId: string; flowId: string; form: FlowForm; locale: Locale; hold: (payload: AdvicePayload) => MessageKey | null; onApplyFlow: (next: FlowForm) => void; onStep: (step: AdviceStepView) => void }) {
  const t = useTranslator();
  const [data, setData] = useState<AdvisorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await advisorAction({ botId, flowId }));
      setError(null);
    } catch (failed) {
      setError(describeError(failed));
    }
  }, [botId, flowId]);
  useEffect(() => {
    let live = true;
    advisorAction({ botId, flowId })
      .then((found) => {
        if (live) setData(found);
      })
      .catch((failed: unknown) => {
        if (live) setError(describeError(failed));
      });
    return () => {
      live = false;
    };
  }, [botId, flowId]);

  if (!data)
    return error ? (
      <Notice tone="crit">{error}</Notice>
    ) : (
      <div className="bf-clean" role="status">
        <Icon name="refresh" size={18} className="spin" />
        <p className="small muted">{t('bots.advisor.loading')}</p>
      </div>
    );
  return (
    <Advisor
      data={data}
      locale={locale}
      pane
      form={form}
      hold={hold}
      onApplyFlow={onApplyFlow}
      onChanged={(step) => {
        if (step) onStep(step);
        void load();
      }}
    />
  );
}
