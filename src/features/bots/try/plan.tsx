'use client';

import { useId } from 'react';
import type { FlowView } from '@/core/botflow/model';
import type { FlowPart } from '@/core/botflow/part';
import { MAX_TEST_FLOWS, isWhole, partProblem, wholeFlow } from '@/core/botflow/part';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import { stepName } from '../flows/bits';

export interface FlowName {
  id: string;
  name: string;
}

function StepRange({ flow, part, onPart }: { flow: FlowView; part: FlowPart; onPart: (part: FlowPart) => void }) {
  const t = useTranslator();
  const id = useId();
  const { steps, start } = flow.definition;
  const problem = partProblem(flow.definition, part);
  const option = (stepId: string) => {
    const step = steps.find((item) => item.id === stepId);
    return step ? stepName(step, t) : stepId;
  };
  return (
    <div className="bt-range">
      <label htmlFor={`${id}-from`}>{t('botflow.try.from')}</label>
      <SelectBox id={`${id}-from`} className="select input-sm" value={part.from || start} onChange={(event) => onPart({ ...part, from: event.target.value })}>
        {steps.map((step) => (
          <option key={step.id} value={step.id}>
            {option(step.id)}
          </option>
        ))}
      </SelectBox>
      <label htmlFor={`${id}-to`}>{t('botflow.try.to')}</label>
      <SelectBox id={`${id}-to`} className="select input-sm" value={part.to} onChange={(event) => onPart({ ...part, to: event.target.value })}>
        <option value="">{t('botflow.try.toEnd')}</option>
        {steps.map((step) => (
          <option key={step.id} value={step.id}>
            {option(step.id)}
          </option>
        ))}
      </SelectBox>
      {problem ? <span className="error-text xs">{t(`botflow.live.error.part.${problem}`)}</span> : null}
    </div>
  );
}

export function PlanEditor({ names, flows, parts, current, onParts, onNeed }: { names: readonly FlowName[]; flows: ReadonlyMap<string, FlowView>; parts: readonly FlowPart[]; current: number | null; onParts: (parts: FlowPart[]) => void; onNeed?: () => void }) {
  const t = useTranslator();
  const set = (index: number, part: FlowPart) => onParts(parts.map((item, at) => (at === index ? part : item)));
  const swap = (index: number, by: -1 | 1) => {
    const next = [...parts];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onParts(next);
  };
  return (
    <div className="bt-plan">
      <ol>
        {parts.map((part, index) => {
          const flow = flows.get(part.flow);
          const whole = isWhole(part);
          const name = names.find((item) => item.id === part.flow)?.name ?? flow?.name ?? '';
          return (
            <li key={index} className={cn('bt-part', current === index && 'is-on')}>
              <span className="bt-number">{index + 1}</span>
              <div className="bt-part-main">
                <SelectBox className="select input-sm" value={part.flow} aria-label={t('botflow.try.flowOf', { number: index + 1 })} onChange={(event) => set(index, wholeFlow(event.target.value))}>
                  {names.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </SelectBox>
                <div className="segmented is-small" role="group" aria-label={t('botflow.try.scopeOf', { name })}>
                  <button type="button" className={whole ? 'is-on' : undefined} aria-pressed={whole} onClick={() => set(index, wholeFlow(part.flow))}>
                    {t('botflow.try.whole')}
                  </button>
                  <button type="button" className={whole ? undefined : 'is-on'} aria-pressed={!whole} disabled={!flow?.definition.steps.length} onClick={() => whole && flow && set(index, { flow: part.flow, from: flow.definition.start || flow.definition.steps[0].id, to: '' })}>
                    {t('botflow.try.partOnly')}
                  </button>
                </div>
                {!whole && flow ? <StepRange flow={flow} part={part} onPart={(next) => set(index, next)} /> : null}
              </div>
              {parts.length > 1 ? (
                <span className="bt-part-tools">
                  <button type="button" className="icon-btn" disabled={index === 0} aria-label={t('botflow.field.upShort')} onClick={() => swap(index, -1)}>
                    <Icon name="down" size={13} className="bf-flip" />
                  </button>
                  <button type="button" className="icon-btn" disabled={index === parts.length - 1} aria-label={t('botflow.field.downShort')} onClick={() => swap(index, 1)}>
                    <Icon name="down" size={13} />
                  </button>
                  <button type="button" className="icon-btn" aria-label={t('botflow.try.removeFlow', { name })} onClick={() => onParts(parts.filter((_, at) => at !== index))}>
                    <Icon name="x" size={13} />
                  </button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      {parts.length < MAX_TEST_FLOWS && names.length ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            onNeed?.();
            const used = new Set(parts.map((part) => part.flow));
            onParts([...parts, wholeFlow((names.find((item) => !used.has(item.id)) ?? names[0]).id)]);
          }}
        >
          <Icon name="plus" size={13} />
          {t('botflow.try.addFlow')}
        </button>
      ) : null}
      <p className="hint">{t('botflow.try.planHint')}</p>
    </div>
  );
}

export function PlanInputs({ inputs, values, onValue }: { inputs: readonly { name: string; sample: string }[]; values: Readonly<Record<string, string>>; onValue: (name: string, value: string) => void }) {
  const t = useTranslator();
  const id = useId();
  if (!inputs.length) return null;
  return (
    <div className="bt-inputs">
      <p className="hint">{t('botflow.try.inputs')}</p>
      {inputs.map((input) => (
        <div key={input.name} className="bt-input">
          <label htmlFor={`${id}-${input.name}`} className="mono xs">
            {input.name}
          </label>
          <input id={`${id}-${input.name}`} className="input input-sm" value={values[input.name] ?? input.sample} maxLength={4000} onChange={(event) => onValue(input.name, event.target.value)} />
        </div>
      ))}
    </div>
  );
}
