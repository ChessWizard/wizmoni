import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_EXPORT_KINDS, AUDIT_EXPORT_START, exportCloud } from '@/core/audit/export';
import { PROJECT_ROLES } from '@/core/auth/access';
import { AREAS, LEVELS } from '@/core/auth/claims';
import { FEATURE_KEYS } from '@/core/auth/features';
import { ROLES } from '@/core/auth/roles';
import { PASSWORD_MODES, SSO_PROVIDERS } from '@/core/auth/sso';
import { BACKUP_STRATEGIES } from '@/core/backups/types';
import { ASSERT_OPS, ASSERT_TARGETS, CHECK_KINDS } from '@/core/checks/model';
import { EFFORTS } from '@/core/claude/prompts';
import { AWS_GUARDS } from '@/core/cloudsec/aws';
import { EVENT_KINDS } from '@/core/cloudsec/events';
import { GCP_GUARDS } from '@/core/cloudsec/gcp';
import { CLOUD_AREAS, CLOUD_PARTS, CLOUD_RULES, FACT_LABELS, PART_STATES } from '@/core/cloudsec/model';
import { REPAIR_WORDS } from '@/core/cloudsec/repairs';
import { BUDGET_LEVELS, BUDGET_SCOPES } from '@/core/costs/budgets';
import { COST_GROUPS, COST_METRICS, COST_RANGES } from '@/core/costs/query';
import { COST_SPLITS } from '@/core/costs/rates';
import { SAVING_KINDS } from '@/core/costs/savings';
import { VOLUME_KEYS } from '@/core/costs/settings';
import { UNIT_RANGES } from '@/core/costs/unit';
import { METRIC_STYLES, PIPELINE_FILTERS, STATE_SCOPES, STAT_AGGREGATES, WIDGET_GROUP_KEYS, WIDGET_HEIGHTS, WIDGET_KINDS, WIDGET_WIDTHS } from '@/core/dashboards/model';
import { CHANGED_SETTINGS, DROP_REASONS } from '@/core/dashboards/plan-settings';
import { QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS } from '@/core/dashboards/query';
import { HEAT_LAYOUTS, STATE_MARKS } from '@/core/dashboards/shapes';
import { FILTER_KINDS, SORT_DIRECTIONS } from '@/core/dashboards/table';
import { CHECK_STATUSES } from '@/core/delivery/regression';
import { DEPLOY_SOURCES } from '@/core/deploys/model';
import { VALUE_WARNINGS } from '@/core/environments/classify';
import { GENERATE_STYLES } from '@/core/environments/generate';
import { ENTRY_TYPES, ENV_FILE_FORMATS, REQUEST_FACTS, STAGES, STORE_KINDS, TARGET_KINDS } from '@/core/environments/model';
import { CHANGE_ACTIONS, CHANGE_REASONS, PLACEMENTS, TARGET_STATES } from '@/core/environments/plan';
import { INGEST_SCOPES } from '@/core/ingest/tokens';
import { failureParams } from '@/core/insights/reach';
import { LOG_LEVEL_FILTERS } from '@/core/logs/query';
import { NOTIFICATION_GROUPS, NOTIFICATION_KINDS, SELECTABLE_KINDS } from '@/core/notifications/types';
import { OBSERVE_RULES, OBSERVE_SOURCES } from '@/core/observe/rules';
import { ACCESS_ABILITIES, INSTALL_ACCESS, UPGRADE_MODES } from '@/core/onprem/access';
import { ATTENTION_KEYS } from '@/core/onprem/attention';
import { API_SCOPES, KEY_KINDS, SCOPE_SETS } from '@/core/api/keys';
import { WEB_CORNERS, WEB_LAYOUTS, WEB_MODES, WEB_PRESETS, WEB_VISITORS } from '@/core/webchat/model';
import { INSTALL_WAYS } from '@/core/webchat/snippets';
import { LICENCE_STATES } from '@/core/onprem/licence';
import { MAIL_KINDS } from '@/core/onprem/mail';
import { CODE_HOURS, KEY_STATES, REGISTRY_KINDS, registryCloud } from '@/core/onprem/model';
import { CHANNELS, RELEASE_KINDS, RELEASE_STATES, RELEASE_WARNINGS, SUPPORT_STATES } from '@/core/onprem/release';
import { SERVICE_STATES } from '@/core/onprem/report';
import { TURN_STATES, UPGRADE_ORIGINS, UPGRADE_STATES, progressSchema } from '@/core/onprem/upgrade';
import { END_REASONS, FAULT_TYPES, RUN_STATUSES, VERDICTS } from '@/core/planning/chaos';
import { FAILURE_BEHAVIOURS } from '@/core/planning/dependencies';
import { FORECAST_KEYS } from '@/core/planning/forecast';
import { LOAD_FORMATS, LOAD_SIGNALS } from '@/core/planning/loadtest';
import { GRANTS, REMOTE_TYPES } from '@/core/remote/model';
import { RESOURCE_KINDS, WORKER_PLATFORMS } from '@/core/resources/kinds';
import { RULES } from '@/core/rules/catalog';
import { DIFFERENCE_KINDS } from '@/core/sdk/compare';
import { PAGE_TECHNOLOGIES, SCRIPT_SOURCES, SERVER_TECHNOLOGIES, SESSION_SERVERS } from '@/core/sdk/integrate/model';
import { EFFECTS } from '@/core/sdk/manifest';
import { PAGE_KINDS } from '@/core/sdk/protocol';
import { DEVICES } from '@/core/sdk/setup';
import { SEVERITIES } from '@/core/rules/types';
import { SEARCH_KINDS } from '@/core/search/rank';
import { ATTACK_GROUPS, ATTACK_STAGES, ATTACK_TYPES } from '@/core/security/attacks';
import { ATTACK_STATUSES } from '@/core/security/campaigns';
import { BLOCK_STANDINGS, LIST_READERS, PLACE_HEALTHS } from '@/core/security/block-places';
import { BLOCK_REFUSALS } from '@/core/security/block-refusal';
import { BLOCK_METHODS, BLOCK_ORIGINS, PLACE_KINDS } from '@/core/security/blocks';
import { CHECK_STATES, OWASP_RISKS, SCAN_AREAS, SCAN_DEPTHS, SECURITY_CHECKS } from '@/core/security/checks';
import { EVIDENCE_CODES, EVIDENCE_FIELDS } from '@/core/security/evidence';
import { GUIDE_CARES, GUIDE_CHOICES, GUIDE_PLACES } from '@/core/security/guides';
import { RATINGS } from '@/core/security/imports/kinds';
import { SECURITY_KINDS, SECURITY_STATES } from '@/core/security/inventory';
import { HOLDS, OPPOSITE, OWN_CHECK_KINDS, VALUE_OPS } from '@/core/security/own-checks';
import { PORT_SERVICES } from '@/core/security/ports';
import { COVERAGE_STATES } from '@/core/security/report/coverage';
import { REPORT_SUBJECTS } from '@/core/security/report/model';
import { REPORT_CONTENTS, REPORT_FORMATS, REPORT_LANGUAGES } from '@/core/security/report-settings';
import { PLAN_TERMS, SCAN_STATUSES, SCAN_TRIGGERS } from '@/core/security/scans';
import { VERSION_PRODUCTS } from '@/core/security/versions';
import { COMPONENT_SOURCES, STATUS_LEVELS } from '@/core/status/model';
import { ONPREM_TABS } from '@/features/onprem/tabs';
import { PRODUCT_TABS } from '@/features/products/tabs';
import { PROJECT_TABS } from '@/features/settings/project-tabs';
import { SETTINGS_TABS } from '@/features/settings/tabs';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';
import { ownText } from '@/shared/i18n/translate';

const EN = en as Record<string, string>;
const TR = tr as Record<string, string>;
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === 'generated' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

describe('catalogues', () => {
  it('have the same keys in English and Turkish', () => {
    expect(Object.keys(TR).sort()).toEqual(Object.keys(EN).sort());
  });

  it('keep the same placeholders in both languages', () => {
    for (const key of Object.keys(EN)) {
      expect(placeholders(TR[key]), key).toEqual(placeholders(EN[key]));
    }
  });

  it('have no empty entries', () => {
    for (const [key, value] of [...Object.entries(EN), ...Object.entries(TR)]) {
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });
});

describe('keys chosen at runtime', () => {
  it('cover every rule: title, message, about and each fix', () => {
    for (const rule of [...RULES, ...OBSERVE_RULES]) {
      for (const part of ['title', 'message', 'about']) expect(EN, `${rule.key}.${part}`).toHaveProperty([`rule.${rule.key}.${part}`]);
      for (let index = 1; index <= rule.fixes; index++) expect(EN).toHaveProperty([`rule.${rule.key}.fix.${index}`]);
      expect(EN).toHaveProperty([`category.${rule.category}`]);
    }
  });

  it('cover every enumerated value the screens print', () => {
    const families: [string, readonly string[]][] = [
      ['notif.kind.', NOTIFICATION_KINDS],
      ['notif.kindAbout.', SELECTABLE_KINDS],
      ['notif.group.', NOTIFICATION_GROUPS.map((group) => group.key)],
      ['logs.level.', LOG_LEVEL_FILTERS],
      ['system.via.', ['entry', 'calls', 'consumes', 'produces', 'uses', 'depends']],
      ['attack.type.', ATTACK_TYPES],
      ['scan.check.', SECURITY_CHECKS.map((check) => check.key)],
      ['scan.area.', [...new Set(SECURITY_CHECKS.map((check) => check.area))]],
      ['scan.owasp.', OWASP_RISKS],
      ['scan.areaHint.', SCAN_AREAS],
      ['scan.depth.', SCAN_DEPTHS],
      ['scan.depthHint.', SCAN_DEPTHS],
      ['scan.state.', CHECK_STATES],
      ['scan.term.', PLAN_TERMS],
      ['scan.status.', SCAN_STATUSES],
      ['scan.trigger.', SCAN_TRIGGERS],
      ['scan.product.', VERSION_PRODUCTS],
      ['attack.typeHint.', ATTACK_TYPES],
      ['attack.stage.', ATTACK_STAGES],
      ['attack.stageHint.', ATTACK_STAGES],
      ['attack.group.', ATTACK_GROUPS],
      ['attack.status.', ATTACK_STATUSES],
      ['security.own.kind.', OWN_CHECK_KINDS],
      ['security.own.kindHint.', OWN_CHECK_KINDS],
      ['security.own.holds.', HOLDS],
      ['security.own.expect.', ['empty', 'rows', 'value', 'found', 'missing', 'open', 'closed']],
      ['security.own.unmet.', [...VALUE_OPS, ...VALUE_OPS.map((op) => OPPOSITE[op]), 'any']],
      ['security.evidence.rating.', RATINGS],
      ['security.report.contents.', REPORT_CONTENTS],
      ['language.', REPORT_LANGUAGES],
      ['role.', ROLES],
      ['claims.area.', AREAS],
      ['claims.area.', AREAS.map((area) => `${area}Hint`)],
      ['claims.level.', LEVELS],
      ['claims.feature.', FEATURE_KEYS],
      ['claims.featureHint.', FEATURE_KEYS],
      ['severity.', SEVERITIES],
      ['status.', ['UP', 'DEGRADED', 'DOWN', 'UNKNOWN']],
      ['kind.', RESOURCE_KINDS],
      ['settings.effort.', EFFORTS],
      ['worker.platform.', WORKER_PLATFORMS],
      ['worker.platformHint.', WORKER_PLATFORMS],
      ['worker.source.', ['platform', 'nats', 'unknown']],
      ['backup.strategy.', BACKUP_STRATEGIES],
      ['backup.strategyHint.', BACKUP_STRATEGIES],
      ['backup.status.', ['RUNNING', 'SUCCEEDED', 'FAILED']],
      ['backup.trigger.', ['schedule', 'manual', 'flow']],
      ['flow.outcome.', ['SKIPPED', 'DRY_RUN', 'ACTED', 'FAILED']],
      ['flow.action.', ['scale_fixed', 'scale_auto', 'notify', 'webhook', 'backup']],
      ['flow.actionHint.', ['scale_fixed', 'scale_auto', 'notify', 'webhook', 'backup']],
      ['capacity.source.', ['measured', 'configured', 'lower-bound', 'unknown']],
      ['credential.kind.', ['gcp-service-account', 'gcp-adc', 'gcp-metadata']],
      ['project.env.', ['CLOUD', 'ONPREM', 'HYBRID']],
      ['analysis.risk.', ['low', 'medium', 'high', 'critical']],
      ['analysis.urgency.', ['now', 'soon', 'later']],
      ['analysis.kind.', ['scale', 'configuration', 'code', 'infrastructure', 'investigate', 'backup', 'other']],
      ['settings.key.source.', ['settings', 'env', 'none']],
      ['finding.source.', ['collector', ...OBSERVE_SOURCES]],
      ['check.kind.', CHECK_KINDS],
      ['check.op.', ASSERT_OPS],
      ['check.target.', ASSERT_TARGETS],
      ['slo.kind.', ['ratio', 'threshold', 'check', 'traces']],
      ['deploy.source.', DEPLOY_SOURCES],
      ['ingest.scope.', INGEST_SCOPES],
      ['reliability.tab.', ['slos', 'checks', 'logs', 'deploys']],
      ['planning.tab.', ['forecast', 'whatif', 'loadtests', 'chaos', 'dependencies']],
      ['forecast.metric.', FORECAST_KEYS],
      ['forecast.season.', ['weekly', 'daily', 'none']],
      ['forecast.confidence.', ['high', 'medium', 'low']],
      ['forecast.status.', ['crit', 'warn', 'ok', 'none']],
      ['forecast.limitSource.', ['const', 'series', 'capacity']],
      ['loadtest.format.', LOAD_FORMATS],
      ['loadtest.signal.', LOAD_SIGNALS],
      ['loadtest.capacity.', ['measured', 'lower-bound']],
      ['loadtest.source.', ['upload', 'api']],
      ['loadtest.rateSource.', ['server', 'client', 'none']],
      ['loadtest.instancesSource.', ['measured', 'given']],
      ['chaos.status.', RUN_STATUSES],
      ['chaos.verdict.', ['none', ...VERDICTS]],
      ['chaos.endReason.', END_REASONS],
      ['chaos.reason.', [...END_REASONS.filter((reason) => reason !== 'elapsed'), 'expectation', 'recovery', 'noData']],
      ['chaos.fault.', FAULT_TYPES],
      ['deps.behaviour.', FAILURE_BEHAVIOURS],
      ['costs.tab.', ['overview', 'budgets', 'unit', 'savings', 'sources']],
      ['costs.range.', [...COST_RANGES, ...UNIT_RANGES]],
      ['costs.group.', COST_GROUPS],
      ['costs.granularity.', ['day', 'week', 'month']],
      ['costs.rate.split.', COST_SPLITS],
      ['costs.budget.scope.', BUDGET_SCOPES],
      ['costs.budget.scopeHint.', BUDGET_SCOPES],
      ['costs.budget.level.', BUDGET_LEVELS],
      ['costs.savings.kind.', SAVING_KINDS],
      ['costs.savings.kindHint.', SAVING_KINDS],
      ['costs.savings.fix.', SAVING_KINDS],
      ['costs.unit.key.', VOLUME_KEYS],
      ['security.tab.', ['overview', 'scans', 'attacks', 'exposure', 'cloud', 'keys', 'certificates', 'access', 'settings']],
      ['cloudsec.area.', CLOUD_AREAS],
      ['cloudsec.part.', CLOUD_PARTS],
      ['cloudsec.state.', [...PART_STATES, 'more']],
      ['cloudsec.fact.', FACT_LABELS],
      ['cloudsec.rule.', Object.keys(CLOUD_RULES).flatMap((rule) => ['title', 'message', 'why', 'fix'].map((text) => `${rule}.${text}`))],
      ['cloudsec.fix.', REPAIR_WORDS.flatMap((words) => ['label', 'confirm', 'done'].map((text) => `${words}.${text}`))],
      ['cloudsec.guard.', [...GCP_GUARDS, ...AWS_GUARDS].flatMap((guard) => [`${guard}.title`, `${guard}.text`])],
      ['cloudsec.event.', EVENT_KINDS],
      ['env.stage.', STAGES],
      ['env.stageHint.', STAGES],
      ['env.type.', ENTRY_TYPES],
      ...ENTRY_TYPES.map((type): [string, readonly string[]] => [`env.guide.${type}.`, ['title', 'what', 'where', 'step1', 'step2', 'step3']]),
      ['env.target.', TARGET_KINDS.flatMap((kind) => [kind, `${kind}What`, `${kind}How`])],
      ['env.target.file.format.', ENV_FILE_FORMATS],
      ['env.target.githubScope.', ['environment', 'environmentHint', 'repository', 'repositoryHint']],
      ['env.target.secretMode.', ['cloud_run', 'aws_ecs', 'azure_container_app', 'azure_app_service'].flatMap((kind) => ['reference', 'referenceHint', 'plain', 'plainHint'].map((key) => `${kind}.${key}`))],
      ['env.store.kind.', STORE_KINDS.flatMap((kind) => [kind, `${kind}Hint`])],
      ['env.state.', TARGET_STATES],
      ['env.action.', CHANGE_ACTIONS],
      ['env.sum.', CHANGE_ACTIONS],
      ['env.did.', ['add', 'change', 'remove']],
      ['env.reason.', CHANGE_REASONS],
      ['env.note.', [...PLACEMENTS, 'githubPrefix', 'digit', 'charset', 'long', 'reserved']],
      ['env.kind.', ['variable', 'secret']],
      ['env.warn.', VALUE_WARNINGS.flatMap((warning) => [warning, `${warning}Hint`])],
      ['env.generate.', GENERATE_STYLES],
      ['env.filter.', ['all', 'variable', 'secret', 'attention', 'waiting']],
      ['env.request.', ['save', 'import', 'copy', 'adopt', 'delete', 'restore', 'deliver']],
      ['env.', ['imported', 'copied', 'adopted', 'unchanged', 'valuesDeleted', 'delivered', 'delivering', 'alreadyCurrent', 'requested', 'created', 'deleted']],
      ['answer.', ['lost', 'failed', 'outdated']],
      ['env.request.status.', ['OPEN', 'APPLIED', 'REJECTED', 'CANCELLED', 'FAILED']],
      ['env.request.fact.', REQUEST_FACTS],
      ['env.delivery.', ['RUNNING', 'SUCCEEDED', 'FAILED']],
      ['env.token.format.', ['dotenv', 'docker', 'shell', 'json'].flatMap((format) => [format, `${format}Hint`])],
      ['env.github.branches.', ['all', 'protected', 'custom']],
      ['security.block.method.', BLOCK_METHODS],
      ['security.block.methodHint.', PLACE_KINDS],
      ['security.block.does.', PLACE_KINDS],
      ['security.block.status.', BLOCK_STANDINGS],
      ['security.block.origin.', BLOCK_ORIGINS],
      ['security.block.refusal.', [...BLOCK_REFUSALS, 'tooMany']],
      ['security.place.health.', PLACE_HEALTHS],
      ['security.place.healthHint.', ['paused', 'unread', 'silent']],
      ['security.places.file.', ['new', 'changed', 'gone']],
      ['security.list.readers.', LIST_READERS],
      ['security.list.readerHint.', LIST_READERS],
      ['security.list.', ['run', 'line', 'provider']],
      ['security.kind.', SECURITY_KINDS],
      ['security.kindHint.', SECURITY_KINDS],
      ['security.state.', [...SECURITY_STATES, 'accepted']],
      ['security.port.', PORT_SERVICES],
      ['security.guide.place.', GUIDE_PLACES],
      ['security.guide.care.', GUIDE_CARES],
      ['security.guide.choose.', GUIDE_CHOICES],
      ['security.evidence.field.', EVIDENCE_FIELDS],
      ...Object.entries(EVIDENCE_CODES).map(([family, words]): [string, readonly string[]] => [`security.evidence.${family}.`, words]),
      ['security.report.coverage.', COVERAGE_STATES],
      ['security.report.title.', REPORT_SUBJECTS],
      ['files.format.', REPORT_FORMATS],
      ['security.settings.', ['keyRotationDays', 'secretRotationDays', 'warnDays', 'critDays', 'keyRotationDaysHint', 'secretRotationDaysHint', 'warnDaysHint', 'critDaysHint']],
      ['members.role.', ['default', ...PROJECT_ROLES]],
      ['sso.provider.', SSO_PROVIDERS],
      ['sso.passwordLogin.', PASSWORD_MODES],
      ['auditExport.kind.', AUDIT_EXPORT_KINDS],
      ['auditExport.kindHint.', AUDIT_EXPORT_KINDS],
      ['auditExport.start.', AUDIT_EXPORT_START],
      ['auditExport.roleHint.', AUDIT_EXPORT_KINDS.filter((kind) => exportCloud(kind))],
      ['auditExport.secret.', ['signing', 'token']],
      ['auditExport.secretHint.', ['signing', 'token']],
      ['settings.tab.', SETTINGS_TABS],
      ['apiKeys.scope.', API_SCOPES.map((scope) => scope.replace(':', '.'))],
      ['apiKeys.set.', Object.keys(SCOPE_SETS)],
      ['apiKeys.setHint.', Object.keys(SCOPE_SETS)],
      ['apiKeys.state.', ['active', 'expired', 'revoked']],
      ['apiKeys.kind.', KEY_KINDS.flatMap((kind) => [kind, `${kind}Label`, `${kind}Hint`])],
      ['webchat.preset.', WEB_PRESETS],
      ['webchat.layout.', WEB_LAYOUTS],
      ['webchat.layoutHint.', WEB_LAYOUTS],
      ['webchat.corner.', WEB_CORNERS],
      ['webchat.mode.', WEB_MODES],
      ['webchat.visitors.', WEB_VISITORS.flatMap((value) => [value, `${value}Hint`])],
      ['webchat.install.way.', INSTALL_WAYS],
      ['projectSettings.tab.', PROJECT_TABS],
      ['dashboards.kind.', WIDGET_KINDS],
      ['dashboards.kindHint.', WIDGET_KINDS],
      ['dashboards.group.', WIDGET_GROUP_KEYS],
      ['dashboards.style.', METRIC_STYLES],
      ['dashboards.state.', STATE_MARKS],
      ['dashboards.states.scope.', STATE_SCOPES],
      ['dashboards.heat.layout.', HEAT_LAYOUTS],
      ['dashboards.order.', SORT_DIRECTIONS],
      ['dashboards.costs.by.', COST_GROUPS.filter((group) => group !== 'none')],
      ['costs.metric.', COST_METRICS],
      ['delivery.filter.', PIPELINE_FILTERS],
      ['delivery.watch.status.', CHECK_STATUSES],
      ['certs.kind.', ['server', 'chain', 'client', 'ca']],
      ['dashboards.aggregate.', STAT_AGGREGATES],
      ['dashboards.plan.set.', [...CHANGED_SETTINGS, 'place']],
      ['dashboards.plan.drop.', DROP_REASONS],
      ['dashboards.plan.action.', ['add', 'update', 'remove', 'board']],
      ['dashboards.plan.map.', ['add', 'update', 'same']],
      ['dashboards.query.view.', QUERY_VIEWS],
      ['dashboards.table.kind.', FILTER_KINDS],
      ['dashboards.table.direction.', SORT_DIRECTIONS],
      ['dashboards.query.aggregate.', QUERY_AGGREGATES],
      ['dashboards.query.unit.', QUERY_UNITS],
      ['dashboards.query.refresh.', QUERY_REFRESH],
      ['dashboards.width.', WIDGET_WIDTHS.map(String)],
      ['dashboards.height.', WIDGET_HEIGHTS.map(String)],
      ['palette.kind.', ['page', 'action', ...SEARCH_KINDS]],
      ['statusPage.level.', STATUS_LEVELS],
      ['statusPage.banner.', STATUS_LEVELS],
      ['statusPage.source.', COMPONENT_SOURCES],
      ['statusPage.automaticHint.', COMPONENT_SOURCES],
      ['statusPage.incident.', ['investigating', 'identified', 'monitoring', 'resolved']],
      ['mobile.scope.', ['all', 'mine']],
      ['onprem.tab.', ONPREM_TABS],
      ['remote.grant.', GRANTS.flatMap((grant) => [grant, `${grant}Hint`])],
      ['remote.type.', REMOTE_TYPES],
      ['remote.service.', ['external', 'missing']],
      ['remote.standing.', ['none', 'waiting', 'connected', 'closed', 'away', 'awayHint', 'paused', 'pausedHint', 'ended', 'endedHint', 'connectedHint', 'closedHint']],
      ['remote.container.', ['restart', 'stop', 'start'].flatMap((action) => [action, `${action}Title`, `${action}Body`])],
      ['remote.saved.', ['confirmed', 'ended', 'added', 'restart', 'stop', 'start']],
      ['remote.task.', ['waiting', 'running', 'done', 'failed']],
      ['remote.error.', ['away', 'refused', 'lost', 'failed']],
      ['onprem.access.', INSTALL_ACCESS.flatMap((access) => [access, `${access}Hint`])],
      ['onprem.ability.', ACCESS_ABILITIES.flatMap((ability) => [ability, `${ability}.self`, `${ability}.hand`])],
      ['onprem.mode.', UPGRADE_MODES.flatMap((mode) => [mode, `${mode}Hint`])],
      ['onprem.channel.', CHANNELS.flatMap((channel) => [channel, `${channel}Hint`])],
      ['onprem.support.', SUPPORT_STATES.flatMap((state) => [state, `${state}Hint`])],
      ['onprem.licenceState.', LICENCE_STATES],
      ['onprem.upgradeState.', UPGRADE_STATES.flatMap((state) => [state, `${state}Hint`])],
      ['onprem.origin.', UPGRADE_ORIGINS],
      ['onprem.turn.', TURN_STATES],
      ['onprem.reason.', [...(progressSchema.shape.reason.unwrap().options as readonly string[]), 'silent']],
      ['onprem.service.', SERVICE_STATES],
      ['onprem.health.', ['healthy', 'unhealthy', 'starting']],
      ['onprem.versionFrom.', ['typed', 'server', 'bundle']],
      ['onprem.attention.', ATTENTION_KEYS.flatMap((key) => [key, `${key}.body`])],
      ['onprem.blocked.', ['version', 'licence', 'path']],
      ['onprem.path.blocked.', ['version', 'licence', 'path']],
      ['onprem.path.partly.', ['version', 'licence', 'path']],
      ['onprem.connect.hours.', CODE_HOURS.map(String)],
      ['onprem.mails.kind.', MAIL_KINDS],
      ['onprem.mail.title.', ['licence', 'expiry', 'updates', 'release']],
      ['products.tab.', PRODUCT_TABS],
      ['products.releaseState.', RELEASE_STATES.flatMap((state) => [state, `${state}Hint`])],
      ['products.releaseKind.', RELEASE_KINDS.flatMap((kind) => [kind, `${kind}Hint`])],
      ['products.saved.', RELEASE_STATES.filter((state) => state !== 'draft')],
      ['products.keyState.', KEY_STATES],
      ['products.warning.', RELEASE_WARNINGS],
      ['products.registry.', REGISTRY_KINDS.flatMap((kind) => [kind, `${kind}Hint`])],
      ['products.registry.credentialHint.', REGISTRY_KINDS.filter((kind) => registryCloud(kind))],
      ['products.release.source.', ['form', 'upload', 'ci']],
      ['customerPage.state.', UPGRADE_STATES.filter((state) => state !== 'planned')],
    ];
    for (const [prefix, values] of families) {
      for (const value of values) expect(EN, prefix + value).toHaveProperty([prefix + value]);
    }
  });

  it('cover every key the code stores for later: titles, bodies, reasons, errors, test lines', () => {
    const pattern =
      /(?:titleKey|bodyKey|reasonKey|labelKey|error|ok):\s*'([a-z][a-zA-Z]*\.[\w.-]+)'|missing\.push\('([^']+)'\)|record\('[A-Z_]+',\s*'([^']+)'|\bkey:\s*'(test\.[\w.-]+)'/g;
    const names = new Set<string>([...RULES.map((rule) => rule.key), ...NOTIFICATION_KINDS]);
    const used = new Set<string>();
    for (const file of sources('src')) {
      for (const match of readFileSync(file, 'utf8').matchAll(pattern)) {
        const key = match[1] ?? match[2] ?? match[3] ?? match[4];
        if (!names.has(key)) used.add(key);
      }
    }
    expect(used.size).toBeGreaterThan(40);
    for (const key of used) expect(EN, key).toHaveProperty([key]);
  });

  it('cover every reason a security check gives for not being answered', () => {
    const reasons = new Set<string>();
    for (const file of ['src/core/security', 'src/services/security'].flatMap((folder) => sources(folder)))
      for (const match of readFileSync(file, 'utf8').matchAll(/\b(?:skipped|unreadable)\(([^\n]*?)\)/g)) for (const word of match[1].matchAll(/'([a-z][A-Za-z]+)'/g)) reasons.add(word[1]);
    expect(reasons.size).toBeGreaterThan(20);
    for (const reason of reasons) expect(EN).toHaveProperty([`scan.reason.${reason}`]);
  });

  it('cover everything that can stand in the way of blocking in a place, and everything to know about it', () => {
    const keys = new Set<string>();
    for (const file of ['src/core/proxies/blocking', 'src/core/security', 'src/services/security'].flatMap((folder) => sources(folder)))
      for (const match of readFileSync(file, 'utf8').matchAll(/'(security\.place\.(?:problem|note)\.[\w-]+)'/g)) keys.add(match[1]);
    expect(keys.size).toBeGreaterThan(40);
    for (const key of keys) expect(EN, key).toHaveProperty([key]);
  });

  it('cover every security, sign-in and audit export error the code can return', () => {
    const keys = new Set<string>();
    const files = [
      ...sources('src/core/security'),
      ...sources('src/services/security'),
      ...sources('src/features/security'),
      'src/core/auth/sso.ts',
      'src/services/auth/sso.ts',
      'src/core/audit/export.ts',
      'src/services/audit/export.ts',
      'src/features/settings/security-actions.ts',
    ];
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'((?:sso|auditExport|security|members|auth)(?:\.[A-Za-z]+)*\.error\.[\w-]+)'/g)) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(50);
    for (const key of keys) expect(EN, key).toHaveProperty([key]);
  });

  it('cover every dashboard, saved view and status page error the code can return', () => {
    const keys = new Set<string>();
    const files = [
      ...sources('src/core/dashboards'),
      ...sources('src/services/dashboards'),
      ...sources('src/features/dashboards'),
      ...sources('src/core/views'),
      ...sources('src/services/views'),
      ...sources('src/features/views'),
      ...sources('src/core/status'),
      ...sources('src/services/status'),
      ...sources('src/features/status'),
      ...sources('src/features/oncall'),
    ];
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'((?:dashboards|views|statusPage|mobile)\.error\.[\w-]+)'/g)) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(25);
    for (const key of keys) expect(EN, key).toHaveProperty([key]);
  });

  it('cover every on-premises and product error the code can return', () => {
    const keys = new Set<string>();
    const files = ['src/core/onprem', 'src/services/onprem', 'src/features/onprem', 'src/features/products', 'src/app/api/installations', 'src/app/api/products', 'src/services/remote', 'src/core/remote', 'src/services/environments/targets'].flatMap(sources);
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'((?:onprem|products|remote|env)\.(?:error|saved)\.[\w-]+)'/g)) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(80);
    for (const key of keys) expect(EN, key).toHaveProperty([key]);
  });

  it('cover what a collection says about itself, on the card, in a finding and for Claude', () => {
    const keys = new Set<string>();
    for (const file of [...sources('src/services/collectors'), ...sources('src/services/weblogs')]) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'((?:collect|weblog)\.error\.\w+)'/g)) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(3);
    for (const key of keys) {
      expect(EN, key).toHaveProperty([key]);
      expect(failureParams(key, null, undefined).error).toBe(`msg:${key}`);
      expect(ownText(key)).toBe((EN as Record<string, string>)[key]);
    }
    expect(failureParams('connect ECONNREFUSED', null, undefined).error).toBe('connect ECONNREFUSED');
    expect(ownText('connect ECONNREFUSED')).toBe('connect ECONNREFUSED');
    expect(ownText(null)).toBeNull();
  });

  it('cover every planning error the services can raise', () => {
    const keys = new Set<string>();
    for (const file of [...sources('src/core/planning'), ...sources('src/services/planning'), ...sources('src/features/planning')]) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'((?:chaos|loadtest|forecast)\.error\.[\w-]+)'/g)) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(20);
    for (const key of keys) expect(EN, key).toHaveProperty([key]);
  });

  it('cover everything the SDK section shows', () => {
    const families: [string, readonly string[]][] = [
      ['sdk.tech.', [...PAGE_TECHNOLOGIES, ...SERVER_TECHNOLOGIES, ...SESSION_SERVERS]],
      ['sdk.techs.', ['any', 'framework', 'elsewhere', 'address', 'call']],
      ['sdk.source.', SCRIPT_SOURCES],
      ['sdk.page.', PAGE_KINDS],
      ['sdk.device.', DEVICES],
      ['sdk.effect.', EFFECTS.flatMap((effect) => [effect, `${effect}Hint`])],
      ['sdk.differs.', DIFFERENCE_KINDS],
      ['sdk.compare.', ['added', 'removed', 'changed']],
      ['sdk.origin.', ['published', 'shipped'].flatMap((origin) => [origin, `${origin}Hint`])],
      ['sdk.load.', ['offline', 'missing', 'unreadable', 'newer']],
      ['sdk.stage.', ['silent', 'newer', 'broken']],
      ['sdk.scene.', ['closed', 'start', 'talk', 'team']],
      ['sdk.phase.', ['idle', 'loading', 'ready', 'signed-out', 'failed']],
      ['sdk.log.', ['all', 'event', 'request']],
      ['sdk.own.', ['design', 'code', 'claude']],
      ['sdk.agent.', ['look', 'keep', 'secret', 'packages', 'check']],
      ['sdk.refusal.', ['rate_limited', 'daily_limit', 'session_expired', 'sign_in_required', 'bot_paused', 'too_large', 'answer_failed', 'unavailable']],
      ['sdk.way.', ['choose', 'try', 'take'].flatMap((step) => [step, `${step}Hint`])],
    ];
    for (const [prefix, values] of families) for (const value of values) expect(EN, `${prefix}${value}`).toHaveProperty([`${prefix}${value}`]);
    const keys = new Set<string>();
    for (const file of [...sources('src/features/sdk'), ...sources('src/core/sdk'), ...sources('src/services/sdk'), ...sources('src/app/(app)/sdk'), ...sources('src/app/api/sdk')]) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'(sdk\.[a-zA-Z]+(?:\.[\w-]+)*)'/g)) keys.add(match[1]);
    }
    const features = new Set<string>(FEATURE_KEYS);
    const kinds = new Set<string>(['sdk.called', 'sdk.designed', 'sdk.setup.created', 'sdk.setup.updated']);
    expect(keys.size).toBeGreaterThan(300);
    for (const key of keys) if (!features.has(key) && !kinds.has(key)) expect(EN, key).toHaveProperty([key]);
  });
});
