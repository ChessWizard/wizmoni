import type { FlowAction, FlowTrigger } from '@/core/flows/types';
import { ROLLBACK_FROM_TRIGGER } from '@/core/flows/types';
import type { Translator } from '@/shared/i18n/translate';

export type FlowNames = Record<string, string>;

export function describeTrigger(t: Translator, duration: (seconds: number) => string, trigger: FlowTrigger | null, names: FlowNames): string {
  if (!trigger) return '—';
  const targets = (ids: readonly string[]) => ids.map((id) => names[id] ?? '?').join(', ');
  switch (trigger.type) {
    case 'interval':
      return t('flow.summary.interval', { every: duration(trigger.everySec) });
    case 'finding':
      return t('flow.summary.finding', { count: trigger.ruleKeys.length || t('flow.summary.any'), severity: t(`severity.${trigger.minSeverity}`) });
    case 'schedule':
      return t('flow.summary.schedule', { cron: trigger.cron, zone: trigger.timeZone });
    case 'regression':
      return trigger.resourceIds.length ? t('flow.summary.regression', { targets: targets(trigger.resourceIds) }) : t('flow.summary.regressionAny');
    case 'deploy':
      return trigger.resourceIds.length ? t('flow.summary.deploy', { targets: targets(trigger.resourceIds) }) : t('flow.summary.deployAny');
    case 'attack': {
      const params = {
        groups: trigger.groups.length ? trigger.groups.map((group) => t(`attack.group.${group}`)).join(', ') : t('flow.summary.anyAttack'),
        severity: t(`severity.${trigger.minSeverity}`),
        stage: t(`flow.trigger.stage.${trigger.minStage}`),
        targets: targets(trigger.resourceIds),
      };
      return trigger.resourceIds.length ? t('flow.summary.attackOn', params) : t('flow.summary.attack', params);
    }
    case 'scan':
      return trigger.profileIds.length ? t('flow.summary.scanOf', { plans: targets(trigger.profileIds), severity: t(`severity.${trigger.minSeverity}`) }) : t('flow.summary.scanAny', { severity: t(`severity.${trigger.minSeverity}`) });
    case 'external':
      return t('flow.summary.external');
  }
}

export function describeAction(t: Translator, action: FlowAction | null, names: FlowNames): string {
  if (!action) return '—';
  switch (action.type) {
    case 'scale_fixed':
      return t('flow.summary.scaleFixed', { worker: names[action.workerId] ?? '?', instances: action.instances });
    case 'scale_auto':
      return t('flow.summary.scaleAuto', { worker: names[action.workerId] ?? '?', min: action.min, max: action.max, util: Math.round(action.targetUtilization * 100) });
    case 'notify':
      return t('flow.summary.notify', { message: action.message });
    case 'webhook':
      return t('flow.summary.webhook', { host: action.url.replace(/^https?:\/\//, '').split('/')[0] });
    case 'backup':
      return t('flow.summary.backup', { policy: names[action.policyId] ?? '?' });
    case 'resize':
      return t('flow.summary.resize', { worker: names[action.workerId] ?? '?', cpu: action.cpu, memory: action.memory });
    case 'pipeline':
      return t('flow.summary.pipeline', { workflow: action.workflow.split('/').pop() ?? action.workflow, repository: names[action.repositoryId] ?? '?', ref: action.ref ?? t('flow.summary.defaultRef') });
    case 'slo_limit':
      return t('flow.summary.sloLimit', { slo: names[action.sloId] ?? '?', factor: action.factor, min: action.min, max: action.max, window: Math.round(action.windowSec / 60) });
    case 'rollback':
      return action.linkId === ROLLBACK_FROM_TRIGGER ? t('flow.summary.rollbackTrigger') : t('flow.summary.rollback', { target: names[action.linkId] ?? '?' });
    case 'block': {
      const what = action.hours === null ? t('flow.summary.block', { min: action.minRequests, most: action.most }) : action.hours === 0 ? t('flow.summary.blockForever', { min: action.minRequests, most: action.most }) : t('flow.summary.blockFor', { min: action.minRequests, most: action.most, hours: action.hours });
      return action.placeIds ? t('flow.summary.blockIn', { what, places: action.placeIds.map((id) => names[id] ?? '?').join(', ') }) : what;
    }
    case 'scan':
      return action.profileId ? t('flow.summary.scanPlan', { plan: names[action.profileId] ?? '?' }) : t('flow.summary.scan');
  }
}
