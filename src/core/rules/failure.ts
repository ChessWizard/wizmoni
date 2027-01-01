import type { FailureClass, ReachContext } from '../insights/reach';
import { CONFIRM_GAP, CONFIRM_STATE } from '../insights/confirm';
import { accessGap, classifyFailure, failureParams, verdictOf } from '../insights/reach';
import type { ResourceKind } from '../resources/kinds';
import type { RuleDefinition, RuleHit, Severity } from './types';

export const REACH_GROUP = 'reach';

export function failureOf(error: string | null, statusCode: number | null = null): FailureClass | null {
  return error ? classifyFailure(error, statusCode) : null;
}

export function unreadableSeverity(reach: ReachContext | undefined): Severity {
  return reach?.outage || reach?.peerSeen === true ? 'INFO' : 'WARN';
}

export function downRule(kind: ResourceKind, fixes: number, extra?: (context: Parameters<RuleDefinition['evaluate']>[0]) => RuleHit[]): RuleDefinition<{ _: boolean }> {
  return {
    key: `${kind}.down`,
    appliesTo: kind,
    category: 'availability',
    defaults: { _: true },
    fixes,
    confirm: CONFIRM_STATE,
    confirmGroup: REACH_GROUP,
    whenFailed: true,
    evaluate(context) {
      const { error, reach } = context;
      if (!error) return extra ? extra(context) : [];
      const failure = failureOf(error);
      if (verdictOf(failure, reach) !== 'down') return [];
      return [{ subject: 'server', severity: 'CRIT', params: failureParams(error, failure, reach), evidence: { error, failure } }];
    },
  };
}

export function unreadableRule(kind: ResourceKind, fixes: number): RuleDefinition<{ _: boolean }> {
  return {
    key: `${kind}.unreadable`,
    appliesTo: kind,
    category: 'monitoring',
    defaults: { _: true },
    fixes,
    confirm: CONFIRM_GAP,
    confirmGroup: REACH_GROUP,
    whenFailed: true,
    evaluate({ error, reach }) {
      if (!error) return [];
      const failure = failureOf(error);
      if (accessGap(failure) || verdictOf(failure, reach) !== 'unreadable') return [];
      const params = failureParams(error, failure, reach);
      const why = reach?.outage ? 'outage' : reach?.peerSeen === true ? 'peers' : reach?.throughCloud ? 'platform' : 'direct';
      return [{ subject: 'server', severity: unreadableSeverity(reach), params: { ...params, why: `msg:reach.why.${why}` }, evidence: { error, failure, outage: reach?.outage ?? null, peerSeen: reach?.peerSeen ?? null } }];
    },
  };
}

export interface PlatformView {
  platform: string;
  platformInfo: { reachable: boolean; error?: string | null };
}

export function platformGap(current: PlatformView | null, error: string | null, reach: ReachContext | undefined): RuleHit[] {
  const reason = error ?? (current && current.platform !== 'none' && !current.platformInfo.reachable ? current.platformInfo.error || '—' : null);
  if (reason === null) return [];
  const failure = failureOf(reason);
  if (accessGap(failure)) return [];
  return [
    {
      subject: 'platform',
      severity: reach?.outage ? 'INFO' : 'WARN',
      params: { ...failureParams(reason, failure, reach), why: `msg:reach.why.${reach?.outage ? 'outage' : 'platform'}` },
      evidence: { error: reason, failure, outage: reach?.outage ?? null },
    },
  ];
}
