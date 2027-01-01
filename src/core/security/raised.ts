import type { Severity } from '../rules/types';
import type { CheckOutcome } from './checks';
import { failed, worstOf } from './checks';
import type { ResultParams } from './results';

const RAISED_KEPT = 20;

/** A finding of another part of the panel that answers one of the checks. */
export interface RaisedFinding {
  id: string;
  rule: string;
  severity: Severity;
  params: ResultParams;
}

/** The result of a check the panel watches all the time anyway: the worst finding speaks for it, and every one of them is noted down. */
export function raisedOutcome(check: string, findings: readonly RaisedFinding[], resourceName = ''): CheckOutcome {
  const worst = worstOf(findings.map((finding) => finding.severity));
  const lead = findings.find((finding) => finding.severity === worst) ?? findings[0];
  const rest = findings.filter((finding) => finding !== lead);
  const named = (params: ResultParams) => (resourceName ? { ...params, resource: resourceName } : params);
  return failed(check, lead.severity, rest.length ? { ...lead.params, more: rest.length } : lead.params, {
    findingIds: [lead, ...rest].slice(0, RAISED_KEPT).map((finding) => finding.id),
    rule: lead.rule,
    ...(rest.length ? { raised: [lead, ...rest].slice(0, RAISED_KEPT).map(({ rule, params }) => ({ rule, params: named(params) })) } : {}),
  });
}
