'use client';

import type { ReactNode } from 'react';
import { useMemo } from 'react';
import type { FlowStep } from '@/core/deployflow/model';
import { layersOf } from '@/core/deployflow/model';
import type { PreflightIssue } from '@/core/deployflow/preflight';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { ButtonLink, Chip } from '@/shared/ui/primitives';
import { KIND_ICON } from './flow-graph';
import type { FlowCatalog } from './flow-parts';
import { IssueList, stepTarget } from './flow-parts';

export function useStages(steps: readonly FlowStep[]): Map<string, number> {
  return useMemo(() => {
    const stages = new Map<string, number>();
    layersOf(steps).forEach((layer, index) => layer.forEach((id) => stages.set(id, index + 1)));
    return stages;
  }, [steps]);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flow-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function StepNames({ ids, steps, empty }: { ids: string[]; steps: readonly FlowStep[]; empty: string }) {
  if (!ids.length) return <span className="muted">{empty}</span>;
  return (
    <span className="flow-fact-chips">
      {ids.map((id) => {
        const step = steps.find((item) => item.id === id);
        return (
          <Chip key={id}>
            {step ? <Icon name={KIND_ICON[step.kind]} size={11} /> : null} {step?.name ?? id}
          </Chip>
        );
      })}
    </span>
  );
}

export function StepFacts({ step, steps, catalog }: { step: FlowStep; steps: readonly FlowStep[]; catalog: FlowCatalog }) {
  const t = useTranslator();
  const none = t('deployflow.step.none');
  const unblocks = steps.filter((item) => item.needs.includes(step.id)).map((item) => item.id);
  const link = step.kind === 'deploy' ? catalog.links.find((item) => item.id === step.linkId) : null;
  return (
    <dl className="flow-facts">
      {step.kind === 'deploy' ? (
        <>
          <Fact label={t('deployflow.step.server')}>{link ? <strong>{link.resourceName}</strong> : <Chip tone="crit">{t('deployflow.field.missing')}</Chip>}</Fact>
          {link ? <Fact label={t('deployflow.step.repository')}>{<span className="mono">{link.repository}</span>}</Fact> : null}
          {link?.workflow ? <Fact label={t('deployflow.step.workflow')}>{<span className="mono">{link.workflow}</span>}</Fact> : null}
          {link?.environment ? <Fact label={t('deployflow.step.environment')}>{link.environment}</Fact> : null}
          <Fact label={t('deployflow.field.ref')}>
            <span className="mono">{step.ref ?? link?.ref ?? link?.tagPattern ?? t('deployflow.step.defaultRef')}</span>
          </Fact>
        </>
      ) : null}
      {step.kind === 'test' ? <Fact label={t('deployflow.field.scenario')}>{catalog.scenarios.find((item) => item.id === step.scenarioId)?.name ?? <Chip tone="crit">{t('deployflow.field.missing')}</Chip>}</Fact> : null}
      {step.kind === 'gate' ? (
        <>
          <Fact label={t('deployflow.field.resource')}>{catalog.resources.find((item) => item.id === step.resourceId)?.name ?? <Chip tone="crit">{t('deployflow.field.missing')}</Chip>}</Fact>
          <Fact label={t('deployflow.field.check')}>
            <span>{t(`deployflow.check.${step.check}`)}</span>
            <span className="xs muted flow-fact-hint">{t(`deployflow.check.${step.check}Hint`)}</span>
          </Fact>
          <Fact label={t('deployflow.step.watch')}>{t('deployflow.minutes', { count: step.minutes })}</Fact>
        </>
      ) : null}
      {step.kind === 'approval' ? <Fact label={t('deployflow.field.note')}>{step.note || <span className="muted">{none}</span>}</Fact> : null}
      {step.kind === 'wait' ? <Fact label={t('deployflow.step.wait')}>{t('deployflow.minutes', { count: step.minutes })}</Fact> : null}
      <Fact label={t('deployflow.field.needs')}>
        <StepNames ids={step.needs} steps={steps} empty={t('deployflow.view.first')} />
      </Fact>
      <Fact label={t('deployflow.step.unblocks')}>
        <StepNames ids={unblocks} steps={steps} empty={none} />
      </Fact>
      <Fact label={t('deployflow.field.onFailure')}>
        <Chip tone={step.onFailure === 'stop' ? 'warn' : 'info'}>{step.onFailure === 'stop' ? t('deployflow.view.onFailureStop') : t('deployflow.view.onFailureContinue')}</Chip>
      </Fact>
      {step.kind !== 'wait' && step.kind !== 'approval' ? <Fact label={t('deployflow.step.timeout')}>{t('deployflow.minutes', { count: step.timeoutMin })}</Fact> : null}
    </dl>
  );
}

export function StepRows({
  steps,
  catalog,
  selected,
  onOpen,
  levels,
  tools,
}: {
  steps: readonly FlowStep[];
  catalog: FlowCatalog;
  selected?: string | null;
  onOpen: (id: string) => void;
  levels?: Map<string, 'error' | 'warn'>;
  tools?: (step: FlowStep, index: number) => ReactNode;
}) {
  const t = useTranslator();
  const minutes = (count: number) => t('deployflow.minutes', { count });
  const stages = useStages(steps);
  const names = new Map(steps.map((step) => [step.id, step.name]));
  return (
    <ul className="flow-step-rows">
      {steps.map((step, index) => {
        const target = stepTarget(step, catalog, minutes);
        const level = levels?.get(step.id);
        return (
          <li key={step.id} className={`flow-step-row kind-${step.kind}${selected === step.id ? ' is-selected' : ''}`}>
            <button type="button" className="flow-step-row-main" onClick={() => onOpen(step.id)}>
              <span className="flow-step-row-icon">
                <Icon name={KIND_ICON[step.kind]} size={15} />
              </span>
              <span className="flow-step-row-text">
                <span className="flow-step-row-title">
                  <strong>{step.name}</strong>
                  <span className="xs muted">
                    {t(`deployflow.kind.${step.kind}`)} · {t('deployflow.view.stage', { n: stages.get(step.id) ?? 1 })}
                  </span>
                </span>
                <span className="xs muted flow-step-row-sub">
                  {target ? `${target} · ` : ''}
                  {step.needs.length ? t('deployflow.view.after', { steps: step.needs.map((id) => names.get(id) ?? id).join(', ') }) : t('deployflow.view.first')}
                </span>
              </span>
              {level ? <Chip tone={level === 'error' ? 'crit' : 'warn'}>{t(`deployflow.level.${level}`)}</Chip> : null}
              <Icon name="chevron" size={14} className="flow-step-row-chevron" />
            </button>
            {tools ? <div className="flow-step-row-tools">{tools(step, index)}</div> : null}
          </li>
        );
      })}
    </ul>
  );
}

export function StepPager({ steps, current, onOpen }: { steps: readonly FlowStep[]; current: string; onOpen: (id: string) => void }) {
  const t = useTranslator();
  const index = steps.findIndex((step) => step.id === current);
  const previous = index > 0 ? steps[index - 1] : null;
  const next = index >= 0 && index < steps.length - 1 ? steps[index + 1] : null;
  return (
    <div className="row flow-step-pager">
      <button type="button" className="btn btn-sm btn-ghost" disabled={!previous} onClick={() => previous && onOpen(previous.id)} aria-label={t('deployflow.step.previous')} title={previous?.name}>
        <Icon name="chevron" size={14} className="flip-x" /> {t('deployflow.step.previous')}
      </button>
      <span className="xs muted">{t('deployflow.step.position', { n: index + 1, total: steps.length })}</span>
      <button type="button" className="btn btn-sm btn-ghost" disabled={!next} onClick={() => next && onOpen(next.id)} aria-label={t('deployflow.step.next')} title={next?.name}>
        {t('deployflow.step.next')} <Icon name="chevron" size={14} />
      </button>
    </div>
  );
}

export function StepTitle({ step }: { step: FlowStep }) {
  const t = useTranslator();
  return (
    <span className={`flow-step-modal-title kind-${step.kind}`}>
      <span className="flow-step-row-icon">
        <Icon name={KIND_ICON[step.kind]} size={16} />
      </span>
      <span className="stack-xs">
        <span className="xs muted">{t(`deployflow.kind.${step.kind}`)}</span>
        <span>{step.name}</span>
      </span>
    </span>
  );
}

export function StepDetailModal({
  steps,
  catalog,
  openId,
  onOpen,
  onClose,
  editHref,
  issues,
}: {
  steps: readonly FlowStep[];
  catalog: FlowCatalog;
  openId: string | null;
  onOpen: (id: string) => void;
  onClose: () => void;
  editHref?: (id: string) => string;
  issues?: PreflightIssue[];
}) {
  const t = useTranslator();
  const step = openId ? steps.find((item) => item.id === openId) : null;
  if (!step) return null;
  const own = issues?.filter((issue) => issue.step === step.id) ?? [];
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      className="flow-step-modal"
      title={<StepTitle step={step} />}
      footer={
        <>
          <StepPager steps={steps} current={step.id} onOpen={onOpen} />
          <span className="flow-step-modal-gap" />
          {editHref ? (
            <ButtonLink href={editHref(step.id)} icon="edit" variant="primary">
              {t('deployflow.step.edit')}
            </ButtonLink>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </>
      }
    >
      <StepFacts step={step} steps={steps} catalog={catalog} />
      {own.length ? (
        <div className="stack-xs flow-step-modal-issues">
          <span className="label">{t('deployflow.step.issues')}</span>
          <IssueList issues={own} steps={[...steps]} />
        </div>
      ) : null}
    </Modal>
  );
}
