import type { MessageKey, Translator } from './translate';
import { translateDynamic } from './translate';

export interface NamedAnalysis {
  kind: string;
  label: string | null;
  periodic: string | null;
  finding: { ruleKey: string; params: Record<string, string | number> } | null;
  resourceName: string | null;
}

/** What one analysis is about, as the panel lists it. */
export function analysisTitle(item: NamedAnalysis, t: Translator): string {
  if (item.kind === 'postmortem' && item.label) return item.label;
  if (item.periodic) return t(`assessment.title.${item.periodic}` as MessageKey);
  if (item.finding) return translateDynamic(t.locale, `rule.${item.finding.ruleKey}.title`, item.finding.params, item.finding.ruleKey);
  if (item.label) return item.label;
  if (item.kind === 'project') return t('analyses.projectReview');
  return item.resourceName ?? t(`analyses.kind.${item.kind}` as MessageKey);
}
