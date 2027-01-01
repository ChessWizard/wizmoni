'use client';

import { useState, useTransition } from 'react';
import type { BoardPeriod } from '@/core/dashboards/model';
import { MAX_WIDGETS } from '@/core/dashboards/model';
import type { CurrentBoard, PlannedBoard } from '@/core/dashboards/plan-changes';
import { choosePlan, planSize, widgetsAfter } from '@/core/dashboards/plan-changes';
import type { MessageKey } from '@/shared/i18n/translate';
import { saidText } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Modal } from '@/shared/ui/interactive';
import { planDashboardAction } from '../actions';
import type { DashboardSources } from './labels';
import { PlanReview } from './plan-review';
import type { WidgetProject } from './widget-parts';
import { settled } from '@/features/assistant/deferred';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import { ClaudeTextarea } from '@/shared/ui/claude-text';

export interface PlanFailure {
  error: string;
  dropped?: PlannedBoard['dropped'];
  gaps?: string[];
  summary?: string;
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
            <b>{item.title || t(`dashboards.kind.${item.kind}`)}</b>: {t(`dashboards.plan.drop.${item.reason}`)}
            {item.detail ? <span className="mono plan-dropped-detail">{item.detail}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function PlanGaps({ gaps }: { gaps: readonly string[] }) {
  const t = useTranslator();
  if (!gaps.length) return null;
  return (
    <div className="notice warn">
      <b>{t('dashboards.plan.gaps')}</b>
      <ul className="plan-gaps">
        {gaps.map((gap, index) => (
          <li key={index}>{gap}</li>
        ))}
      </ul>
    </div>
  );
}

export function PlanFailureNotice({ failure }: { failure: PlanFailure }) {
  const t = useTranslator();
  if (!failure.dropped) return null;
  return (
    <div className="stack">
      <div className="notice warn">
        <b>{t(failure.dropped.length ? 'dashboards.plan.failed.dropped' : 'dashboards.plan.failed.none')}</b>
        {failure.summary ? (
          <p className="small">
            <InlineMarkdown text={failure.summary} />
          </p>
        ) : null}
        <p className="small">{t('dashboards.plan.failed.hint')}</p>
      </div>
      <PlanDropped dropped={failure.dropped} open />
      <PlanGaps gaps={failure.gaps ?? []} />
    </div>
  );
}

const NEW_EXAMPLES: MessageKey[] = ['dashboards.plan.example.queues', 'dashboards.plan.example.api', 'dashboards.plan.example.databases', 'dashboards.plan.example.now'];
const CHANGE_EXAMPLES: MessageKey[] = ['dashboards.plan.example.first', 'dashboards.plan.example.tidy', 'dashboards.plan.example.limits', 'dashboards.plan.example.missing'];

/** What someone wants from a board, in their own words; with `change` the words are about a board that already has widgets. */
export function PlanPrompt({ id, value, onChange, onSubmit, change = false }: { id: string; value: string; onChange: (value: string) => void; onSubmit?: () => void; change?: boolean }) {
  const t = useTranslator();
  return (
    <>
      <div className="field">
        <FieldLabel htmlFor={id} help={t(change ? 'dashboards.plan.promptChangeHelp' : 'dashboards.plan.promptHelp')} helpLabel={t('dashboards.help.aria')}>
          {t(change ? 'dashboards.plan.promptChange' : 'dashboards.plan.prompt')}
        </FieldLabel>
        <ClaudeTextarea
          id={id}
          className="textarea"
          rows={4}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSubmit) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={t(change ? 'dashboards.plan.placeholderChange' : 'dashboards.plan.placeholder')}
        />
      </div>
      <div className="field">
        <span className="xs faint">{t('dashboards.plan.examples')}</span>
        <div className="row wrap" style={{ gap: 6 }}>
          {(change ? CHANGE_EXAMPLES : NEW_EXAMPLES).map((key) => (
            <button key={key} type="button" className="btn btn-sm" onClick={() => onChange(t(key))}>
              {t(key)}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

export function PlanThinking({ change = false }: { change?: boolean }) {
  const t = useTranslator();
  return (
    <div className="plan-thinking" role="status">
      <Icon name="assistant" size={18} className="pulse" />
      <span>{t(change ? 'dashboards.plan.thinkingChange' : 'dashboards.plan.thinking')}</span>
    </div>
  );
}

const NONE: ReadonlySet<string> = new Set();

/** Takes a request in words, shows what Claude would add, change and remove for it, and hands over the changes someone keeps. */
export function BoardPlanner({ project, range, sources, board, onApply, onClose }: { project: WidgetProject; range: BoardPeriod; sources: DashboardSources; board: CurrentBoard; onApply: (plan: PlannedBoard) => void; onClose: () => void }) {
  const t = useTranslator();
  const [prompt, setPrompt] = useState('');
  const attachments = useAttachments('dashboard', project.id);
  const [result, setResult] = useState<{ plan: PlannedBoard; model: string } | null>(null);
  const [left, setLeft] = useState(NONE);
  const [failure, setFailure] = useState<PlanFailure | null>(null);
  const [pending, start] = useTransition();
  const change = board.widgets.length > 0;
  const chosen = result ? choosePlan(result.plan, left) : null;
  const count = chosen ? planSize(chosen) : 0;
  const tooMany = chosen !== null && widgetsAfter(board.widgets, chosen.changes) > MAX_WIDGETS;
  const nothing = result !== null && planSize(result.plan) === 0;
  const ready = !pending && !attachments.busy && Boolean(prompt.trim());

  const ask = () => {
    if (!ready) return;
    start(async () => {
      setFailure(null);
      const outcome = await settled(await planDashboardAction(project.id, { prompt, board, files: attachments.ids }));
      if ('error' in outcome) {
        setFailure(outcome);
        return;
      }
      setLeft(NONE);
      setResult(outcome);
    });
  };

  const leave = (key: string) => {
    const next = new Set(left);
    if (!next.delete(key)) next.add(key);
    setLeft(next);
  };

  const footer = (
    <div className="row">
      {tooMany ? (
        <span className="error-text grow">{t('dashboards.plan.tooMany', { max: MAX_WIDGETS })}</span>
      ) : result && !nothing ? (
        <span className="xs faint grow">{t('dashboards.plan.model', { model: result.model })}</span>
      ) : failure && !failure.dropped ? (
        <span className="error-text grow">{saidText(t, failure.error)}</span>
      ) : (
        <span className="grow" />
      )}
      {result ? (
        <button type="button" className="btn" onClick={() => setResult(null)}>
          <Icon name="refresh" size={16} />
          {t('dashboards.plan.again')}
        </button>
      ) : null}
      <button type="button" className="btn" onClick={onClose}>
        {t(nothing ? 'common.close' : 'common.cancel')}
      </button>
      {chosen ? (
        nothing ? null : (
          <button type="button" className="btn btn-primary" disabled={!count || tooMany} onClick={() => onApply(chosen)}>
            <Icon name="check" size={16} />
            {t('dashboards.plan.apply', { n: count })}
          </button>
        )
      ) : (
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={ask}>
          {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="assistant" size={16} />}
          {t('dashboards.plan.ask')}
        </button>
      )}
    </div>
  );

  return (
    <Modal open onClose={onClose} title={t(change ? 'dashboards.plan.changeTitle' : 'dashboards.plan.title')} size={result && !nothing ? 'xl' : 'lg'} footer={footer}>
      {result ? (
        <div className="stack">
          <div className="plan-summary">
            <span className="widget-kind">
              <Icon name="assistant" size={16} />
            </span>
            <div className="grow">
              {nothing ? <b>{t('dashboards.plan.nothing')}</b> : null}
              {result.plan.summary ? (
                <p className="small">
                  <InlineMarkdown text={result.plan.summary} />
                </p>
              ) : null}
            </div>
          </div>
          <PlanGaps gaps={result.plan.gaps} />
          <PlanDropped dropped={result.plan.dropped} />
          {nothing ? null : <PlanReview plan={result.plan} left={left} onLeave={leave} board={board} project={project} range={range} sources={sources} />}
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            ask();
          }}
        >
          <PlanPrompt id="plan-prompt" value={prompt} onChange={setPrompt} onSubmit={ask} change={change} />
          <AttachField attachments={attachments} disabled={pending} hint={t('dashboards.plan.files')} />
          {pending ? <PlanThinking change={change} /> : failure ? <PlanFailureNotice failure={failure} /> : null}
        </form>
      )}
    </Modal>
  );
}
