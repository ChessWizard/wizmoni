import { z } from 'zod';

export const incidentSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  minSeverity: z.enum(['WARN', 'CRIT']).default('WARN'),
  groupWindowMin: z.number().int().min(1).max(1440).default(30),
  hops: z.number().int().min(0).max(4).default(2),
  notifyPer: z.enum(['incident', 'finding']).default('incident'),
  settleMin: z.number().int().min(0).max(1440).default(10),
  reopenMin: z.number().int().min(0).max(1440).default(30),
  autoPostmortem: z.enum(['off', 'crit', 'all']).default('crit'),
  deployGraceMin: z.number().int().min(0).max(240).default(10),
});
export type IncidentSettings = z.infer<typeof incidentSettingsSchema>;

export function readIncidentSettings(value: unknown): IncidentSettings {
  const parsed = incidentSettingsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : incidentSettingsSchema.parse({});
}

export const INCIDENT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'MONITORING', 'RESOLVED'] as const;
export type IncidentStatusName = (typeof INCIDENT_STATUSES)[number];
export const ACTIVE_INCIDENT_STATUSES: IncidentStatusName[] = ['OPEN', 'ACKNOWLEDGED', 'MONITORING'];

export const INCIDENT_EVENT_KINDS = [
  'created',
  'finding.joined',
  'finding.resolved',
  'finding.archived',
  'finding.removed',
  'severity',
  'status',
  'owner',
  'title',
  'note',
  'escalation.paged',
  'escalation.exhausted',
  'escalation.policy',
  'visibility',
  'runbook.step',
  'flow.run',
  'analysis',
  'postmortem',
  'update',
  'merged',
  'silenced',
  'deploy',
  'archived',
  'unarchived',
] as const;
export type IncidentEventKind = (typeof INCIDENT_EVENT_KINDS)[number];
