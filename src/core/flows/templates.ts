import type { FlowAction, FlowTrigger } from './types';

export const FLOW_TEMPLATES = ['block', 'breach', 'rescan', 'tell'] as const;
export type FlowTemplateKey = (typeof FLOW_TEMPLATES)[number];

export interface FlowTemplate {
  trigger: FlowTrigger;
  action: FlowAction;
  cooldownSec: number;
}

export function isFlowTemplate(value: unknown): value is FlowTemplateKey {
  return (FLOW_TEMPLATES as readonly unknown[]).includes(value);
}

export function flowTemplate(key: FlowTemplateKey, message: string): FlowTemplate {
  switch (key) {
    case 'block':
      return {
        trigger: { type: 'attack', groups: ['exploit', 'probe', 'login', 'flood'], minSeverity: 'WARN', minStage: 'attempt', resourceIds: [] },
        action: { type: 'block', hours: null, minRequests: 20, most: 10 },
        cooldownSec: 60,
      };
    case 'breach':
      return { trigger: { type: 'attack', groups: [], minSeverity: 'CRIT', minStage: 'breach', resourceIds: [] }, action: { type: 'notify', severity: 'CRIT', message }, cooldownSec: 300 };
    case 'rescan':
      return { trigger: { type: 'attack', groups: [], minSeverity: 'CRIT', minStage: 'answered', resourceIds: [] }, action: { type: 'scan', profileId: '' }, cooldownSec: 3_600 };
    case 'tell':
      return { trigger: { type: 'scan', profileIds: [], minSeverity: 'CRIT' }, action: { type: 'webhook', url: 'https://' }, cooldownSec: 0 };
  }
}

export function isProtective(trigger: FlowTrigger | null, action: FlowAction | null): boolean {
  return trigger?.type === 'attack' || trigger?.type === 'scan' || action?.type === 'block' || action?.type === 'scan';
}
