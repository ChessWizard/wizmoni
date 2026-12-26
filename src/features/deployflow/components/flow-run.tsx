'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import type { FlowDefinition, FlowStep } from '@/core/deployflow/model';
import type { ReleaseReview } from '@/core/deployflow/changes';
import type { Preflight } from '@/core/deployflow/preflight';
import { DONE } from '@/core/deployflow/run';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowDiagnosisView } from '@/services/deployflow/diagnosis';
import type { RunView } from '@/services/deployflow/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { cancelFlowRunAction, decideApprovalAction, preflightAction, runStateAction, startFlowAction } from '../actions';
import { FlowGraph, KIND_ICON } from './flow-graph';
import type { FlowCatalog } from './flow-parts';
import { IssueList, RunStatusChip, stepTarget, useIssueText } from './flow-parts';
import { FlowDiagnosisPanel } from './flow-diagnosis';
import { ReleaseChanges } from './flow-release';
import { ReleaseTopology } from './flow-topology';

const POLL_MS = 3_000;

function duration(from: number | null, to: number | null, now: number): string {
  if (from === null) return '';
  const seconds = Math.max(0, Math.round(((to ?? now) - from) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function StartFlowDialog({ project, flow, open, onClose }: { project: { id: string; slug: string }; flow: { id: string; name: string; definition: FlowDefinition }; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const issueText = useIssueText();
  const [chosen, setChosen] = useState<string[]>(flow.definition.steps.map((step) => step.id));
  const [checked, setCheck] = useState<{ key: string; preflight: Preflight } | null>(null);
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const all = chosen.length === flow.definition.steps.length;
  const selection = useMemo(() => (all ? [] : chosen), [all, chosen]);
  const checkKey = selection.join(',');
  const check = checked?.key === checkKey ? checked.preflight : null;

  useEffect(() => {
    if (!open) return;
    let live = true;
    void preflightAction(project.id, flow.definition, selection).then((result) => {
      if (live && 'ok' in result) setCheck({ key: selection.join(','), preflight: result.preflight });
    });
    return () => {
      live = false;
    };
  }, [open, project.id, flow.definition, selection]);

  const [review, setReview] = useState<ReleaseReview | null>(null);
  const risky = review?.verdict === 'risky';
  const warnings = (check?.issues.some((issue) => issue.level === 'warn') ?? false) || risky;
  const blocked = !check || !check.ok || !chosen.length || (warnings && !accept);
  const toggle = (id: string, on: boolean) => setChosen((current) => (on ? [...new Set([...current, id])] : current.filter((item) => item !== id)));

  const run = () =>
    start(async () => {
      setError(null);
      const result = await startFlowAction(project.id, { flowId: flow.id, selection, acceptWarnings: accept });
      if ('error' in result) {
        setError(result.detail ? `${issueText({ key: result.error })} · ${issueText({ key: result.detail })}` : issueText({ key: result.error }));
        return;
      }
      onClose();
      router.push(`/p/${project.slug}/delivery?tab=flows&flow=${flow.id}&run=${result.runId}`);
      router.refresh();
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t('deployflow.start.title', { name: flow.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={blocked || pending} onClick={run}>
            <Icon name="play" size={14} /> {all ? t('deployflow.start.runAll') : t('deployflow.start.runSome', { count: chosen.length })}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="stack-xs">
          <div className="row spread">
            <span className="label">{t('deployflow.start.steps')}</span>
            <div className="row">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setChosen(flow.definition.steps.map((step) => step.id))}>
                {t('deployflow.start.all')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setChosen([])}>
                {t('deployflow.start.none')}
              </button>
            </div>
          </div>
          <span className="hint">{t('deployflow.start.partialHint')}</span>
          <div className="check-grid">
            {flow.definition.steps.map((step) => (
              <label key={step.id} className="check">
                <input type="checkbox" checked={chosen.includes(step.id)} onChange={(event) => toggle(step.id, event.target.checked)} />
                <Icon name={KIND_ICON[step.kind]} size={13} /> {step.name}
              </label>
            ))}
          </div>
        </div>
        <div className="stack-xs">
          <span className="label">{t('deployflow.preflight.title')}</span>
          {check ? <IssueList issues={check.issues} steps={flow.definition.steps} /> : <p className="small muted">{t('deployflow.preflight.checking')}</p>}
        </div>
        {open ? <ReleaseChanges projectId={project.id} flowId={flow.id} definition={flow.definition} selection={selection} onReview={setReview} /> : null}
        {risky ? <div className="notice crit small">{t('deployflow.review.riskyNotice')}</div> : null}
        {warnings ? (
          <label className="check">
            <input type="checkbox" checked={accept} onChange={(event) => setAccept(event.target.checked)} />
            {t('deployflow.start.accept')}
          </label>
        ) : null}
        {error ? <div className="notice crit small">{error}</div> : null}
      </div>
    </Modal>
  );
}

function StepLine({ step, view, catalog, selected, onSelect, project }: { step: FlowStep; view: RunView; catalog: FlowCatalog; selected: boolean; onSelect: () => void; project: { id: string; slug: string } }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const issueText = useIssueText();
  const state = view.states[step.id];
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const now = useNow();
  const target = view.labels[step.id]?.target ?? stepTarget(step, catalog, (count) => t('deployflow.minutes', { count }));
  const decide = (approve: boolean) =>
    start(async () => {
      const result = await decideApprovalAction(project.id, view.id, step.id, approve);
      setError('error' in result ? result.error : null);
    });
  return (
    <div className={`flow-run-step${selected ? ' is-selected' : ''}`} onClick={onSelect}>
      <Icon name={KIND_ICON[step.kind]} size={15} />
      <div className="stack-xs">
        <div className="row wrap">
          <strong>{step.name}</strong>
          {target ? <span className="small muted">{target}</span> : null}
          {state.startedAt ? <span className="xs faint">{duration(state.startedAt, state.endedAt, now)}</span> : null}
        </div>
        {state.error ? <span className="small error-text">{issueText({ key: state.error })}{state.detail ? ` · ${state.detail}` : ''}</span> : state.detail && step.kind !== 'deploy' ? <span className="xs faint">{issueText({ key: `deployflow.detail.${state.detail}` })}</span> : null}
        {state.detail?.startsWith('rollback') ? <span className="xs">{t('deployflow.run.rolledBack', { detail: state.detail })}</span> : null}
        {state.decidedBy ? <span className="xs faint">{t('deployflow.run.decidedBy', { name: view.people[state.decidedBy] ?? state.decidedBy })}</span> : null}
        {error ? <span className="small error-text">{issueText({ key: error })}</span> : null}
      </div>
      <div className="row wrap flow-run-step-actions">
        {state.url ? (
          <a className="btn btn-sm btn-ghost" href={state.url} target="_blank" rel="noreferrer">
            <Icon name="external" size={12} /> {t('deployflow.run.pipeline')}
          </a>
        ) : null}
        {state.pipelineRunId ? (
          <Link className="btn btn-sm btn-ghost" href={`/p/${project.slug}/delivery?run=${state.pipelineRunId}`}>
            {t('deployflow.run.openRun')}
          </Link>
        ) : null}
        {state.testRunId ? (
          <Link className="btn btn-sm btn-ghost" href={`/p/${project.slug}/tests/runs/${state.testRunId}`}>
            {t('deployflow.run.openTest')}
          </Link>
        ) : null}
        {step.kind === 'approval' && state.status === 'waiting' && allowed('delivery.deployFlows.approve') ? (
          <>
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => decide(true)}>
              {t('deployflow.run.approve')}
            </button>
            <button type="button" className="btn btn-sm btn-danger" disabled={pending} onClick={() => decide(false)}>
              {t('deployflow.run.reject')}
            </button>
          </>
        ) : null}
        <RunStatusChip status={state.status} />
      </div>
    </div>
  );
}

export function FlowRunView({ project, initial, catalog, diagnoses = [] }: { project: { id: string; slug: string }; initial: RunView; catalog: FlowCatalog; diagnoses?: FlowDiagnosisView[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const issueText = useIssueText();
  const [view, setView] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [stopPipelines, setStopPipelines] = useState(true);
  const [shape, setShape] = useState<'steps' | 'topology'>('steps');
  const [pending, start] = useTransition();
  useEffect(() => {
    if (view.status !== 'running') return;
    const timer = setInterval(() => {
      void runStateAction(project.id, view.id)
        .then((next) => {
          if (next) setView(next);
          if (next && next.status !== 'running') router.refresh();
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [project.id, view.id, view.status, router]);

  const steps = view.definition.steps;
  const chosen = view.selection.length ? new Set(view.selection) : null;
  const now = useNow();
  const cancel = () =>
    start(async () => {
      const result = await cancelFlowRunAction(project.id, view.id, stopPipelines);
      setCancelling(false);
      if ('ok' in result) {
        const next = await runStateAction(project.id, view.id);
        if (next) setView(next);
      }
    });

  return (
    <div className="stack">
      <Panel
        title={view.name}
        icon="rocket"
        actions={
          <div className="row">
            {view.selection.length ? <Chip tone="info">{t('deployflow.run.partial', { count: view.selection.length })}</Chip> : null}
            <Chip>{t(`deployflow.trigger.${view.trigger === 'schedule' ? 'schedule' : 'manual'}`)}</Chip>
            <RunStatusChip status={view.status} />
            {view.status === 'running' && allowed('delivery.deployFlows.run') ? (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setCancelling(true)}>
                {t('deployflow.run.cancel')}
              </button>
            ) : null}
          </div>
        }
      >
        <div className="row wrap small muted">
          <span>{t('deployflow.run.progress', { done: view.done, total: view.total })}</span>
          <span>·</span>
          <span>{t('deployflow.run.elapsed', { time: duration(view.startedAt, view.endedAt, now) })}</span>
          {view.startedBy ? (
            <>
              <span>·</span>
              <span>{t('deployflow.run.startedBy', { name: view.startedBy })}</span>
            </>
          ) : null}
        </div>
        <div className="progress-track" aria-hidden="true">
          <div className="progress-fill" style={{ width: `${view.total ? Math.round((view.done / view.total) * 100) : 0}%` }} />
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
          <ReleaseTopology steps={steps} catalog={catalog} label={view.name} selected={selected} onSelect={setSelected} status={(step) => (chosen && !chosen.has(step.id) ? 'skipped' : view.states[step.id].status)} />
        ) : (
          <FlowGraph
            steps={steps}
            label={view.name}
            selected={selected}
            onSelect={setSelected}
            info={(step) => {
              const state = view.states[step.id];
              const target = view.labels[step.id]?.target ?? stepTarget(step, catalog, (count) => t('deployflow.minutes', { count }));
              const timing = state.startedAt && !DONE.has(state.status) ? duration(state.startedAt, null, now) : null;
              return { title: step.name, sub: [target, timing].filter(Boolean).join(' · ') || null, status: chosen && !chosen.has(step.id) ? 'skipped' : state.status, issue: null };
            }}
          />
        )}
        {view.error && view.status !== 'running' ? <Notice tone={view.status === 'cancelled' ? 'warn' : 'crit'}>{issueText({ key: view.error })}</Notice> : null}
      </Panel>
      <Panel title={t('deployflow.run.steps')} icon="layers">
        <div className="flow-run-steps">
          {steps.map((step) => (
            <StepLine key={step.id} step={step} view={view} catalog={catalog} selected={selected === step.id} onSelect={() => setSelected(step.id)} project={project} />
          ))}
        </div>
      </Panel>
      {view.status === 'failure' ? <FlowDiagnosisPanel projectId={project.id} runId={view.id} definition={view.definition} diagnoses={diagnoses} onSelect={setSelected} /> : null}
      {view.issues.length ? (
        <Panel title={t('deployflow.run.preflightAtStart')} icon="shield">
          <IssueList issues={view.issues} steps={steps} onSelect={setSelected} />
        </Panel>
      ) : null}
      <Modal
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={t('deployflow.run.cancelTitle')}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCancelling(false)}>
              {t('common.close')}
            </button>
            <button type="button" className="btn btn-danger" disabled={pending} onClick={cancel}>
              {t('deployflow.run.cancel')}
            </button>
          </>
        }
      >
        <div className="stack">
          <p className="small">{t('deployflow.run.cancelBody')}</p>
          <label className="check">
            <input type="checkbox" checked={stopPipelines} onChange={(event) => setStopPipelines(event.target.checked)} />
            {t('deployflow.run.stopPipelines')}
          </label>
        </div>
      </Modal>
    </div>
  );
}
