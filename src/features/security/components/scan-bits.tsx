'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useId, useState, useTransition } from 'react';
import type { CheckState, OwaspRisk, ScanArea } from '@/core/security/checks';
import { OWASP_URL } from '@/core/security/checks';
import type { AttackStage } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import type { ScanResultRow, ScanStatus } from '@/core/security/scans';
import { resultMessage, resultTitle } from '@/core/security/results';
import type { Severity } from '@/core/rules/types';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { ScanActionResult } from '../scan-actions';
import { acceptRiskAction, withdrawRiskAction } from '../scan-actions';
import { ACCEPT_OPTIONS } from './shared';

export const AREA_ICON: Record<ScanArea, IconName> = { exposure: 'globe', access: 'users', encryption: 'lock', web: 'code', configuration: 'settings', updates: 'refresh', data: 'database', secrets: 'key', attacks: 'target' };

export const SEVERITY_TONE: Record<Severity, Tone> = { CRIT: 'crit', WARN: 'warn', INFO: 'info' };
export const SCAN_STATUS_TONE: Record<ScanStatus, Tone> = { RUNNING: 'info', SUCCEEDED: 'ok', PARTIAL: 'warn', FAILED: 'crit', CANCELLED: 'muted' };
export const STATE_TONE: Record<CheckState, Tone> = { pass: 'ok', fail: 'crit', error: 'warn', skip: 'muted' };
export const STAGE_TONE: Record<AttackStage, Tone> = { attempt: 'muted', answered: 'warn', breach: 'crit' };
export const ATTACK_STATUS_TONE: Record<AttackStatus, Tone> = { ACTIVE: 'crit', ENDED: 'muted', DISMISSED: 'muted' };

export function useDynamic() {
  const locale = useLocale();
  return (key: string, params?: Record<string, string | number>, fallback = '') => translateDynamic(locale, key, params, fallback);
}

export function Outcome({ result }: { result: ScanActionResult | null }) {
  const say = useDynamic();
  if (!result) return null;
  return 'error' in result ? <div className="small error-text">{say(result.error, result.params, result.error)}</div> : <div className="small ok-text">{say(result.ok, result.params, result.ok)}</div>;
}

export function useResultText() {
  const say = useDynamic();
  return (row: Pick<ScanResultRow, 'check' | 'state' | 'params' | 'reason' | 'resourceName' | 'rule'>): string => resultMessage(row, say);
}

export function useResultTitle() {
  const say = useDynamic();
  return (row: Pick<ScanResultRow, 'check' | 'state' | 'rule' | 'params'>): string => resultTitle(row, say);
}

export function ResultChip({ row }: { row: Pick<ScanResultRow, 'state' | 'severity' | 'accepted'> }) {
  const t = useTranslator();
  if (row.accepted) return <Chip tone="muted">{t('security.state.accepted')}</Chip>;
  if (row.state === 'fail' && row.severity) return <Chip tone={SEVERITY_TONE[row.severity]}>{t(`severity.${row.severity}`)}</Chip>;
  return <Chip tone={STATE_TONE[row.state]}>{t(`scan.state.${row.state}`)}</Chip>;
}

export function OwaspTag({ risk }: { risk: OwaspRisk | string | null }) {
  const say = useDynamic();
  if (!risk) return null;
  return (
    <a className="sec-owasp" href={OWASP_URL} target="_blank" rel="noreferrer" title={say(`scan.owasp.${risk}`)}>
      {risk}
    </a>
  );
}

/** The same mark without the link, for places that are buttons themselves. */
export function OwaspMark({ risk }: { risk: string | null }) {
  const say = useDynamic();
  return risk ? (
    <span className="sec-owasp hide-sm" title={say(`scan.owasp.${risk}`)}>
      {risk}
    </span>
  ) : null;
}

export function RiskDialog({ projectId, target, onClose }: { projectId: string; target: { resourceId: string | null; resourceName: string; check: string; title: string }; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const id = useId();
  const [note, setNote] = useState('');
  const [days, setDays] = useState('90');
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.accept.title', { name: `${target.resourceName}: ${target.title}` })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || note.trim().length < 3}
            onClick={() =>
              start(async () => {
                const outcome = await acceptRiskAction(projectId, { resourceId: target.resourceId, check: target.check, note, days: days === 'never' ? null : Number(days) });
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
      <p className="small muted">{t('security.risk.body')}</p>
      <div className="field">
        <label htmlFor={`${id}-note`}>{t('security.accept.note')}</label>
        <textarea id={`${id}-note`} className="input" rows={3} maxLength={500} value={note} placeholder={t('security.accept.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-days`}>{t('security.accept.until')}</label>
        <SelectBox id={`${id}-days`} className="select" value={days} onChange={(event) => setDays(event.target.value)}>
          {ACCEPT_OPTIONS.map((option) => (
            <option key={option ?? 'never'} value={option === null ? 'never' : String(option)}>
              {option === null ? t('security.accept.never') : t('security.accept.days', { days: option })}
            </option>
          ))}
        </SelectBox>
      </div>
      {result && 'error' in result ? <Outcome result={result} /> : null}
    </Modal>
  );
}

export function RiskControls({ projectId, row, onAccept }: { projectId: string; row: Pick<ScanResultRow, 'state' | 'accepted' | 'resourceId' | 'resourceName' | 'check'>; onAccept: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!allowed('security.findings') || row.state !== 'fail') return null;
  if (row.accepted) {
    return (
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await withdrawRiskAction(projectId, { resourceId: row.resourceId, check: row.check });
            router.refresh();
          })
        }
      >
        <Icon name="refresh" size={13} />
        {t('security.reopen')}
      </button>
    );
  }
  return (
    <button type="button" className="btn btn-sm btn-ghost" onClick={onAccept}>
      <Icon name="check" size={13} />
      {t('security.accept.open')}
    </button>
  );
}

export function AreaLabel({ area }: { area: ScanArea }) {
  const t = useTranslator();
  return (
    <span className="row" style={{ gap: 6 }}>
      <Icon name={AREA_ICON[area]} size={14} />
      {t(`scan.area.${area}`)}
    </span>
  );
}

/** A sentence that opens with the name of its resource shows the name once, as the link. */
export function NamedText({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  const opens = Boolean(name) && text.startsWith(name);
  return (
    <>
      <b>{children}</b>
      {opens ? text.slice(name.length) : text ? ` — ${text}` : null}
    </>
  );
}

export function ResourceLink({ slug, id, name, children }: { slug: string; id: string | null; name: string; children?: ReactNode }) {
  return id ? <Link href={`/p/${slug}/resources/${id}/security`}>{children ?? name}</Link> : <span>{children ?? name}</span>;
}

export type { MessageKey };
