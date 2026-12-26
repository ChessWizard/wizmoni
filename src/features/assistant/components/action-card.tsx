'use client';

import { useState, useTransition } from 'react';
import type { ActionStatus, ActionView } from '@/core/claude/console';
import { useAllowed } from '@/features/access/components/access-provider';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Chip } from '@/shared/ui/primitives';
import type { Tone } from '@/shared/ui/primitives';
import { decideAssistantActionAction } from '../change-actions';

const TONE: Record<ActionStatus, Tone> = { PENDING: 'accent', APPLYING: 'info', APPLIED: 'ok', REJECTED: 'muted', FAILED: 'crit', EXPIRED: 'muted' };

export function ActionCard({ action: initial }: { action: ActionView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [action, setAction] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const shown = (key: string | null) => (key ? translateDynamic(locale, key, undefined, key) : null);

  const decide = (decision: 'apply' | 'reject') =>
    start(async () => {
      setError(null);
      const result = await decideAssistantActionAction(action.id, decision);
      if ('error' in result) setError(result.error);
      else setAction(result.action);
    });

  return (
    <div className="action-card" data-action={action.id}>
      <div className="action-head">
        <Chip tone="accent">{t(`assistant.action.kind.${action.kind}` as MessageKey)}</Chip>
        <Chip tone={TONE[action.status]}>{t(`assistant.action.status.${action.status}` as MessageKey)}</Chip>
        {action.decidedAt ? <span className="faint xs">{format.ago(action.decidedAt)}</span> : null}
      </div>
      {action.preview.target ? <div className="action-target">{action.preview.target}</div> : null}
      {action.reason ? <div className="muted small">{action.reason}</div> : null}
      {action.preview.changes.length ? (
        <table>
          <tbody>
            {action.preview.changes.map((change) => (
              <tr key={change.field}>
                <td>
                  <code>{change.field}</code>
                </td>
                <td className="from">{change.from}</td>
                <td>→ {change.to}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {action.status === 'FAILED' && action.error ? <div className="notice crit small">{shown(action.error)}</div> : null}
      {error ? <div className="notice crit small">{shown(error)}</div> : null}
      {action.status === 'PENDING' ? (
        allowed('assistant.act') ? (
          <div className="row wrap">
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide('apply')}>
              {t('assistant.action.apply')}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => decide('reject')}>
              {t('assistant.action.reject')}
            </button>
            <span className="faint xs">{t('assistant.action.hint')}</span>
          </div>
        ) : (
          <span className="faint xs">{t('assistant.action.viewOnly')}</span>
        )
      ) : null}
    </div>
  );
}
