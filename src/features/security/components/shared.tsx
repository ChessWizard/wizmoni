'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SecurityKind } from '@/core/security/inventory';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { SecurityRow } from '@/services/security/scan';
import type { SecurityResult } from '../actions';
import { acceptSecurityItemAction, reopenSecurityItemAction } from '../actions';

export const KIND_ICON: Record<SecurityKind, IconName> = {
  'open-port': 'globe',
  'sa-key': 'key',
  'user-credential': 'users',
  'client-cert': 'lock',
  'ca-cert': 'shield',
  token: 'key',
  'ingest-token': 'upload',
  'secret-age': 'lock',
};

export const ACCEPT_OPTIONS = [30, 90, 180, 365, null] as const;

export function isoDay(at: number | null | undefined): string {
  return at === null || at === undefined ? '—' : new Date(at).toISOString().slice(0, 10);
}

export function portText(detail: Record<string, unknown>): string {
  if (detail.allPorts) return 'all';
  const ports = Array.isArray(detail.ports) ? (detail.ports as { from: number; to: number }[]) : [];
  return [...new Set(ports.map((port) => (port.from === port.to ? String(port.from) : `${port.from}-${port.to}`)))].join(', ');
}

export function useReason() {
  const t = useTranslator();
  return (row: SecurityRow): string => {
    if (row.state === 'exposed') return t('security.reason.exposed', { ports: portText(row.detail), rule: String(row.detail.rule ?? '') });
    if (row.state === 'expired') return row.detail.disabled ? t('security.reason.disabled') : t('security.reason.expired', { date: isoDay(row.expiresAt) });
    if (row.state === 'expiring') return t('security.reason.expiring', { date: isoDay(row.expiresAt), days: row.daysLeft ?? 0 });
    if (row.state === 'rotation') return t('security.reason.rotation', { age: row.ageDays ?? 0, limit: row.limitDays ?? 0 });
    if (row.state === 'personal') return t('security.reason.personal');
    if (row.expiresAt !== null) return t('security.reason.validUntil', { date: isoDay(row.expiresAt), days: row.daysLeft ?? 0 });
    if (row.ageDays !== null) return t('security.reason.age', { age: row.ageDays });
    return t('security.reason.ok');
  };
}

export function StateChip({ row }: { row: SecurityRow }) {
  const t = useTranslator();
  if (row.accepted) return <Chip tone="muted">{t('security.state.accepted')}</Chip>;
  return <Chip tone={row.severity === 'CRIT' ? 'crit' : row.severity === 'WARN' ? 'warn' : 'ok'}>{t(`security.state.${row.state}`)}</Chip>;
}

export function AcceptDialog({ projectId, row, onClose }: { projectId: string; row: SecurityRow; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [days, setDays] = useState<string>('90');
  const [result, setResult] = useState<SecurityResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.accept.title', { name: row.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const outcome = await acceptSecurityItemAction(projectId, row.id, { note, days: days === 'never' ? null : Number(days) });
                setResult(outcome);
                if ('ok' in outcome) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {t('security.accept.submit')}
          </button>
        </>
      }
    >
      <p className="small muted">{t('security.accept.body')}</p>
      <div className="field">
        <label htmlFor="security-note">{t('security.accept.note')}</label>
        <textarea id="security-note" className="input" rows={3} maxLength={500} value={note} placeholder={t('security.accept.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="security-days">{t('security.accept.until')}</label>
        <SelectBox id="security-days" className="select" value={days} onChange={(event) => setDays(event.target.value)}>
          {ACCEPT_OPTIONS.map((option) => (
            <option key={option ?? 'never'} value={option === null ? 'never' : String(option)}>
              {option === null ? t('security.accept.never') : t('security.accept.days', { days: option })}
            </option>
          ))}
        </SelectBox>
      </div>
      {result && 'error' in result ? <div className="error-text small">{t(result.error as MessageKey)}</div> : null}
    </Modal>
  );
}

export function AcceptControls({ projectId, row, onAccept }: { projectId: string; row: SecurityRow; onAccept: (row: SecurityRow) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!allowed('security.findings')) return null;
  if (row.accepted || row.acceptedAt !== null) {
    return (
      <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => { await reopenSecurityItemAction(projectId, row.id); router.refresh(); })}>
        <Icon name="refresh" size={13} />
        {t('security.reopen')}
      </button>
    );
  }
  if (row.severity === 'OK') return null;
  return (
    <button type="button" className="btn btn-sm btn-ghost" onClick={() => onAccept(row)}>
      <Icon name="check" size={13} />
      {t('security.accept.open')}
    </button>
  );
}

export function AcceptedNote({ row }: { row: SecurityRow }) {
  const t = useTranslator();
  if (row.acceptedAt === null) return null;
  return (
    <div className="xs faint">
      {row.accepted
        ? t('security.acceptedBy', { by: row.acceptedBy ?? '—', date: isoDay(row.acceptedAt), until: row.acceptedUntil === null ? t('security.accept.never') : isoDay(row.acceptedUntil) })
        : t('security.acceptLapsed', { date: isoDay(row.acceptedUntil) })}
      {row.note ? ` — “${row.note}”` : ''}
    </div>
  );
}
