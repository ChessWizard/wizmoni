'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { CheckState, ScanArea } from '@/core/security/checks';
import { CHECK_STATES, SCAN_AREAS } from '@/core/security/checks';
import { owaspOfResult } from '@/core/security/results';
import { planOf, stepOf } from '@/core/security/scans';
import { severityRank } from '@/core/rules/types';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { ResourceKind } from '@/core/resources/kinds';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { ScanResultRow } from '@/core/security/scans';
import type { ScanRunRow } from '@/services/security/scans';
import { cancelScanAction, deleteImportAction, startProfileAction } from '../scan-actions';
import { CoverageList, EvidenceList, ProblemDetail } from './problem-parts';
import { ReportMenu, StoredReports } from './report-parts';
import { AreaLabel, OwaspTag, ResourceLink, ResultChip, RiskControls, RiskDialog, SCAN_STATUS_TONE, useDynamic, useResultText, useResultTitle } from './scan-bits';
import { PlanList, ScopeChips } from './scan-parts';

export function ResultLine({ projectId, slug, row, showResource, onAccept }: { projectId: string; slug: string; row: ScanResultRow; showResource: boolean; onAccept: () => void }) {
  const t = useTranslator();
  const text = useResultText();
  const title = useResultTitle();
  const [open, setOpen] = useState(false);
  const message = text(row);
  const failed = row.state === 'fail';
  const more = failed || Object.keys(row.evidence).length > 0;
  return (
    <li className="sec-result" data-state={row.accepted ? 'accepted' : row.state}>
      <div className="sec-result-head">
        <ResultChip row={row} />
        <button type="button" className="sec-result-title" disabled={!more} aria-expanded={more ? open : undefined} onClick={() => setOpen(!open)}>
          <span className="small">
            <b>{title(row)}</b>
          </span>
          {message ? <span className={cn('xs break', failed ? '' : 'muted')}>{message}</span> : null}
          {showResource ? <span className="xs faint">{row.resourceId === null ? t('security.result.project') : row.resourceName}</span> : null}
        </button>
        <OwaspTag risk={owaspOfResult(row)} />
        {more ? <Icon name="chevron" size={13} className={open ? 'sec-turn' : undefined} /> : null}
      </div>
      {open && more ? (
        <div className="sec-result-body stack">
          {failed ? (
            <ProblemDetail
              slug={slug}
              step={stepOf(row)}
              showResource={false}
              actions={() => (
                <>
                  {showResource && row.resourceId ? <ResourceLink slug={slug} id={row.resourceId} name={t('security.result.openResource')} /> : null}
                  <RiskControls projectId={projectId} row={row} onAccept={onAccept} />
                </>
              )}
            />
          ) : (
            <EvidenceList row={row} />
          )}
        </div>
      ) : null}
    </li>
  );
}

export function ResultGroups({ projectId, slug, rows, by, showResource = true }: { projectId: string; slug: string; rows: ScanResultRow[]; by: 'resource' | 'area'; showResource?: boolean }) {
  const t = useTranslator();
  const title = useResultTitle();
  const [accepting, setAccepting] = useState<ScanResultRow | null>(null);
  const groups = useMemo(() => {
    const out = new Map<string, ScanResultRow[]>();
    for (const row of rows) {
      const key = by === 'resource' ? (row.resourceId ?? 'project') : row.area;
      out.set(key, [...(out.get(key) ?? []), row]);
    }
    const weight = (items: ScanResultRow[]) => Math.max(...items.map((item) => (item.state === 'fail' && !item.accepted && item.severity ? severityRank(item.severity) + 1 : 0)));
    const order = (row: ScanResultRow) => (row.accepted ? 5 : CHECK_STATES.indexOf(row.state)) * 10 - (row.severity ? severityRank(row.severity) : 0);
    return [...out.entries()].map(([key, items]) => ({ key, items: [...items].sort((a, b) => order(a) - order(b)), weight: weight(items) })).sort((a, b) => b.weight - a.weight || a.items[0].resourceName.localeCompare(b.items[0].resourceName));
  }, [rows, by]);
  return (
    <div className="stack">
      {groups.map(({ key, items }) => {
        const first = items[0];
        const failing = items.filter((item) => item.state === 'fail' && !item.accepted).length;
        return (
          <section key={key} className="sec-group">
            <header className="sec-group-head">
              {by === 'resource' ? (
                <span className="row" style={{ gap: 8 }}>
                  {first.resourceKind === 'project' ? <Icon name="layers" size={15} /> : <ResourceMark kind={first.resourceKind as ResourceKind} size={15} />}
                  <b>{first.resourceKind === 'project' ? t('security.result.project') : <ResourceLink slug={slug} id={first.resourceId} name={first.resourceName} />}</b>
                </span>
              ) : (
                <b>
                  <AreaLabel area={key as ScanArea} />
                </b>
              )}
              <span className="xs muted">{failing ? t('security.posture.openCount', { count: failing }) : t('security.result.nothing')}</span>
            </header>
            <ul className="sec-results">
              {items.map((row) => (
                <ResultLine key={row.id} projectId={projectId} slug={slug} row={row} showResource={showResource && by === 'area'} onAccept={() => setAccepting(row)} />
              ))}
            </ul>
          </section>
        );
      })}
      {accepting ? <RiskDialog projectId={projectId} target={{ resourceId: accepting.resourceId, resourceName: accepting.resourceName, check: accepting.check, title: title(accepting) }} onClose={() => setAccepting(null)} /> : null}
    </div>
  );
}

type StateFilter = CheckState | 'all';

export function ScanRunView({ projectId, slug, run, results, initialState, extra }: { projectId: string; slug: string; run: ScanRunRow; results: ScanResultRow[]; initialState: StateFilter; extra?: React.ReactNode }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const router = useRouter();
  const allowed = useAllowed();
  const [state, setState] = useState<StateFilter>(initialState);
  const [area, setArea] = useState('');
  const [resource, setResource] = useState('');
  const [by, setBy] = useState<'resource' | 'area'>('resource');
  const running = run.status === 'RUNNING';
  const counts = Object.fromEntries(CHECK_STATES.map((item) => [item, results.filter((row) => row.state === item).length])) as Record<CheckState, number>;
  const resources = [...new Map(results.map((row) => [row.resourceId ?? 'project', row.resourceKind === 'project' ? t('security.result.project') : row.resourceName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const shown = results.filter((row) => (state === 'all' || row.state === state) && (!area || row.area === area) && (!resource || (row.resourceId ?? 'project') === resource));
  const plan = useMemo(() => planOf(results), [results]);
  const imported = run.source;
  return (
    <div className="stack-lg">
      <AutoRefresh when={running || run.reporting} everyMs={3000} />
      <Panel
        bodyClassName="stack"
        title={t('security.run.about')}
        icon="shield"
        actions={
          <>
            {extra}
            {running && allowed('security.scans.run') ? (
              <ActionButton
                small
                icon="stop"
                action={async () => {
                  await cancelScanAction(projectId, run.id);
                  router.refresh();
                }}
              >
                {t('security.scan.stop')}
              </ActionButton>
            ) : null}
            {!running && run.profileId && allowed('security.scans.run') ? (
              <ActionButton
                small
                icon="refresh"
                action={async () => {
                  const started = await startProfileAction(projectId, run.profileId!);
                  if ('ok' in started && started.id) router.push(`/p/${slug}/security/scans/${started.id}`);
                  else router.refresh();
                }}
              >
                {t('security.run.again')}
              </ActionButton>
            ) : null}
            {imported && allowed('security.scans.manage') ? (
              <ConfirmButton
                small
                variant="ghost"
                icon="trash"
                label={t('security.import.takeBack')}
                title={t('security.import.takeBackTitle', { name: run.name })}
                body={t('security.import.takeBackBody')}
                confirmLabel={t('security.import.takeBack')}
                onConfirm={async () => {
                  const outcome = await deleteImportAction(projectId, run.id);
                  if ('error' in outcome) throw new Error(say(outcome.error, outcome.params, outcome.error));
                  router.push(`/p/${slug}/security?tab=scans`);
                }}
              />
            ) : null}
            {results.length && !running ? <ReportMenu projectId={projectId} of="scan" id={run.id} /> : null}
          </>
        }
      >
        <div className="row wrap" style={{ gap: 6 }}>
          <Chip tone={SCAN_STATUS_TONE[run.status]}>{t(`scan.status.${run.status}`)}</Chip>
          {imported ? (
            <>
              <Chip tone="accent">{[imported.name, imported.version].filter(Boolean).join(' ')}</Chip>
              <Chip>{imported.file}</Chip>
            </>
          ) : (
            <ScopeChips scope={run.scope} names={Object.fromEntries(resources)} />
          )}
        </div>
        <div className="xs muted">
          {format.dateTime(run.startedAt)}
          {run.finishedAt && !imported ? ` · ${t('attack.lasted', { duration: format.duration(Math.max(1, Math.round((run.finishedAt - run.startedAt) / 1000))) })}` : ''} · {t(`scan.trigger.${run.trigger}`)}
          {run.by ? ` · ${run.by}` : ''}
        </div>
        {running ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="small muted">{run.resources ? t('security.scan.progress', { done: run.scanned, total: run.resources }) : t('security.scan.preparing')}</span>
            <span className="sec-bar">
              <span className="sec-bar-fill info" style={{ width: `${run.resources ? Math.max(4, (run.scanned / run.resources) * 100) : 4}%` }} />
            </span>
          </div>
        ) : null}
        {run.error ? (
          <Notice tone="warn">
            <div className="stack small" style={{ gap: 4 }}>
              {run.error.split('\n').map((line, index) => (
                <span key={index}>{say(line, undefined, line)}</span>
              ))}
            </div>
          </Notice>
        ) : null}
        <StoredReports run={run} />
      </Panel>

      <div className="grid cols-4 sec-pair">
        <div className={`panel tile ${run.crit ? 'crit' : run.warn ? 'warn' : results.length ? 'ok' : ''}`}>
          <span className="tile-label">{t('security.run.tile.failed')}</span>
          <span className="tile-value">{format.number(run.failed)}</span>
          <span className="tile-sub">{t('security.posture.summary', { crit: run.crit, warn: run.warn, info: run.info })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('security.run.tile.passed')}</span>
          <span className="tile-value">{format.number(run.passed)}</span>
          <span className="tile-sub">{t('security.run.tile.passedSub', { count: run.resources })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('security.run.tile.unread')}</span>
          <span className="tile-value">{format.number(run.errors)}</span>
          <span className="tile-sub">{t('security.run.tile.unreadSub', { count: run.skipped })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('security.run.tile.changes')}</span>
          <span className="tile-value">{format.number(run.opened)}</span>
          <span className="tile-sub">{t('security.run.tile.changesSub', { count: run.resolved })}</span>
        </div>
      </div>

      {plan.length || (!running && results.length) ? (
        <Panel title={t('security.plan.title')} icon="list">
          <PlanList projectId={projectId} slug={slug} plan={plan} scanned />
        </Panel>
      ) : null}

      <Panel title={t('security.run.results')} icon="check" bodyClassName="stack">
        <div className="sec-filters">
          <Segmented value={state} onChange={setState} options={[{ value: 'all' as StateFilter, label: `${t('security.run.all')} ${results.length}` }, ...CHECK_STATES.map((item) => ({ value: item as StateFilter, label: `${t(`scan.state.${item}`)} ${counts[item]}` }))]} />
          <SelectBox className="select" aria-label={t('security.run.area')} value={area} onChange={(event) => setArea(event.target.value)}>
            <option value="">{t('security.scope.allAreas')}</option>
            {SCAN_AREAS.filter((item) => results.some((row) => row.area === item)).map((item) => (
              <option key={item} value={item}>
                {t(`scan.area.${item}`)}
              </option>
            ))}
          </SelectBox>
          {resources.length > 1 ? (
            <SelectBox className="select" aria-label={t('attack.col.resource')} value={resource} onChange={(event) => setResource(event.target.value)}>
              <option value="">{t('attack.filter.anyResource')}</option>
              {resources.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </SelectBox>
          ) : null}
          <Segmented value={by} onChange={setBy} options={[{ value: 'resource', label: t('security.run.byResource') }, { value: 'area', label: t('security.run.byArea') }]} />
        </div>
        {shown.length ? <ResultGroups projectId={projectId} slug={slug} rows={shown} by={by} /> : <Empty title={running ? t('security.run.waiting') : t('security.run.nothing')} body={running ? t('security.run.waitingBody') : t('security.run.nothingBody')} />}
      </Panel>

      {results.length && !running && !imported ? (
        <Panel title={t('security.report.coverage')} icon="book">
          <CoverageList results={results} />
        </Panel>
      ) : null}
    </div>
  );
}
