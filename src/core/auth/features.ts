import type { Area, AreaPermission } from './claims';

export const FEATURES = {
  'resources.topology': 'view',
  'resources.traces': 'view',
  'resources.explorer': 'view',
  'resources.explorer.performance': 'operate',
  'resources.explorer.contents': 'operate',
  'resources.explorer.sql': 'operate',
  'resources.logs': 'operate',
  'resources.messages': 'operate',
  'resources.certificates': 'view',
  'resources.certificates.renew': 'operate',
  'resources.certificates.manage': 'configure',
  'resources.revisions': 'view',
  'resources.revisions.change': 'operate',
  'resources.executions': 'view',
  'resources.executions.run': 'operate',
  'resources.executions.schedule': 'operate',
  'resources.executions.logs': 'operate',
  'resources.security': 'view',
  'resources.costs': 'view',
  'resources.collect': 'operate',
  'resources.scale': 'operate',
  'resources.manage': 'configure',
  'resources.manage.delete': 'configure',
  'resources.relations': 'configure',

  'dashboards.export': 'view',
  'dashboards.views': 'view',
  'dashboards.views.share': 'operate',
  'dashboards.views.manage': 'configure',
  'dashboards.edit': 'operate',
  'dashboards.edit.query': 'operate',
  'dashboards.edit.claude': 'operate',
  'dashboards.edit.others': 'configure',
  'dashboards.reports': 'operate',
  'dashboards.share': 'configure',

  'insights.system': 'view',
  'insights.analyses': 'view',
  'insights.act': 'operate',
  'insights.claude': 'operate',
  'insights.rules': 'view',
  'insights.rules.manage': 'configure',

  'reliability.slos': 'view',
  'reliability.slos.manage': 'configure',
  'reliability.checks': 'view',
  'reliability.checks.run': 'operate',
  'reliability.checks.manage': 'configure',
  'reliability.logMetrics': 'view',
  'reliability.logMetrics.run': 'operate',
  'reliability.logMetrics.manage': 'configure',
  'reliability.deploys': 'view',
  'reliability.deploys.add': 'operate',
  'reliability.deploys.delete': 'configure',
  'reliability.statusPage': 'view',
  'reliability.statusPage.publish': 'operate',
  'reliability.statusPage.manage': 'configure',

  'incidents.act': 'operate',
  'incidents.act.notes': 'operate',
  'incidents.act.page': 'operate',
  'incidents.act.publish': 'operate',
  'incidents.claude': 'operate',
  'incidents.postmortems': 'operate',
  'incidents.runbooks': 'view',
  'incidents.runbooks.run': 'operate',
  'incidents.runbooks.manage': 'configure',
  'incidents.silences': 'view',
  'incidents.silences.manage': 'operate',
  'incidents.silences.maintenance': 'configure',
  'incidents.oncall': 'view',
  'incidents.oncall.override': 'operate',
  'incidents.oncall.manage': 'configure',
  'incidents.escalation': 'view',
  'incidents.escalation.manage': 'configure',
  'incidents.settings': 'configure',

  'notifications.channels': 'configure',
  'notifications.channels.test': 'configure',

  'assistant.chat': 'operate',
  'assistant.chat.files': 'operate',
  'assistant.act': 'operate',
  'assistant.analyses': 'operate',
  'assistant.playbooks': 'operate',

  'help.write': 'operate',
  'help.publish': 'operate',
  'help.translate': 'operate',
  'help.claude': 'operate',
  'help.centers': 'configure',
  'help.centers.design': 'configure',
  'help.centers.domains': 'configure',
  'help.centers.routing': 'configure',

  'delivery.runs': 'view',
  'delivery.runs.logs': 'view',
  'delivery.runs.start': 'operate',
  'delivery.runs.control': 'operate',
  'delivery.runs.rollback': 'operate',
  'delivery.runs.claude': 'operate',
  'delivery.workflows': 'view',
  'delivery.workflows.draft': 'operate',
  'delivery.workflows.save': 'configure',
  'delivery.pulls': 'view',
  'delivery.pulls.review': 'operate',
  'delivery.pulls.merge': 'operate',
  'delivery.pulls.conflicts': 'operate',
  'delivery.pulls.claude': 'operate',
  'delivery.deployFlows': 'view',
  'delivery.deployFlows.run': 'operate',
  'delivery.deployFlows.approve': 'operate',
  'delivery.deployFlows.claude': 'operate',
  'delivery.deployFlows.manage': 'configure',
  'delivery.regression': 'view',
  'delivery.regression.manage': 'configure',
  'delivery.sync': 'operate',
  'delivery.connections': 'configure',
  'delivery.connections.links': 'configure',

  'planning.forecast': 'view',
  'planning.whatif': 'view',
  'planning.dependencies': 'view',
  'planning.dependencies.manage': 'configure',
  'planning.settings': 'configure',

  'costs.budgets': 'view',
  'costs.budgets.manage': 'configure',
  'costs.savings': 'view',
  'costs.savings.act': 'operate',
  'costs.sync': 'operate',
  'costs.sources': 'configure',
  'costs.rates': 'configure',
  'costs.settings': 'configure',

  'flows.run': 'operate',
  'flows.manage': 'configure',
  'flows.manage.tokens': 'configure',

  'backups.run': 'operate',
  'backups.verify': 'operate',
  'backups.policies': 'configure',
  'backups.targets': 'configure',

  'environments.history': 'view',
  'environments.values': 'operate',
  'environments.sync': 'operate',
  'environments.targets': 'configure',
  'environments.protection': 'configure',
  'environments.manage': 'configure',

  'secrets.values': 'operate',
  'secrets.values.delete': 'configure',
  'secrets.reveal': 'configure',
  'secrets.targets': 'configure',
  'secrets.approve': 'configure',
  'secrets.stores': 'configure',
  'secrets.tokens': 'configure',

  'onprem.download': 'operate',
  'onprem.servers': 'operate',
  'onprem.servers.remove': 'configure',
  'onprem.upgrades': 'operate',
  'onprem.mail': 'operate',
  'onprem.images': 'operate',
  'onprem.licences': 'configure',
  'onprem.remote': 'view',
  'onprem.remote.containers': 'operate',
  'onprem.remote.commands': 'operate',
  'onprem.remote.resources': 'operate',
  'onprem.remote.console': 'configure',
  'onprem.remote.connect': 'configure',
  'onprem.manage': 'configure',

  'tests.scenarios': 'view',
  'tests.scenarios.manage': 'operate',
  'tests.scenarios.claude': 'operate',
  'tests.runs': 'view',
  'tests.runs.start': 'operate',
  'tests.runs.baselines': 'operate',
  'tests.runs.production': 'configure',
  'tests.loadTests': 'view',
  'tests.loadTests.import': 'operate',
  'tests.loadTests.manage': 'configure',
  'tests.chaos': 'view',
  'tests.chaos.stop': 'operate',
  'tests.chaos.run': 'configure',
  'tests.chaos.manage': 'configure',

  'security.scans': 'view',
  'security.scans.run': 'operate',
  'security.scans.manage': 'configure',
  'security.attacks': 'view',
  'security.attacks.act': 'operate',
  'security.attacks.block': 'configure',
  'security.exposure': 'view',
  'security.cloud': 'view',
  'security.cloud.change': 'configure',
  'security.keys': 'view',
  'security.keys.replace': 'configure',
  'security.certificates': 'view',
  'security.findings': 'operate',
  'security.claude': 'operate',
  'security.members': 'view',
  'security.members.manage': 'configure',
  'security.settings': 'configure',

  'settings.credentials': 'configure',
  'settings.ingest': 'configure',
  'settings.claude': 'configure',
  'settings.project': 'configure',
  'settings.project.delete': 'configure',

  'bots.conversations': 'view',
  'bots.conversations.reply': 'operate',
  'bots.conversations.delete': 'configure',
  'bots.meetings': 'view',
  'bots.meetings.run': 'operate',
  'bots.meetings.delete': 'configure',
  'bots.flows': 'view',
  'bots.flows.edit': 'configure',
  'bots.flows.publish': 'configure',
  'bots.flows.secrets': 'configure',
  'bots.try': 'operate',
  'bots.try.live': 'configure',
  'bots.claude': 'configure',
  'bots.knowledge': 'configure',
  'bots.sources': 'view',
  'bots.sources.manage': 'configure',
  'bots.storage': 'configure',
  'bots.storage.databases': 'configure',
  'bots.channels': 'configure',
  'bots.api': 'configure',
  'bots.transfer': 'configure',
  'bots.manage': 'configure',

  'sdk.setups': 'operate',
  'sdk.live': 'operate',
  'sdk.claude': 'operate',

  'products.releases': 'operate',
  'products.releases.tell': 'operate',
  'products.plans': 'configure',
  'products.keys': 'configure',
  'products.registry': 'configure',
  'products.manage': 'configure',
} as const satisfies Record<`${Area}.${string}`, AreaPermission>;

export type Feature = keyof typeof FEATURES;

export const FEATURE_KEYS = Object.keys(FEATURES) as Feature[];

export function isFeature(value: unknown): value is Feature {
  return typeof value === 'string' && Object.hasOwn(FEATURES, value);
}

export function areaOf(feature: Feature): Area {
  return feature.slice(0, feature.indexOf('.')) as Area;
}

export function parentOf(feature: Feature): Feature | null {
  const above = feature.slice(0, feature.lastIndexOf('.'));
  return isFeature(above) ? above : null;
}

export function pathOf(feature: Feature): Feature[] {
  const above = parentOf(feature);
  return above ? [...pathOf(above), feature] : [feature];
}

export function depthOf(feature: Feature): number {
  return pathOf(feature).length;
}

export function featuresOf(area: Area): Feature[] {
  return FEATURE_KEYS.filter((feature) => areaOf(feature) === area);
}

export function childrenOf(owner: Area | Feature): Feature[] {
  return FEATURE_KEYS.filter((feature) => feature.slice(0, feature.lastIndexOf('.')) === owner);
}
