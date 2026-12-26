'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useId, useState, useTransition } from 'react';
import type { CheckState, OwaspRisk, ScanArea } from '@/core/security/checks';
import { OWASP_URL, securityCheck } from '@/core/security/checks';
import type { AttackStage } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import type { ScanStatus } from '@/core/security/scans';
import type { Severity } from '@/core/rules/types';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { InlineMarkdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { ScanResultRow } from '@/services/security/scans';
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
  return (row: Pick<ScanResultRow, 'check' | 'state' | 'params' | 'reason' | 'resourceName' | 'rule'>): string => {
    if (row.state === 'fail') return say(`rule.${row.rule}.message`, { ...row.params, resource: row.resourceName }, row.check);
    if (row.reason) return say(`scan.reason.${row.reason}`, undefined, say(row.reason, undefined, row.reason));
    return '';
  };
}

export function useResultTitle() {
  const say = useDynamic();
  return (row: Pick<ScanResultRow, 'check' | 'state' | 'rule' | 'accepted'>): string => say(row.state === 'fail' ? `rule.${row.rule}.title` : `scan.check.${row.check}`, undefined, row.check);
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

export function FixList({ rule, count, params }: { rule: string; count: number; params: Record<string, string | number> }) {
  const say = useDynamic();
  const fixes = Array.from({ length: count }, (_, index) => say(`rule.${rule}.fix.${index + 1}`, params)).filter(Boolean);
  if (!fixes.length) return null;
  return (
    <ol className="sec-fixes">
      {fixes.map((fix, index) => (
        <li key={index}>
          <InlineMarkdown text={fix} />
        </li>
      ))}
    </ol>
  );
}

export function RiskDialog({ projectId, target, onClose }: { projectId: string; target: { resourceId: string | null; resourceName: string; check: string; rule: string }; onClose: () => void }) {
  const t = useTranslator();
  const say = useDynamic();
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
      title={t('security.accept.title', { name: `${target.resourceName}: ${say(`rule.${target.rule}.title`)}` })}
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

function valueText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.map(valueText).join(', ') : '—';
  if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${key}: ${valueText(item)}`).join(' · ');
  return String(value);
}

const HIDDEN_EVIDENCE = new Set(['findingIds', 'attackIds', 'rule']);

export function EvidenceList({ evidence }: { evidence: Record<string, unknown> }) {
  const entries = Object.entries(evidence).filter(([key]) => !HIDDEN_EVIDENCE.has(key));
  if (!entries.length) return null;
  return (
    <dl className="sec-evidence">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{Array.isArray(value) && value.length > 1 ? value.slice(0, 30).map((item, index) => <span key={index}>{valueText(item)}</span>) : valueText(value)}</dd>
        </div>
      ))}
    </dl>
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

export function areaOf(check: string): ScanArea {
  return securityCheck(check)?.area ?? 'configuration';
}

export function owaspOf(check: string): OwaspRisk | null {
  return securityCheck(check)?.owasp ?? null;
}

export function ResourceLink({ slug, id, name, children }: { slug: string; id: string | null; name: string; children?: ReactNode }) {
  return id ? <Link href={`/p/${slug}/resources/${id}/security`}>{children ?? name}</Link> : <span>{children ?? name}</span>;
}

export type { MessageKey };
