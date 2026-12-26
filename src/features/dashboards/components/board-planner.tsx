'use client';

import { useMemo, useState, useTransition } from 'react';
import type { BoardPeriod, Widget } from '@/core/dashboards/model';
import { MAX_WIDGETS } from '@/core/dashboards/model';
import type { PlannedBoard } from '@/core/dashboards/plan';
import { PLAN_PROMPT_MAX } from '@/core/dashboards/plan';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { planDashboardAction } from '../actions';
import type { DashboardSources } from './labels';
import { sourceNames } from './labels';
import type { WidgetProject } from './widget-content';
import { WidgetFrame } from './widget-editor';
import { settled } from '@/features/assistant/deferred';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';

export interface PlanFailure {
  error: string;
  dropped?: PlannedBoard['dropped'];
  gaps?: string[];
}

export function PlanDropped({ dropped, open = false }: { dropped: PlannedBoard['dropped']; open?: boolean }) {
  const t = useTranslator();
  if (!dropped.length) return null;
  return (
    <details className="notice plan-dropped" open={open}>
      <summary>{t('dashboards.plan.droppedCount', { count: dropped.length })}</summary>
      <ul>
        {dropped.map((item, index) => (
          <li key={index}>
            <b>{item.title || t('dashboards.plan.untitled')}</b>: {t(`dashboards.plan.drop.${item.reason}` as MessageKey)}
            {item.detail ? <span className="mono plan-dropped-detail">{item.detail}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function PlanFailureNotice({ failure }: { failure: PlanFailure }) {
  const t = useTranslator();
  const gaps = failure.gaps ?? [];
  if (!failure.dropped) return null;
  return (
    <div className="stack">
      <div className="notice warn">
        <b>{t(failure.dropped.length ? 'dashboards.plan.failed.dropped' : 'dashboards.plan.failed.none')}</b>
        <p className="small">{t('dashboards.plan.failed.hint')}</p>
      </div>
      <PlanDropped dropped={failure.dropped} open />
      {gaps.length ? (
        <div className="notice warn">
          <b>{t('dashboards.plan.gaps')}</b>
          <ul className="plan-gaps">
            {gaps.map((gap, index) => (
              <li key={index}>{gap}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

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
  range: BoardPeriod;
  sources: DashboardSources;
  current: Widget[];
  onApply: (plan: PlannedBoard, mode: 'append' | 'replace') => void;
  onClose: () => void;
}) {
  const t = useTranslator();
  const names = useMemo(() => sourceNames(sources), [sources]);
  const [prompt, setPrompt] = useState('');
  const attachments = useAttachments('dashboard', project.id);
  const [mode, setMode] = useState<'append' | 'replace'>(current.length ? 'append' : 'replace');
  const [result, setResult] = useState<{ plan: PlannedBoard; model: string } | null>(null);
  const [failure, setFailure] = useState<PlanFailure | null>(null);
  const [pending, start] = useTransition();
  const full = mode === 'append' && current.length >= MAX_WIDGETS;
  const error = failure?.error ?? null;

  const ask = () => {
    if (pending || attachments.busy || !prompt.trim() || full) return;
    start(async () => {
      setFailure(null);
      const outcome = await settled(await planDashboardAction(project.id, { prompt, mode, widgets: mode === 'append' ? current : undefined, files: attachments.ids }));
      if ('error' in outcome) setFailure(outcome);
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
        <button type="button" className="btn btn-primary" disabled={pending || attachments.busy || !prompt.trim() || full} onClick={ask}>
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
              {result.plan.summary ? <p className="muted small"><InlineMarkdown text={result.plan.summary} /></p> : null}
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
          <PlanDropped dropped={result.plan.dropped} />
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
          <AttachField attachments={attachments} disabled={pending} hint={t('dashboards.plan.files')} />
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
          {pending ? <PlanThinking /> : failure ? <PlanFailureNotice failure={failure} /> : null}
        </form>
      )}
    </Modal>
  );
}
