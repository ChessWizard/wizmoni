import { ruleCategory } from '../rules/catalog';
import type { Severity } from '../rules/types';
import type { StatusLevel } from './model';
import { levelOfSeverity, readImpact, worstLevel } from './model';

export const PRIVATE_RULES: ReadonlySet<string> = new Set(['api.client_errors.high']);

export interface ImpactFinding {
  resourceId: string | null;
  severity: Severity;
  status: string;
  ruleKey: string;
}

const ACTIVE = new Set(['OPEN', 'ACKNOWLEDGED']);

export function findingPublicLevel(ruleKey: string, severity: Severity): StatusLevel | null {
  if (PRIVATE_RULES.has(ruleKey)) return null;
  const category = ruleCategory(ruleKey);
  if (category === 'availability') return levelOfSeverity(severity);
  if (category === 'performance') return 'degraded';
  return null;
}

export function findingsImpact(findings: readonly ImpactFinding[], resources: ReadonlySet<string>, activeOnly: boolean): StatusLevel | null {
  const levels = findings
    .filter((finding) => finding.resourceId !== null && resources.has(finding.resourceId) && (!activeOnly || ACTIVE.has(finding.status)))
    .map((finding) => findingPublicLevel(finding.ruleKey, finding.severity))
    .filter((level): level is StatusLevel => level !== null);
  return levels.length ? worstLevel(levels) : null;
}

export function followsFindings(incident: { public: boolean; origin: string; statusImpact: unknown; statusComponents: unknown }): boolean {
  return !incident.public && incident.origin === 'auto' && readImpact(incident.statusImpact) === null && !(Array.isArray(incident.statusComponents) && incident.statusComponents.length > 0);
}
