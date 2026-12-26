'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FlowForm } from '@/core/botflow/model';
import type { AdviceStepView, AdviceTarget } from '@/core/bots/advice';
import { describeError } from '@/core/format/errors';
import type { AdviceFlowView } from '@/services/bots/advisor-flow';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { Typing } from '@/features/assistant/components/chat-bits';
import { settled } from '@/features/assistant/deferred';
import { decideAdviceStepAction, designAdviceFlowAction, openAdviceFlowAction } from '../advisor-actions';
import { saveFlowAction } from '../flow-actions';
import type { DesignSession } from '../flows/claude';
import { ClaudeEdit, ClaudeFlows } from '../flows/claude';
import { shownError } from './advice-card';

export interface FlowReviewProps {
  step: AdviceStepView;
  problem: string | null;
  locale: Locale;
  open: FlowForm | null;
  onApply: ((next: FlowForm) => void) | null;
  onChange: (step: AdviceStepView) => void;
  onClose: () => void;
}

export function FlowReview({ step, problem, locale, open, onApply, onChange, onClose }: FlowReviewProps) {
  const t = useTranslator();
  const [view, setView] = useState<AdviceFlowView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  const load = useEffectEvent(() => openAdviceFlowAction(step.id, open));
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    load()
      .then((found) => ('error' in found ? setError(found.error) : setView(found)))
      .catch((failed: unknown) => setError(describeError(failed)));
  }, []);

  if (!view)
    return (
      <Modal open onClose={onClose} title={t(step.payload.input.kind === 'flow.create' ? 'botflow.claude.title' : 'botflow.claude.change')}>
        {error ? <Notice tone="crit">{shownError(error, t)}</Notice> : <Typing />}
      </Modal>
    );

  const settle = async (made: AdviceTarget[]) => {
    const result = await decideAdviceStepAction(step.id, 'done', made);
    if ('step' in result) onChange(result.step);
    onClose();
  };
  const session: DesignSession = {
    brief: view.brief,
    design: view.design,
    earlier: view.earlier,
    stale: view.stale,
    ask: async (input) => {
      const answer = await settled(await designAdviceFlowAction(step.id, { ...input, open }));
      if (!('error' in answer)) onChange({ ...step, prepared: true });
      return answer;
    },
  };
  if (!view.flow) return <ClaudeFlows botId={view.bot.id} bot={view.bot} mode={view.mode} problem={problem} locale={locale} session={session} onCreated={settle} onClose={onClose} />;
  const { flow } = view;
  return (
    <ClaudeEdit
      botId={view.bot.id}
      flowId={flow.id}
      form={flow.form}
      bot={view.bot}
      problem={problem}
      locale={locale}
      session={session}
      onApply={async (next) => {
        if (onApply) onApply(next);
        else {
          const saved = await saveFlowAction(view.bot.id, flow.id, next, flow.revision);
          if ('error' in saved) return saved.error;
        }
        await settle([{ id: flow.id, name: next.name }]);
        return null;
      }}
      onClose={onClose}
    />
  );
}
