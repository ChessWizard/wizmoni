'use client';

import { useMemo, useState, useTransition } from 'react';
import type { DashboardRange, Widget } from '@/core/dashboards/model';
import { MAX_WIDGETS } from '@/core/dashboards/model';
import type { PlannedBoard } from '@/core/dashboards/plan';
import { PLAN_PROMPT_MAX } from '@/core/dashboards/plan';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { planDashboardAction } from '../actions';
import type { DashboardSources } from './labels';
import { sourceNames } from './labels';
import type { WidgetProject } from './widget-content';
import { WidgetFrame } from './widget-editor';

export const PLAN_EXAMPLES: MessageKey[] = ['dashboards.plan.example.queues', 'dashboards.plan.example.api', 'dashboards.plan.example.databases', 'dashboards.plan.example.now'];

export function PlanPrompt({ id, value, onChange, onSubmit }: { id: string; value: string; onChange: (value: string) => void; onSubmit?: () => void }) {
  const t = useTranslator();
  return (
    <>
      <div className="field">
        <FieldLabel htmlFor={id} help={t('dashboards.plan.promptHelp')} helpLabel={t('dashboards.help.aria')}>
          {t('dashboards.plan.prompt')}
        </FieldLabel>
        <textarea
          id={id}
          className="textarea"
          rows={4}
          maxLength={PLAN_PROMPT_MAX}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSubmit) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={t('dashboards.plan.placeholder')}
        />
      </div>
      <div className="field">
        <span className="xs faint">{t('dashboards.plan.examples')}</span>
        <div className="row wrap" style={{ gap: 6 }}>
          {PLAN_EXAMPLES.map((key) => (
            <button key={key} type="button" className="btn btn-sm" onClick={() => onChange(t(key))}>
              {t(key)}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

export function PlanThinking() {
  const t = useTranslator();
  return (
    <div className="plan-thinking" role="status">
      <Icon name="assistant" size={18} className="pulse" />
      <span>{t('dashboards.plan.thinking')}</span>
    </div>
  );
}

export function BoardPlanner({
  project,
  range,
  sources,
  current,
  onApply,
  onClose,
}: {
  project: WidgetProject;
  range: DashboardRange;
  sources: DashboardSources;
  current: Widget[];
  onApply: (plan: PlannedBoard, mode: 'append' | 'replace') => void;
  onClose: () => void;
}) {
  const t = useTranslator();
  const names = useMemo(() => sourceNames(sources), [sources]);
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<'append' | 'replace'>(current.length ? 'append' : 'replace');
  const [result, setResult] = useState<{ plan: PlannedBoard; model: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const full = mode === 'append' && current.length >= MAX_WIDGETS;

  const ask = () => {
    if (pending || !prompt.trim() || full) return;
    start(async () => {
      setError(null);
      const outcome = await planDashboardAction(project.id, { prompt, mode, widgets: mode === 'append' ? current : undefined });
      if ('error' in outcome) setError(outcome.error);
      else setResult(outcome);
    });
  };

  const footer = (
    <div className="row">
      {error ? <span className="error-text grow">{hasKey(error) ? t(error as MessageKey) : error}</span> : result ? <span className="xs faint grow">{t('dashboards.plan.model', { model: result.model })}</span> : <span className="grow" />}
      {result ? (
        <button type="button" className="btn" onClick={() => setResult(null)}>
          <Icon name="refresh" size={16} />
          {t('dashboards.plan.again')}
        </button>
      ) : null}
      <button type="button" className="btn" onClick={onClose}>
        {t('common.cancel')}
      </button>
      {result ? (
        <button type="button" className="btn btn-primary" onClick={() => onApply(result.plan, mode)}>
          <Icon name="check" size={16} />
          {mode === 'append' ? t('dashboards.plan.apply.append') : t('dashboards.plan.apply.replace')}
        </button>
      ) : (
        <button type="button" className="btn btn-primary" disabled={pending || !prompt.trim() || full} onClick={ask}>
          {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="assistant" size={16} />}
          {t('dashboards.plan.ask')}
        </button>
      )}
    </div>
  );

  return (
    <Modal open onClose={onClose} title={t('dashboards.plan.title')} size={result ? 'xl' : 'lg'} footer={footer}>
      {result ? (
        <div className="stack">
          <div className="plan-summary">
            <span className="widget-kind">
              <Icon name="assistant" size={16} />
            </span>
            <div className="grow">
              <b>{result.plan.name}</b>
              {result.plan.summary ? <p className="muted small">{result.plan.summary}</p> : null}
            </div>
            <span className="xs faint">{t('dashboards.plan.proposal', { count: result.plan.widgets.length })}</span>
          </div>
          {result.plan.gaps.length ? (
            <div className="notice warn">
              <b>{t('dashboards.plan.gaps')}</b>
              <ul className="plan-gaps">
                {result.plan.gaps.map((gap, index) => (
                  <li key={index}>{gap}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {result.plan.dropped.length ? (
            <details className="notice plan-dropped">
              <summary>{t('dashboards.plan.droppedCount', { count: result.plan.dropped.length })}</summary>
              <ul>
                {result.plan.dropped.map((item, index) => (
                  <li key={index}>
                    <b>{item.title || t('dashboards.plan.untitled')}</b>: {t(`dashboards.plan.drop.${item.reason}` as MessageKey)}
                    {item.detail ? <span className="mono plan-dropped-detail">{item.detail}</span> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <div className="dash-grid plan-grid">
            {result.plan.widgets.map((widget) => (
              <div key={widget.id} className="plan-cell" style={{ gridColumn: `span ${widget.w}`, gridRow: `span ${widget.h}` }}>
                <WidgetFrame widget={widget} project={project} range={range} sources={sources} names={names} note={result.plan.notes[widget.id]} noteLabel={t('dashboards.plan.reasonAria')} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            ask();
          }}
        >
          <PlanPrompt id="plan-prompt" value={prompt} onChange={setPrompt} onSubmit={ask} />
          {current.length ? (
            <div className="field">
              <FieldLabel help={t('dashboards.plan.modeHelp')} helpLabel={t('dashboards.help.aria')}>
                {t('dashboards.plan.mode')}
              </FieldLabel>
              <Segmented<'append' | 'replace'>
                value={mode}
                options={[
                  { value: 'append', label: t('dashboards.plan.mode.append') },
                  { value: 'replace', label: t('dashboards.plan.mode.replace') },
                ]}
                onChange={setMode}
              />
              {full ? <span className="hint warn-text">{t('dashboards.plan.error.full')}</span> : null}
            </div>
          ) : null}
          {pending ? <PlanThinking /> : null}
        </form>
      )}
    </Modal>
  );
}
