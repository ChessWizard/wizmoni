'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Severity } from '@/core/rules/types';
import type { PlanStep, PlanTarget, PlanTerm, Posture, ScanScope } from '@/core/security/scans';
import { PLAN_TERMS, stepKey } from '@/core/security/scans';
import { resultTitle } from '@/core/security/results';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { Chip, Empty } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import type { ScanRunRow } from '@/services/security/scans';
import { cancelScanAction } from '../scan-actions';
import { ProblemDetail } from './problem-parts';
import { ReportLinks } from './report-parts';
import { AREA_ICON, OwaspMark, OwaspTag, RiskDialog, SCAN_STATUS_TONE, useDynamic } from './scan-bits';

const RING_TONE: Record<Severity | 'OK', string> = { CRIT: 'var(--crit)', WARN: 'var(--warn)', INFO: 'var(--info)', OK: 'var(--ok)' };

export function PostureRing({ posture, size = 148 }: { posture: Posture; size?: number }) {
  const t = useTranslator();
  const format = useFormat();
  const radius = size / 2 - 10;
  const round = 2 * Math.PI * radius;
  const share = posture.share;
  const tone = posture.crit ? 'CRIT' : posture.warn ? 'WARN' : 'OK';
  return (
    <svg className="gauge sec-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={share === null ? t('security.posture.none') : t('security.posture.ring', { share: format.percent(share, 0) })}>
      <circle className="track" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth="11" />
      {share === null ? null : (
        <circle className="value" cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={RING_TONE[tone]} strokeWidth="11" strokeLinecap="round" strokeDasharray={round} strokeDashoffset={round * (1 - share)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      )}
      <text x="50%" y="48%" textAnchor="middle" fill="var(--text-1)" fontSize="26" fontWeight="600">
        {share === null ? '—' : format.percent(share, 0)}
      </text>
      <text x="50%" y="63%" textAnchor="middle" fill="var(--text-3)" fontSize="11">
        {t('security.posture.passed')}
      </text>
    </svg>
  );
}

export function AreaBars({ posture }: { posture: Posture }) {
  const t = useTranslator();
  const format = useFormat();
  if (!posture.areas.length) return <p className="small muted">{t('security.posture.none')}</p>;
  return (
    <ul className="sec-areas">
      {posture.areas.map((item) => {
        const total = item.passed + item.failed;
        return (
          <li key={item.area}>
            <span className="sec-area-name">
              <Icon name={AREA_ICON[item.area]} size={14} />
              {t(`scan.area.${item.area}`)}
            </span>
            <span className="sec-bar" role="img" aria-label={t('security.posture.areaShare', { passed: item.passed, total })}>
              <span className={cn('sec-bar-fill', item.worst === 'CRIT' ? 'crit' : item.worst === 'WARN' ? 'warn' : item.worst ? 'info' : 'ok')} style={{ width: `${(item.passed / total) * 100}%` }} />
            </span>
            <span className="xs muted num">
              {format.number(item.passed)}/{format.number(total)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function OwaspGrid({ posture }: { posture: Posture }) {
  const t = useTranslator();
  const say = useDynamic();
  if (!posture.owasp.length) return <p className="small muted">{t('security.posture.none')}</p>;
  return (
    <ul className="sec-owasp-list">
      {posture.owasp.map((item) => (
        <li key={item.risk} data-tone={item.worst === 'CRIT' ? 'crit' : item.worst === 'WARN' ? 'warn' : item.worst ? 'info' : 'ok'}>
          <OwaspTag risk={item.risk} />
          <span className="grow small">{say(`scan.owasp.${item.risk}`)}</span>
          <span className="xs muted">{item.failed ? t('security.posture.openCount', { count: item.failed }) : t('scan.state.pass')}</span>
        </li>
      ))}
    </ul>
  );
}

const STEPS_AT_ONCE = 10;
const TERM_ICON = { now: 'alert', week: 'calendar', later: 'clock' } as const;

function PlanItem({ projectId, slug, step, showResource }: { projectId: string; slug: string; step: PlanStep; showResource: boolean }) {
  const t = useTranslator();
  const say = useDynamic();
  const allowed = useAllowed();
  const [open, setOpen] = useState(false);
  const [accepting, setAccepting] = useState<PlanTarget | null>(null);
  const title = resultTitle({ check: step.check, rule: step.rule, state: 'fail', params: step.targets[0].params }, say);
  const names = [...new Set(step.targets.map((target) => (target.resourceId === null ? t('security.result.project') : target.resourceName)))];
  return (
    <li className="sec-step">
      <button type="button" className="sec-step-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <SeverityChip severity={step.severity} />
        <span className="sec-step-title">
          <b>{title}</b>
          <span className="xs muted">{showResource ? names.slice(0, 4).join(', ') + (names.length > 4 ? ` +${names.length - 4}` : '') : t(`scan.area.${step.area}`)}</span>
        </span>
        <OwaspMark risk={step.owasp} />
        <Icon name="chevron" size={14} className={open ? 'sec-turn' : undefined} />
      </button>
      {open ? (
        <div className="sec-step-body">
          <ProblemDetail
            slug={slug}
            step={step}
            showResource={showResource}
            actions={(target) => (
              <>
                {target.findingId ? (
                  <Link className="btn btn-sm btn-ghost" href={`/p/${slug}/insights?f=${target.findingId}`}>
                    <Icon name="insights" size={13} />
                    {t('security.plan.finding')}
                  </Link>
                ) : null}
                {allowed('security.findings') ? (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAccepting(target)}>
                    <Icon name="check" size={13} />
                    {t('security.accept.open')}
                  </button>
                ) : null}
              </>
            )}
          />
        </div>
      ) : null}
      {accepting ? <RiskDialog projectId={projectId} target={{ resourceId: accepting.resourceId, resourceName: accepting.resourceName, check: step.check, title }} onClose={() => setAccepting(null)} /> : null}
    </li>
  );
}

function TermSteps({ projectId, slug, term, steps, showResource }: { projectId: string; slug: string; term: PlanTerm; steps: PlanStep[]; showResource: boolean }) {
  const t = useTranslator();
  const [all, setAll] = useState(false);
  const shown = all || steps.length <= STEPS_AT_ONCE + 2 ? steps : steps.slice(0, STEPS_AT_ONCE);
  return (
    <section className="stack" style={{ gap: 8 }}>
      <h4 className="sec-term">
        <Icon name={TERM_ICON[term]} size={14} />
        {t(`scan.term.${term}`)}
        <span className="xs muted">{steps.length}</span>
      </h4>
      <ul className="sec-steps">
        {shown.map((step) => (
          <PlanItem key={stepKey(step)} projectId={projectId} slug={slug} step={step} showResource={showResource} />
        ))}
      </ul>
      {shown.length < steps.length ? (
        <button type="button" className="btn btn-sm btn-ghost sec-add" onClick={() => setAll(true)}>
          {t('security.plan.showRest', { count: steps.length - shown.length })}
        </button>
      ) : null}
    </section>
  );
}

export function PlanList({ projectId, slug, plan, showResource = true, scanned }: { projectId: string; slug: string; plan: PlanStep[]; showResource?: boolean; scanned: boolean }) {
  const t = useTranslator();
  if (!scanned) return <Empty title={t('security.plan.notScanned')} body={t('security.plan.notScannedBody')} />;
  if (!plan.length) return <Empty title={t('security.plan.clean')} body={t('security.plan.cleanBody')} />;
  return (
    <div className="stack-lg">
      {PLAN_TERMS.map((term: PlanTerm) => {
        const steps = plan.filter((step) => step.term === term);
        return steps.length ? <TermSteps key={term} projectId={projectId} slug={slug} term={term} steps={steps} showResource={showResource} /> : null;
      })}
    </div>
  );
}

export function RunningScan({ projectId, slug, run }: { projectId: string; slug: string; run: ScanRunRow }) {
  const t = useTranslator();
  const say = useDynamic();
  const router = useRouter();
  const allowed = useAllowed();
  const share = run.resources ? run.scanned / run.resources : 0;
  return (
    <div className="sec-running" aria-live="polite">
      <Icon name="refresh" size={16} className="spin" />
      <div className="grow stack" style={{ gap: 4 }}>
        <div className="row spread wrap" style={{ gap: 8 }}>
          <Link href={`/p/${slug}/security/scans/${run.id}`}>
            <b>{say(run.name, undefined, run.name)}</b>
          </Link>
          <span className="xs muted">{run.resources ? t('security.scan.progress', { done: run.scanned, total: run.resources }) : t('security.scan.preparing')}</span>
        </div>
        <span className="sec-bar">
          <span className="sec-bar-fill info" style={{ width: `${Math.max(4, share * 100)}%` }} />
        </span>
      </div>
      {allowed('security.scans.run') ? (
        <ActionButton
          small
          variant="ghost"
          icon="stop"
          action={async () => {
            await cancelScanAction(projectId, run.id);
            router.refresh();
          }}
        >
          {t('security.scan.stop')}
        </ActionButton>
      ) : null}
    </div>
  );
}

export function RunCounts({ run }: { run: Pick<ScanRunRow, 'crit' | 'warn' | 'info' | 'passed'> }) {
  const t = useTranslator();
  return (
    <span className="row wrap" style={{ gap: 4 }}>
      {run.crit ? <Chip tone="crit" title={t('severity.CRIT')}>{run.crit}</Chip> : null}
      {run.warn ? <Chip tone="warn" title={t('severity.WARN')}>{run.warn}</Chip> : null}
      {run.info ? <Chip tone="info" title={t('severity.INFO')}>{run.info}</Chip> : null}
      <Chip tone="ok" title={t('scan.state.pass')}>{run.passed}</Chip>
    </span>
  );
}

export function RunTable({ slug, rows }: { slug: string; rows: ScanRunRow[] }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  return (
    <div className="table-wrap">
      <table className="table compact">
        <thead>
          <tr>
            <th>{t('security.run.col.scan')}</th>
            <th>{t('security.run.col.status')}</th>
            <th>{t('security.run.col.result')}</th>
            <th className="num hide-md">{t('security.run.col.resources')}</th>
            <th className="num hide-md">{t('security.run.col.changes')}</th>
            <th className="num hide-sm">{t('security.run.col.duration')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((run) => (
            <tr key={run.id}>
              <td>
                <Link href={`/p/${slug}/security/scans/${run.id}`}>{say(run.name, undefined, run.name)}</Link>
                <div className="xs faint">
                  {format.dateTime(run.startedAt)} · {t(`scan.trigger.${run.trigger}`)}
                  {run.by ? ` · ${run.by}` : ''}
                </div>
                <ReportLinks run={run} />
              </td>
              <td>
                <Chip tone={SCAN_STATUS_TONE[run.status]}>{run.status === 'PARTIAL' ? t('security.run.partial') : t(`scan.status.${run.status}`)}</Chip>
              </td>
              <td>
                <RunCounts run={run} />
              </td>
              <td className="num small hide-md">{format.number(run.resources)}</td>
              <td className="num small hide-md">{run.opened || run.resolved ? t('security.run.changes', { opened: run.opened, resolved: run.resolved }) : '—'}</td>
              <td className="num small hide-sm">{run.finishedAt && !run.source ? format.duration(Math.max(1, Math.round((run.finishedAt - run.startedAt) / 1000))) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ScopeChips({ scope, names }: { scope: ScanScope; names?: Record<string, string> }) {
  const t = useTranslator();
  return (
    <span className="row wrap" style={{ gap: 4 }}>
      <Chip tone="accent">{t(`scan.depth.${scope.depth}`)}</Chip>
      <Chip>{scope.resourceIds.length ? (scope.resourceIds.length === 1 && names?.[scope.resourceIds[0]] ? names[scope.resourceIds[0]] : t('security.scope.resources', { count: scope.resourceIds.length })) : scope.kinds.length ? scope.kinds.map((kind) => t(`kind.${kind}`)).join(', ') : t('security.scan.reach.project')}</Chip>
      <Chip>{scope.areas.length ? t('security.scope.areas', { count: scope.areas.length }) : t('security.scope.allAreas')}</Chip>
      {scope.off.length ? <Chip>{t('security.scan.offCount', { count: scope.off.length })}</Chip> : null}
    </span>
  );
}
