'use client';

import { useState } from 'react';
import { canScale } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { scaleNotes } from '@/core/workers/scaling';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { ConfirmButton } from '@/shared/ui/interactive';
import { ButtonLink } from '@/shared/ui/primitives';
import { scaleWorkerAction } from '../actions';

/** Set how many instances a worker or an API runs, after a confirmation that names the current and the new count. */
function ScaleControl({ workerId, platform, info, current }: { workerId: string; platform: string; info: PlatformInfo; current: number | null }) {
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
        body={
          <span className="stack">
            <span>{t('worker.scale.body', { from: current ?? '—', to: value })}</span>
            {scaleNotes(platform, info, value).map((note) => (
              <span key={note.code}>{t(`worker.scale.${note.code}`, note.params)}</span>
            ))}
          </span>
        }
        confirmLabel={t('worker.scale.confirm')}
        onConfirm={() => scaleWorkerAction(workerId, value)}
      />
    </div>
  );
}

function ScaledElsewhere({ href }: { href: string | null }) {
  const t = useTranslator();
  return (
    <>
      <span className="muted small">{t('remote.place.scale')}</span>
      {href ? (
        <div className="row">
          <ButtonLink href={href} small icon="server">
            {t('onprem.tab.remote')}
          </ButtonLink>
        </div>
      ) : null}
    </>
  );
}

/** The number of instances and the way to change it, where the platform takes a number and the service was found there. */
export function ScalePart({ id, platform, info, current, elsewhere }: { id: string; platform: string; info: PlatformInfo; current: number | null; elsewhere: { href: string | null } | null }) {
  const allowed = useAllowed();
  const t = useTranslator();
  if (!allowed('resources.scale') || !canScale(platform) || info.job || info.note?.code === 'missing') return null;
  return (
    <div className="stack" style={{ marginTop: 14 }}>
      <span className="label">{t('worker.scale.label')}</span>
      {elsewhere ? <ScaledElsewhere href={elsewhere.href} /> : <ScaleControl workerId={id} platform={platform} info={info} current={current} />}
    </div>
  );
}
