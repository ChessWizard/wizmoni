import { prisma } from '@/services/db/client';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';

export interface IncidentNaming {
  number: number;
  title: string | null;
  leadRuleKey: string | null;
  leadParams: Record<string, string | number>;
}

export interface IncidentName {
  number: number;
  title: string;
}

export function incidentTitle(locale: Locale, incident: IncidentNaming): string {
  if (incident.title?.trim()) return incident.title;
  if (incident.leadRuleKey) return translateDynamic(locale, `rule.${incident.leadRuleKey}.title`, incident.leadParams, incident.leadRuleKey);
  return `#${incident.number}`;
}

export async function incidentNames(incidentIds: (string | null)[], locale: Locale): Promise<Map<string, IncidentName>> {
  const ids = [...new Set(incidentIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map();
  const incidents = await prisma.incident.findMany({
    where: { id: { in: ids } },
    select: { id: true, number: true, title: true, leadFindingId: true, findings: { select: { id: true, ruleKey: true, params: true } } },
  });
  return new Map(
    incidents.map((incident) => {
      const lead = incident.findings.find((finding) => finding.id === incident.leadFindingId) ?? incident.findings[0] ?? null;
      const naming = { number: incident.number, title: incident.title, leadRuleKey: lead?.ruleKey ?? null, leadParams: (lead?.params ?? {}) as Record<string, string | number> };
      return [incident.id, { number: incident.number, title: incidentTitle(locale, naming) }];
    }),
  );
}

export function withIncidentName(params: Record<string, string | number>, incidentId: string | null, names: Map<string, IncidentName>): Record<string, string | number> {
  const name = incidentId ? names.get(incidentId) : undefined;
  return name ? { ...params, number: name.number, title: name.title } : params;
}
