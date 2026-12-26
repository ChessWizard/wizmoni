import type { FlowIssue } from '@/core/botflow/check';
import type { Exit, FlowDefinition, FlowStep } from '@/core/botflow/model';
import { stepById } from '@/core/botflow/model';
import type { MessageKey, Params, Translator } from './translate';
import { hasKey } from './translate';

export function stepName(step: Pick<FlowStep, 'name' | 'kind'>, t: Translator): string {
  return step.name.trim() || t(`botflow.kind.${step.kind}`);
}

export function exitName(exit: Pick<Exit, 'role' | 'label'>, step: FlowStep, t: Translator): string {
  if (exit.role === 'option' || exit.role === 'rule') return exit.label.trim() || t('botflow.exit.unnamed');
  if (exit.role === 'late' && step.kind === 'wait') return t('botflow.exit.lateWait');
  return t(`botflow.exit.${exit.role}`);
}

export function issueText(issue: Pick<FlowIssue, 'key' | 'params'>, definition: FlowDefinition, t: Translator): string {
  const params: Params = { ...issue.params };
  if (typeof params.what === 'string') params.what = t(`botflow.what.${params.what}` as MessageKey);
  if (typeof params.to === 'string') params.to = stepById(definition, params.to)?.name || params.to;
  return hasKey(issue.key) ? t(issue.key as MessageKey, params) : issue.key;
}
