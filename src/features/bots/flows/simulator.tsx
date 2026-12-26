'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { FlowView } from '@/core/botflow/model';
import { wholeFlow } from '@/core/botflow/part';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Phone } from '../try/phone';
import type { TryBot } from '../try/use-sim';
import { useKnownFlows, useSim } from '../try/use-sim';
import { Values } from '../try/values';

const NOTHING: Readonly<Record<string, string>> = {};

export function Simulator({ botId, flow, linked, bot, locale }: { botId: string; flow: FlowView; linked: readonly FlowView[]; bot: TryBot; locale: Locale }) {
  const t = useTranslator();
  const parts = useMemo(() => [wholeFlow(flow.id)], [flow.id]);
  const flows = useKnownFlows(botId, flow, linked, parts);
  const session = useSim({ botId, flows, parts, values: NOTHING, bot, locale, realRequest: false, realClaude: false });
  const [open, setOpen] = useState(false);
  const { start } = session;
  const began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    start();
  }, [start]);
  return (
    <div className="bf-sim">
      <div className="bf-sim-bar">
        <button type="button" className="btn btn-sm" disabled={session.busy} onClick={() => start()}>
          <Icon name="refresh" size={13} />
          {t('botflow.sim.restart')}
        </button>
        <button type="button" className={cn('btn btn-sm btn-ghost', open && 'is-on')} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <Icon name="braces" size={13} />
          {t('botflow.try.values')}
        </button>
      </div>
      {open ? (
        <div className="bf-sim-options">
          <Values values={session.values} />
        </div>
      ) : null}
      <Phone name={bot.name} session={session} clock={session.clock} label={t('botflow.sim.chat')} />
      <p className="hint">{t('botflow.sim.hint')}</p>
    </div>
  );
}
