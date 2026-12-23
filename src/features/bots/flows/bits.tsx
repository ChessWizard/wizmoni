'use client';

import type { FlowIssue, IssueLevel } from '@/core/botflow/check';
import { START_KEY } from '@/core/botflow/engine';
import type { Exit, FlowDefinition, FlowStep, HeaderKind, StepKind } from '@/core/botflow/model';
import { isJump, stepById } from '@/core/botflow/model';
import { oneLine } from '@/core/botflow/text';
import type { MessageKey, Params, Translator } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';

export const KIND_ICON: Record<StepKind, IconName> = {
  message: 'message',
  ask: 'edit',
  form: 'form',
  template: 'template',
  branch: 'split',
  set: 'braces',
  request: 'api',
  claude: 'assistant',
  wait: 'clock',
  verify: 'lock',
  notify: 'bookmark',
  handoff: 'users',
  flow: 'layers',
  end: 'check',
};

export const KIND_TONE: Record<StepKind, 'talk' | 'logic' | 'link' | 'end'> = {
  message: 'talk',
  ask: 'talk',
  form: 'talk',
  template: 'talk',
  branch: 'logic',
  set: 'logic',
  request: 'link',
  claude: 'link',
  wait: 'logic',
  verify: 'link',
  notify: 'link',
  handoff: 'end',
  flow: 'end',
  end: 'end',
};

export const KIND_GROUPS = [
  { id: 'talk', kinds: ['message', 'ask', 'form', 'template'] },
  { id: 'logic', kinds: ['branch', 'set', 'wait', 'claude'] },
  { id: 'link', kinds: ['request', 'verify', 'notify'] },
  { id: 'end', kinds: ['handoff', 'flow', 'end'] },
] as const satisfies readonly { id: string; kinds: readonly StepKind[] }[];

export const HEADER_ICON: Record<HeaderKind, IconName> = { none: 'x', text: 'edit', image: 'image', video: 'video', document: 'file', audio: 'audio' };

export const LEVEL_TONE: Record<IssueLevel, 'crit' | 'warn' | 'info'> = { error: 'crit', warn: 'warn', info: 'info' };

export function stepName(step: Pick<FlowStep, 'name' | 'kind'>, t: Translator): string {
  return step.name.trim() || t(`botflow.kind.${step.kind}`);
}

export function targetName(definition: FlowDefinition, to: string, t: Translator): string {
  if (!to || to === '@end') return t('botflow.target.end');
  if (isJump(to)) return t(`botflow.target.${to.slice(1) as 'menu' | 'start' | 'back' | 'stop'}`);
  const step = stepById(definition, to);
  return step ? stepName(step, t) : t('botflow.target.missing');
}

export function exitName(exit: Pick<Exit, 'role' | 'label'>, step: FlowStep, t: Translator): string {
  if (exit.role === 'option' || exit.role === 'rule') return exit.label.trim() || t('botflow.exit.unnamed');
  if (exit.role === 'late' && step.kind === 'wait') return t('botflow.exit.lateWait');
  return t(`botflow.exit.${exit.role}`);
}

export function stepSnippet(step: FlowStep, t: Translator, flows: ReadonlyMap<string, string> = new Map()): string {
  switch (step.kind) {
    case 'message':
      return oneLine(step.text) || (step.header.kind !== 'none' ? t(`botflow.header.${step.header.kind}`) : t('botflow.snippet.empty'));
    case 'ask':
    case 'notify':
      return oneLine(step.text) || t('botflow.snippet.empty');
    case 'form': {
      const count = step.screens.reduce((sum, screen) => sum + screen.fields.length, 0);
      return oneLine(step.text) || t('botflow.snippet.form', { count });
    }
    case 'template':
      return step.template.trim() || t('botflow.snippet.empty');
    case 'branch':
      return t('botflow.snippet.branch', { count: step.rules.length });
    case 'set':
      return step.values.map((value) => value.name).filter(Boolean).join(', ') || t('botflow.snippet.empty');
    case 'request':
      return step.url.trim() ? `${step.method} ${step.url.trim().replace(/^https?:\/\//, '')}` : t('botflow.snippet.empty');
    case 'claude':
      return oneLine(step.instruction) || t(`botflow.claude.use.${step.use}`);
    case 'wait':
      return step.until === 'time' ? t(`botflow.snippet.wait.${step.unit}`, { count: step.amount }) : t(`botflow.wait.until.${step.until}`);
    case 'verify':
      return t('botflow.snippet.verify', { length: step.length, minutes: step.minutes });
    case 'handoff':
      return oneLine(step.text) || oneLine(step.reason) || t('botflow.snippet.handoff');
    case 'flow':
      return flows.get(step.flow) ?? t('botflow.snippet.empty');
    default:
      return oneLine(step.text) || t('botflow.snippet.end');
  }
}

export function issueText(issue: Pick<FlowIssue, 'key' | 'params'>, definition: FlowDefinition, t: Translator): string {
  const params: Params = { ...issue.params };
  if (typeof params.what === 'string') params.what = t(`botflow.what.${params.what}` as MessageKey);
  if (typeof params.to === 'string') params.to = stepById(definition, params.to)?.name || params.to;
  return hasKey(issue.key) ? t(issue.key as MessageKey, params) : issue.key;
}

export function errorText(t: Translator, error: string): string {
  return hasKey(error) ? t(error as MessageKey) : error;
}

export function failureText(t: Translator, error: string | null): string {
  if (!error) return '';
  const key = `botflow.failure.${error}`;
  return hasKey(key) ? t(key as MessageKey) : errorText(t, error);
}

export function worstLevel(issues: readonly FlowIssue[]): Map<string, IssueLevel> {
  const rank: Record<IssueLevel, number> = { info: 0, warn: 1, error: 2 };
  const out = new Map<string, IssueLevel>();
  for (const issue of issues) {
    if (!issue.step || issue.level === 'info') continue;
    const have = out.get(issue.step);
    if (!have || rank[issue.level] > rank[have]) out.set(issue.step, issue.level);
  }
  return out;
}

export function startLink(phone: string, word: string): string {
  return `https://wa.me/${phone}${word ? `?text=${encodeURIComponent(word)}` : ''}`;
}

export { START_KEY };
