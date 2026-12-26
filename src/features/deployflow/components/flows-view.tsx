'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowDetail, FlowRow, RunRow } from '@/services/deployflow/flows';
import type { FlowDiagnosisView } from '@/services/deployflow/diagnosis';
import type { RunView } from '@/services/deployflow/view';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Empty, Panel } from '@/shared/ui/primitives';
import type { EditorInitial } from './flow-editor';
import { FlowEditor } from './flow-editor';
import { FlowGraph } from './flow-graph';
import { StepDetailModal, StepRows } from './flow-step-detail';
import { ReleaseTopology } from './flow-topology';
import type { FlowCatalog } from './flow-parts';
import { RunStatusChip, stepTarget } from './flow-parts';
import { FlowRunView, StartFlowDialog } from './flow-run';

function useWhen(): (at: number) => string {
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  return (at) => new Date(at).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone });
}

function RunList({ runs, base, flows, current }: { runs: RunRow[]; base: string; flows: FlowRow[]; current: string | null }) {
  const t = useTranslator();
  const when = useWhen();
  if (!runs.length) return <p className="small muted">{t('deployflow.runs.empty')}</p>;
  return (
    <div className="flow-list">
      {runs.map((run) => (
        <Link key={run.id} className={`flow-list-item${current === run.id ? ' is-on' : ''}`} href={`${base}${run.flowId && flows.some((flow) => flow.id === run.flowId) ? `&flow=${run.flowId}` : ''}&run=${run.id}`}>
          <div className="row spread">
            <strong className="small">{run.name}</strong>
            <RunStatusChip status={run.status} />
          </div>
          <span className="xs faint">
            {when(run.startedAt)} · {t('deployflow.run.progress', { done: run.done, total: run.total })}
            {run.partial ? ` · ${t('deployflow.runs.partial')}` : ''}
            {run.trigger === 'schedule' ? ` · ${t('deployflow.trigger.schedule')}` : run.startedBy ? ` · ${run.startedBy}` : ''}
          </span>
        </Link>
      ))}
    </div>
  );
}

export function FlowsView({
  project,
  flows,
  runs,
  catalog,
  flow,
  run,
  editing,
  schedules,
  diagnoses = [],
}: {
  project: { id: string; slug: string };
  flows: FlowRow[];
  runs: RunRow[];
  catalog: FlowCatalog;
  flow: FlowDetail | null;
  run: RunView | null;
  editing: 'new' | 'edit' | null;
  schedules?: ReactNode;
  diagnoses?: FlowDiagnosisView[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [starting, setStarting] = useState(false);
  const [shape, setShape] = useState<'steps' | 'topology'>('steps');
  const [openStep, setOpenStep] = useState<string | null>(null);
  const focusStep = useSearchParams().get('step');
  const base = `/p/${project.slug}/delivery?tab=flows`;
  const minutes = (count: number) => t('deployflow.minutes', { count });
  const mainRef = useRef<HTMLDivElement>(null);
  const focus = editing ? `edit:${editing}:${flow?.id ?? ''}` : run ? `run:${run.id}` : flow ? `flow:${flow.id}` : null;
  useEffect(() => {
    const element = mainRef.current;
    if (!focus || !element) return;
    const top = element.getBoundingClientRect().top;
    if (top > window.innerHeight * 0.6 || top < 0) element.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [focus]);

  let main: ReactNode;
  if (editing) {
    const initial: EditorInitial = editing === 'edit' && flow ? { id: flow.id, name: flow.name, description: flow.description, definition: flow.definition } : { id: null, name: '', description: '', definition: null };
    main = <FlowEditor key={initial.id ?? 'new'} project={project} catalog={catalog} initial={initial} focusStep={focusStep} />;
  } else if (run) {
    main = <FlowRunView key={run.id} project={project} initial={run} catalog={catalog} diagnoses={diagnoses} />;
  } else if (flow) {
    const flowRuns = runs.filter((item) => item.flowId === flow.id);
    main = (
      <div className="stack">
        <Panel
          title={flow.name}
          icon="split"
          actions={
            <div className="row">
              {allowed('delivery.deployFlows.manage') ? (
                <ButtonLink href={`${base}&flow=${flow.id}&edit=1`} small icon="edit">
                  {t('common.edit')}
                </ButtonLink>
              ) : null}
              {allowed('delivery.deployFlows.run') ? (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setStarting(true)}>
                  <Icon name="play" size={13} /> {t('deployflow.start.button')}
                </button>
              ) : null}
            </div>
          }
        >
          {flow.description ? <p className="small muted">{flow.description}</p> : null}
          <div className="row wrap small muted">
            <span>{t('deployflow.summary.steps', { count: flow.steps })}</span>
            <span>·</span>
            <span>{t('deployflow.summary.deploys', { count: flow.deploys })}</span>
            <span>·</span>
            <span>{t('deployflow.summary.parallel', { count: flow.definition.parallel })}</span>
            {flow.definition.rollbackOnFailure ? (
              <>
                <span>·</span>
                <span>{t('deployflow.summary.rollback')}</span>
              </>
            ) : null}
          </div>
          <div className="row spread">
            <span />
            <Segmented
              value={shape}
              onChange={setShape}
              options={[
                { value: 'steps', label: t('deployflow.topology.steps') },
                { value: 'topology', label: t('deployflow.topology.title') },
              ]}
            />
          </div>
          {shape === 'topology' ? (
            <ReleaseTopology steps={flow.definition.steps} catalog={catalog} label={flow.name} selected={openStep} onSelect={setOpenStep} status={() => null} />
          ) : (
            <FlowGraph steps={flow.definition.steps} label={flow.name} selected={openStep} onSelect={setOpenStep} info={(step) => ({ title: step.name, sub: stepTarget(step, catalog, minutes), status: null, issue: null })} />
          )}
        </Panel>
        <Panel title={t('deployflow.step.listTitle', { count: flow.definition.steps.length })} icon="layers">
          <p className="small muted">{t('deployflow.step.viewHint')}</p>
          <StepRows steps={flow.definition.steps} catalog={catalog} selected={openStep} onOpen={setOpenStep} />
        </Panel>
        <StepDetailModal
          steps={flow.definition.steps}
          catalog={catalog}
          openId={openStep}
          onOpen={setOpenStep}
          onClose={() => setOpenStep(null)}
          editHref={allowed('delivery.deployFlows.manage') ? (id) => `${base}&flow=${flow.id}&edit=1&step=${id}` : undefined}
        />
        <Panel title={t('deployflow.runs.title')} icon="clock">
          <RunList runs={flowRuns} base={base} flows={flows} current={null} />
        </Panel>
        {allowed('delivery.deployFlows.run') ? <StartFlowDialog project={project} flow={{ id: flow.id, name: flow.name, definition: flow.definition }} open={starting} onClose={() => setStarting(false)} /> : null}
      </div>
    );
  } else {
    main = (
      <Panel title={t('deployflow.title')} icon="split">
        <Empty
          title={flows.length ? t('deployflow.pick') : t('deployflow.empty')}
          body={t('deployflow.lede')}
          action={
            allowed('delivery.deployFlows.manage') ? (
              <ButtonLink href={`${base}&edit=new`} icon="plus">
                {t('deployflow.new')}
              </ButtonLink>
            ) : null
          }
        />
      </Panel>
    );
  }

  return (
    <div className="flow-layout">
      <div ref={mainRef} className="stack flow-main">
        {main}
      </div>
      <aside className="stack flow-side">
        <Panel
          title={t('deployflow.list')}
          icon="split"
          actions={
            allowed('delivery.deployFlows.manage') ? (
              <ButtonLink href={`${base}&edit=new`} small icon="plus">
                {t('deployflow.new')}
              </ButtonLink>
            ) : null
          }
        >
          {flows.length ? (
            <div className="flow-list">
              {flows.map((item) => (
                <Link key={item.id} className={`flow-list-item${flow?.id === item.id && !run ? ' is-on' : ''}`} href={`${base}&flow=${item.id}`}>
                  <div className="row spread">
                    <strong className="small">{item.name}</strong>
                    {item.lastRun ? <RunStatusChip status={item.lastRun.status} /> : null}
                  </div>
                  <span className="xs faint">
                    {t('deployflow.summary.steps', { count: item.steps })} · {t('deployflow.summary.deploys', { count: item.deploys })}
                    {item.schedules ? ` · ${t('deployflow.summary.schedules', { count: item.schedules })}` : ''}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="small muted">{t('deployflow.empty')}</p>
          )}
        </Panel>
        <Panel title={t('deployflow.runs.recent')} icon="clock">
          <RunList runs={runs.slice(0, 12)} base={base} flows={flows} current={run?.id ?? null} />
        </Panel>
        {schedules}
      </aside>
    </div>
  );
}
