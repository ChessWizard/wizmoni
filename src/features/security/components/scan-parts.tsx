'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Severity } from '@/core/rules/types';
import type { PlanStep, PlanTerm, Posture, ScanScope } from '@/core/security/scans';
import { PLAN_TERMS } from '@/core/security/scans';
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
import { AREA_ICON, FixList, OwaspTag, ResourceLink, RiskDialog, SCAN_STATUS_TONE, useDynamic } from './scan-bits';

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

const TERM_ICON = { now: 'alert', week: 'calendar', later: 'clock' } as const;

function PlanItem({ projectId, slug, step, fixes, showResource }: { projectId: string; slug: string; step: PlanStep; fixes: Record<string, number>; showResource: boolean }) {
  const t = useTranslator();
  const say = useDynamic();
  const allowed = useAllowed();
  const [open, setOpen] = useState(false);
  const [accepting, setAccepting] = useState<PlanStep['targets'][number] | null>(null);
  const first = step.targets[0];
  const rule = typeof first.params.rule === 'string' ? first.params.rule : step.check;
  return (
    <li className="sec-step">
      <button type="button" className="sec-step-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <SeverityChip severity={step.severity} />
        <span className="sec-step-title">
          <b>{say(`rule.${rule}.title`)}</b>
          <span className="xs muted">{showResource ? step.targets.slice(0, 4).map((target) => target.resourceName).join(', ') + (step.targets.length > 4 ? ` +${step.targets.length - 4}` : '') : t(`scan.area.${step.area}`)}</span>
        </span>
        <Icon name="chevron" size={14} className={open ? 'sec-turn' : undefined} />
      </button>
      {open ? (
        <div className="sec-step-body stack">
          <p className="small">{say(`rule.${rule}.about`, first.params)}</p>
          <FixList rule={rule} count={fixes[rule] ?? step.fixes} params={{ ...first.params, resource: first.resourceName }} />
          <ul className="sec-targets">
            {step.targets.map((target) => (
              <li key={`${target.resourceId}|${target.subject}`}>
                <span className="grow small break">
                  {showResource ? (
                    <>
                      <ResourceLink slug={slug} id={target.resourceId} name={target.resourceName} />
                      {' — '}
                    </>
                  ) : null}
                  {say(`rule.${typeof target.params.rule === 'string' ? target.params.rule : step.check}.message`, { ...target.params, resource: target.resourceName })}
                </span>
                <span className="row" style={{ gap: 4 }}>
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
                </span>
              </li>
            ))}
          </ul>
          <div className="row wrap" style={{ gap: 6 }}>
            <Chip tone="muted">{t(`scan.area.${step.area}`)}</Chip>
            {step.owasp ? <span className="xs muted">{t('security.plan.owasp', { risk: `${step.owasp} ${say(`scan.owasp.${step.owasp}`)}` })}</span> : null}
          </div>
        </div>
      ) : null}
      {accepting ? <RiskDialog projectId={projectId} target={{ resourceId: accepting.resourceId, resourceName: accepting.resourceName, check: step.check, rule }} onClose={() => setAccepting(null)} /> : null}
    </li>
  );
}

export function PlanList({ projectId, slug, plan, fixes, showResource = true, scanned }: { projectId: string; slug: string; plan: PlanStep[]; fixes: Record<string, number>; showResource?: boolean; scanned: boolean }) {
  const t = useTranslator();
  if (!scanned) return <Empty title={t('security.plan.notScanned')} body={t('security.plan.notScannedBody')} />;
  if (!plan.length) return <Empty title={t('security.plan.clean')} body={t('security.plan.cleanBody')} />;
  return (
    <div className="stack-lg">
      {PLAN_TERMS.map((term: PlanTerm) => {
        const steps = plan.filter((step) => step.term === term);
        if (!steps.length) return null;
        return (
          <section key={term} className="stack" style={{ gap: 8 }}>
            <h4 className="sec-term">
              <Icon name={TERM_ICON[term]} size={14} />
              {t(`scan.term.${term}`)}
              <span className="xs muted">{steps.length}</span>
            </h4>
            <ul className="sec-steps">
              {steps.map((step) => (
                <PlanItem key={step.check} projectId={projectId} slug={slug} step={step} fixes={fixes} showResource={showResource} />
              ))}
            </ul>
          </section>
        );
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
              </td>
              <td>
                <Chip tone={SCAN_STATUS_TONE[run.status]}>{run.status === 'PARTIAL' ? t('security.run.partial') : t(`scan.status.${run.status}`)}</Chip>
              </td>
              <td>
                <RunCounts run={run} />
              </td>
              <td className="num small hide-md">{format.number(run.resources)}</td>
              <td className="num small hide-md">{run.opened || run.resolved ? t('security.run.changes', { opened: run.opened, resolved: run.resolved }) : '—'}</td>
              <td className="num small hide-sm">{run.finishedAt ? format.duration(Math.max(1, Math.round((run.finishedAt - run.startedAt) / 1000))) : '—'}</td>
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
