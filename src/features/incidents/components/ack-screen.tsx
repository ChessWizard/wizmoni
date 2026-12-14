'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { LanguageSwitch } from '@/features/shell/components/language-switch';
import { IncidentStatusChip } from './shared';

type State = 'invalid' | 'expired' | 'open' | 'done';

export function AckScreen({
  token,
  brand,
  state,
  incident,
  forName,
}: {
  token: string;
  brand: BrandView;
  state: State;
  incident: { number: number; title: string; status: string; severity: 'INFO' | 'WARN' | 'CRIT'; project: string; path: string; startedAt: number } | null;
  forName: string | null;
}) {
  const t = useTranslator();
  const format = useFormat();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const confirm = () =>
    start(async () => {
      setError(null);
      const response = await fetch(withBasePath('/api/incidents/ack'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
      const result = (await response.json().catch(() => ({ error: 'ack.error.failed' }))) as { ok?: boolean; error?: string };
      if (result.ok) setDone(true);
      else setError(result.error ?? 'ack.error.failed');
    });
  return (
    <main className="auth-page">
      <div className="auth-corner">
        <LanguageSwitch />
      </div>
      <div className="panel auth-card stack-lg">
        <BrandLockup brand={brand} />
        <div className="stack" style={{ gap: 6 }}>
          <h1 className="title" style={{ fontSize: 'var(--text-xl)' }}>
            {t('ack.title')}
          </h1>
          {forName ? <span className="small muted">{t('ack.for', { name: forName })}</span> : null}
        </div>
        {incident ? (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row wrap" style={{ gap: 6 }}>
              <SeverityChip severity={incident.severity} />
              <IncidentStatusChip status={done && incident.status === 'OPEN' ? 'ACKNOWLEDGED' : incident.status} />
            </div>
            <b>
              <span className="faint mono">#{incident.number}</span> {incident.title}
            </b>
            <span className="small muted">
              {incident.project} · {t('incident.startedAgo', { ago: format.ago(incident.startedAt) })}
            </span>
          </div>
        ) : null}
        {state === 'invalid' ? <Notice tone="crit">{t('ack.invalid')}</Notice> : null}
        {state === 'expired' ? <Notice tone="warn">{t('ack.expired')}</Notice> : null}
        {state === 'open' && !done ? (
          <>
            <p className="small muted">{t('ack.lede')}</p>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={confirm}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
              {t('ack.confirm')}
            </button>
          </>
        ) : null}
        {state === 'done' ? <Notice tone="info">{t('ack.already')}</Notice> : null}
        {done ? <Notice tone="ok">{t('ack.done')}</Notice> : null}
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        {incident ? (
          <Link className="btn btn-ghost" href={incident.path}>
            <Icon name="external" size={14} />
            {t('ack.open')}
          </Link>
        ) : null}
      </div>
    </main>
  );
}
