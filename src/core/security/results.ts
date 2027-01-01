import type { OwaspRisk } from './checks';
import { OWASP_RISKS, isSecurityCheck, securityCheck } from './checks';
import type { CheckState } from './checks';

export const OWN_RULE = 'security.own';
export const IMPORT_RULE = 'security.import';
export const CHECK_KEY_MOST = 200;

export type ResultParams = Record<string, string | number>;
export type Say = (key: string, params?: ResultParams) => string;

export const ownCheckKey = (id: string) => `own.${id}`;

export const isOwnCheck = (check: string) => /^own\.[\w-]{1,60}$/.test(check);

export const isImportedCheck = (check: string) => check.length <= CHECK_KEY_MOST && /^import\.[a-z]+\.\S+$/.test(check);

/** A check a result can stand for: one of the catalogue, one the team wrote, or one another tool brought. */
export const isResultCheck = (check: string) => isSecurityCheck(check) || isOwnCheck(check) || isImportedCheck(check);

export interface ResultFacts {
  check: string;
  rule: string;
  state: CheckState;
  params: ResultParams;
  evidence: Record<string, unknown>;
  reason: string | null;
  resourceName: string;
  fixes: number;
}

/** The rule whose texts describe a result: the check itself, or the rule of another part of the panel that raised it. */
export function ruleOfResult(row: Pick<ResultFacts, 'check' | 'params' | 'evidence'>): string {
  const known = securityCheck(row.check);
  if (!known) return isImportedCheck(row.check) ? IMPORT_RULE : isOwnCheck(row.check) ? OWN_RULE : row.check;
  return [row.evidence.rule, row.params.rule].find((rule): rule is string => typeof rule === 'string' && known.raisedBy.includes(rule)) ?? row.check;
}

function written(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function lines(value: unknown): string[] {
  return written(value)
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
}

export function resultTitle(row: Pick<ResultFacts, 'check' | 'rule' | 'state' | 'params'>, say: Say): string {
  if (isSecurityCheck(row.check)) return say(row.state === 'fail' ? `rule.${row.rule}.title` : `scan.check.${row.check}`) || row.check;
  return told(row.params.name, say) || row.check;
}

export function resultMessage(row: Pick<ResultFacts, 'check' | 'rule' | 'state' | 'params' | 'reason' | 'resourceName'>, say: Say): string {
  if (row.state === 'fail') {
    const message = say(`rule.${row.rule}.message`, { ...row.params, resource: row.resourceName }) || row.check;
    const more = Number(row.params.more) || 0;
    return more > 0 ? `${message} ${say('scan.more', { count: more })}` : message;
  }
  return row.reason ? say(`scan.reason.${row.reason}`) || say(row.reason) || row.reason : '';
}

const told = (value: unknown, say: Say): string => say(written(value)) || written(value);

/** Why the result matters: our own text, or what the team or the other tool wrote about it. */
export function resultAbout(row: Pick<ResultFacts, 'check' | 'rule' | 'params' | 'evidence'>, say: Say): string {
  const own = isSecurityCheck(row.check) ? '' : told(row.evidence.about, say);
  return own || say(`rule.${row.rule}.about`, row.params);
}

export function resultFixes(row: Pick<ResultFacts, 'check' | 'rule' | 'params' | 'evidence' | 'resourceName' | 'fixes'>, say: Say): string[] {
  const own = isSecurityCheck(row.check) ? [] : isImportedCheck(row.check) ? [told(row.evidence.fix, say)].filter(Boolean) : lines(row.evidence.fix);
  if (own.length) return own;
  return Array.from({ length: row.fixes }, (_, index) => say(`rule.${row.rule}.fix.${index + 1}`, { ...row.params, resource: row.resourceName })).filter(Boolean);
}

const isRisk = (value: unknown): value is OwaspRisk => typeof value === 'string' && (OWASP_RISKS as readonly string[]).includes(value);

export function owaspOfResult(row: { check: string; params?: ResultParams }): OwaspRisk | null {
  const known = securityCheck(row.check);
  if (known) return known.owasp;
  return isRisk(row.params?.owasp) ? row.params.owasp : null;
}
