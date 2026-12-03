'use client';

import { useState } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { ConfirmButton } from '@/shared/ui/interactive';
import { scaleWorkerAction } from '../actions';

/** Set how many instances a worker or an API runs, after a confirmation that names the current and the new count. */
export function ScaleControl({ workerId, current }: { workerId: string; current: number | null }) {
  const t = useTranslator();
  const [value, setValue] = useState<number>(current ?? 1);
  return (
    <div className="row wrap">
      <input className="input" type="number" min={0} max={1000} value={value} onChange={(event) => setValue(Number(event.target.value))} style={{ width: 100 }} />
      <ConfirmButton
        label={t('worker.scale.button')}
        icon="zap"
        variant="primary"
        title={t('worker.scale.title', { count: value })}
        body={t('worker.scale.body', { from: current ?? '—', to: value })}
        confirmLabel={t('worker.scale.confirm')}
        onConfirm={() => scaleWorkerAction(workerId, value)}
      />
    </div>
  );
}
