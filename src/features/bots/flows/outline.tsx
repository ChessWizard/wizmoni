'use client';

import type { ReactNode } from 'react';
import type { IssueLevel } from '@/core/botflow/check';
import { flowOrder } from '@/core/botflow/layout';
import type { FlowDefinition, FlowStep } from '@/core/botflow/model';
import { exitsOf, reachable, stepById } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { KIND_ICON, KIND_TONE, exitName, stepName, stepSnippet, targetName } from './bits';

export interface FlowOutlineProps {
  definition: FlowDefinition;
  flows: ReadonlyMap<string, string>;
  selected: string | null;
  current: string | null;
  levels: ReadonlyMap<string, IssueLevel>;
  reach: Record<string, number>;
  started: number;
  marks?: ReadonlyMap<string, 'added' | 'changed'>;
  detail?: (step: FlowStep) => ReactNode;
  onSelect: (id: string) => void;
  onExit?: (step: string, exit: string) => void;
  onAdd?: () => void;
}

export function FlowOutline({ definition, flows, selected, current, levels, reach, started, marks, detail, onSelect, onExit, onAdd }: FlowOutlineProps) {
  const t = useTranslator();
  const format = useFormat();
  const open = reachable(definition);
  const steps = flowOrder(definition)
    .map((id) => stepById(definition, id))
    .filter((step): step is FlowStep => step !== null);
  return (
    <div className="bf-outline">
      <ol>
        {steps.map((step) => {
          const level = levels.get(step.id);
          const count = reach[step.id] ?? 0;
          return (
            <li key={step.id} className={cn('bf-item', `is-${KIND_TONE[step.kind]}`, step.id === selected && 'is-on', step.id === current && 'is-live', !open.has(step.id) && 'is-loose')}>
              <button type="button" className="bf-item-head" aria-pressed={step.id === selected} onClick={() => onSelect(step.id)}>
                <span className="bf-node-icon">
                  <Icon name={KIND_ICON[step.kind]} size={16} />
                </span>
                <span className="bf-node-text">
                  <strong>{stepName(step, t)}</strong>
                  <small>{stepSnippet(step, t, flows)}</small>
                </span>
                {step.id === definition.start ? <em>{t('botflow.canvas.start')}</em> : null}
                {marks?.has(step.id) ? <em className={`is-${marks.get(step.id)}`}>{t(`botflow.claude.mark.${marks.get(step.id) as 'added' | 'changed'}`)}</em> : null}
                {started > 0 && count > 0 ? <span className="bf-item-share">{format.percent(Math.min(1, count / started), 0)}</span> : null}
                {level ? (
                  <span className={`bf-node-flag is-${level}`}>
                    <Icon name="alert" size={11} />
                  </span>
                ) : null}
              </button>
              {detail && step.id === selected ? <div className="bf-item-detail">{detail(step)}</div> : null}
              {exitsOf(step).length ? (
                <ul>
                  {exitsOf(step).map((exit) => {
                    const body = (
                      <>
                        <span className="trunc">{exitName(exit, step, t)}</span>
                        <Icon name="chevron" size={11} />
                        <span className={cn('trunc', !exit.to && 'faint')}>{targetName(definition, exit.to, t)}</span>
                      </>
                    );
                    return (
                      <li key={exit.key}>
                        {onExit ? (
                          <button type="button" onClick={() => onExit(step.id, exit.key)}>
                            {body}
                          </button>
                        ) : (
                          <span>{body}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
      {onAdd ? (
        <button type="button" className="btn btn-primary bf-outline-add" onClick={onAdd}>
          <Icon name="plus" size={15} />
          {t('botflow.canvas.add')}
        </button>
      ) : null}
    </div>
  );
}
