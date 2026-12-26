'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { Proposal } from '@/core/tests/generate';
import type { ScenarioType } from '@/core/tests/model';
import { SCENARIO_TYPES } from '@/core/tests/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ScenarioRow } from '@/services/tests/scenarios';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { proposeTestsAction, saveScenarioAction, startTestRunAction } from '../actions';
import { RiskChip, RunState, TargetChip, errorText, typeLabel } from './shared';

export interface ResourceOption {
  id: string;
  name: string;
  kind: string;
}

function ProposalCard({ project, proposal }: { project: { id: string; slug: string }; proposal: Proposal }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const add = () =>
    start(async () => {
      setError(null);
      const result = await saveScenarioAction(project.id, null, proposal.input);
      if ('error' in result) setError(result.error);
      else router.push(`/p/${project.slug}/tests/scenarios/${result.id}`);
    });
  return (
    <div className="action-card">
      <div className="row spread wrap" style={{ gap: 6 }}>
        <b>{typeLabel(t, proposal.type)}</b>
        <div className="row" style={{ gap: 6 }}>
          <RiskChip level={proposal.level} />
          <TargetChip target={proposal.input.target} />
        </div>
      </div>
      <span className="small muted">{t(proposal.reasonKey as MessageKey)}</span>
      <span className="xs faint">{t('tests.scan.steps', { count: proposal.input.steps.length })}</span>
      {allowed('tests.scenarios.manage') ? (
        <div>
          <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={add}>
            <Icon name={pending ? 'refresh' : 'plus'} size={14} className={pending ? 'spin' : undefined} />
            {t('tests.scan.add')}
          </button>
        </div>
      ) : null}
      {error ? <span className="error-text xs">{errorText(t, error)}</span> : null}
    </div>
  );
}

function Scanner({ project, resources }: { project: { id: string; slug: string }; resources: ResourceOption[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [resourceId, setResourceId] = useState(resources[0]?.id ?? '');
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const scan = () =>
    start(async () => {
      setError(null);
      setProposals(null);
      const result = await proposeTestsAction(project.id, resourceId);
      if ('error' in result) setError(result.error);
      else setProposals(result.proposals);
    });
  return (
    <Panel title={t('tests.scan.title')} icon="search">
      <div className="stack" style={{ gap: 12 }}>
        <p className="small muted">{t('tests.scan.lede')}</p>
        {resources.length ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <SelectBox className="select" style={{ minWidth: 220, flex: '1 1 220px', maxWidth: 420 }} value={resourceId} onChange={(event) => setResourceId(event.target.value)} aria-label={t('tests.scan.resource')}>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name} · {t(`kind.${resource.kind}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
            <button type="button" className="btn btn-primary" disabled={pending || !resourceId || !allowed('tests.scenarios.claude')} onClick={scan}>
              <Icon name={pending ? 'refresh' : 'search'} size={15} className={pending ? 'spin' : undefined} />
              {t('tests.scan.run')}
            </button>
          </div>
        ) : (
          <p className="small muted">{t('tests.scan.noResources')}</p>
        )}
        {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}
        {proposals && !proposals.length ? <Notice tone="info">{t('tests.scan.none')}</Notice> : null}
        {proposals?.length ? (
          <div className="grid cols-3">
            {proposals.map((proposal, index) => (
              <ProposalCard key={`${proposal.type}-${index}`} project={project} proposal={proposal} />
            ))}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function QuickRun({ project, row }: { project: { id: string; slug: string }; row: ScenarioRow }) {
  const t = useTranslator();
  const router = useRouter();
  if (row.level !== 'read-only' && row.target === 'existing') {
    return (
      <Link className="btn btn-sm" href={`/p/${project.slug}/tests/scenarios/${row.id}?run=1`}>
        <Icon name="play" size={13} />
        {t('tests.scenarios.run')}
      </Link>
    );
  }
  return (
    <ActionButton
      small
      icon="play"
      disabled={!row.valid}
      action={async () => {
        const result = await startTestRunAction(project.id, row.id, {});
        if ('error' in result) throw new Error(errorText(t, result.error));
        router.push(`/p/${project.slug}/tests/runs/${result.runId}`);
      }}
    >
      {t('tests.scenarios.run')}
    </ActionButton>
  );
}

export function ScenariosView({ project, rows, resources }: { project: { id: string; slug: string }; rows: ScenarioRow[]; resources: ResourceOption[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const [type, setType] = useState<ScenarioType>('smoke');
  return (
    <div className="stack-lg">
      <Scanner project={project} resources={resources} />
      <Panel
        title={t('tests.scenarios.title')}
        icon="flask"
        actions={
          allowed('tests.scenarios.manage') ? (
            <>
              <SelectBox className="select input-sm" value={type} onChange={(event) => setType(event.target.value as ScenarioType)} aria-label={t('tests.field.type')}>
                {SCENARIO_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {typeLabel(t, value)}
                  </option>
                ))}
              </SelectBox>
              <button type="button" className="btn btn-sm" onClick={() => router.push(`/p/${project.slug}/tests/scenarios/new?type=${type}`)}>
                <Icon name="plus" size={14} />
                {t('tests.scenarios.new')}
              </button>
            </>
          ) : null
        }
      >
        {!rows.length ? (
          <Empty title={t('tests.scenarios.empty')} body={t('tests.scenarios.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('tests.col.name')}</th>
                  <th>{t('tests.col.type')}</th>
                  <th>{t('tests.col.risk')}</th>
                  <th>{t('tests.col.target')}</th>
                  <th>{t('tests.col.schedule')}</th>
                  <th>{t('tests.col.lastRun')}</th>
                  {allowed('tests.runs.start') ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link href={`/p/${project.slug}/tests/scenarios/${row.id}`}>{row.name}</Link>
                      <div className="xs faint">
                        {row.resourceName ?? t('tests.field.noResource')} · {t('tests.scan.steps', { count: row.steps })}
                        {row.baselineAt ? ` · ${t('tests.baseline.short', { at: format.ago(row.baselineAt) })}` : ''}
                      </div>
                      {!row.valid ? <Chip tone="warn">{t('tests.scenarios.invalid')}</Chip> : null}
                    </td>
                    <td className="small">{typeLabel(t, row.type)}</td>
                    <td>
                      <RiskChip level={row.level} />
                    </td>
                    <td>
                      <TargetChip target={row.target} />
                    </td>
                    <td className="small">{row.schedule.enabled ? <span className="mono xs">{row.schedule.cron}</span> : <span className="faint">{t('tests.schedule.off')}</span>}</td>
                    <td>
                      {row.lastRun ? (
                        <Link href={`/p/${project.slug}/tests/runs/${row.lastRun.id}`} className="row" style={{ gap: 6 }}>
                          <RunState status={row.lastRun.status} verdict={row.lastRun.verdict} />
                          <span className="xs faint">{format.ago(row.lastRun.startedAt)}</span>
                        </Link>
                      ) : (
                        <span className="faint xs">—</span>
                      )}
                    </td>
                    {allowed('tests.runs.start') ? (
                      <td className="right">
                        <QuickRun project={project} row={row} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
