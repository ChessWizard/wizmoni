import { permits } from '@/core/auth/claims';
import { CONSOLE_LIST_MAX } from '@/core/claude/console';
import type { CostGroup, CostRange } from '@/core/costs/query';
import { COST_GROUPS, COST_RANGES, UNASSIGNED, parseCostQuery } from '@/core/costs/query';
import { DASHBOARD_RANGES } from '@/core/dashboards/model';
import type { DashboardRange, Widget } from '@/core/dashboards/model';
import { stateRuns } from '@/core/dashboards/shapes';
import { hostAbilities } from '@/core/hosts/target';
import { dayOf } from '@/core/onprem/dates';
import { projectHas } from '@/core/projects/traits';
import { audit } from '@/services/audit/log';
import { projectActor } from '@/services/auth/claims';
import { budgetRows } from '@/services/costs/budgets';
import { costReport } from '@/services/costs/read';
import type { WidgetPayload } from '@/services/dashboards/data';
import { widgetPayload } from '@/services/dashboards/data';
import type { StatesData } from '@/services/dashboards/measures';
import { dashboardList, dashboardOf } from '@/services/dashboards/manage';
import { prisma } from '@/services/db/client';
import { deliveryStats, runsPage } from '@/services/delivery/pipelines';
import type { RunFilter } from '@/services/delivery/pipelines';
import { listPulls } from '@/services/delivery/pulls';
import type { PullFilter } from '@/services/delivery/pulls';
import { regressionWatch } from '@/services/delivery/regression';
import { releaseDigest } from '@/services/deployflow/digest';
import { loadEnvironments } from '@/services/environments/view';
import { executionsOf } from '@/services/executions/read';
import { reachable } from '@/services/hosts/access';
import { onpremView } from '@/services/onprem/view';
import type { UpgradeView } from '@/services/onprem/view';
import { visibleResources } from './visible';
import { securityRead } from '@/services/security/reads';
import { testsOverview } from '@/services/tests/runs';
import { translateDynamic } from '@/shared/i18n/translate';

interface Project {
  id: string;
  slug: string;
}

type Input = Record<string, unknown>;

const DASHBOARD_WIDGETS_MAX = 12;
const TABLE_ROWS_MAX = 50;

const iso = (at: number | Date | null | undefined) => (at === null || at === undefined ? null : new Date(at).toISOString());

function limitOf(input: Input, fallback = 20): number {
  const value = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.floor(input.limit) : fallback;
  return Math.min(CONSOLE_LIST_MAX, Math.max(1, value));
}

function text(input: Input, key: string): string | null {
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function message(key: string | null): string | null {
  return key ? translateDynamic('en', key, {}, key) : null;
}

async function repositoryId(projectId: string, wanted: string | null): Promise<string | null | { error: string }> {
  if (!wanted) return null;
  const rows = await prisma.codeRepository.findMany({ where: { projectId }, select: { id: true, owner: true, name: true } });
  const lower = wanted.toLowerCase();
  const match = rows.find((row) => `${row.owner}/${row.name}`.toLowerCase() === lower || row.name.toLowerCase() === lower || row.id === wanted);
  return match ? match.id : { error: `No repository named "${wanted}" in this project.` };
}

async function resourceOf(projectId: string, wanted: string | null) {
  if (!wanted) return null;
  const lower = wanted.toLowerCase();
  return (await visibleResources(projectId)).find((item) => item.name.toLowerCase() === lower || item.id === wanted) ?? null;
}

const RUN_FILTER: Record<string, RunFilter> = { all: 'all', active: 'active', deploys: 'deploys', failed: 'failed' };

async function listPipelines(project: Project, input: Input) {
  const repository = await repositoryId(project.id, text(input, 'repository'));
  if (repository && typeof repository === 'object') return repository;
  const wantedResource = text(input, 'resource');
  const resource = await resourceOf(project.id, wantedResource);
  if (wantedResource && !resource) return { error: `No resource named "${wantedResource}" in this project.` };
  const [page, stats] = await Promise.all([
    runsPage(project.id, { filter: RUN_FILTER[text(input, 'status') ?? 'all'] ?? 'all', repositoryId: repository, resourceId: resource?.id ?? null, take: limitOf(input, 15) }),
    deliveryStats(project.id),
  ]);
  const failed = page.items.filter((run) => run.state === 'failure').map((run) => run.id);
  const diagnoses = failed.length
    ? await prisma.analysis.findMany({ where: { projectId: project.id, kind: 'run', status: 'SUCCEEDED', OR: failed.map((id) => ({ input: { path: ['runId'], equals: id } })) }, orderBy: { createdAt: 'desc' }, select: { summary: true, input: true } })
    : [];
  const diagnosisOf = new Map<string, string>();
  for (const row of diagnoses) {
    const runId = row.input && typeof row.input === 'object' && 'runId' in row.input ? String((row.input as { runId: unknown }).runId) : null;
    if (runId && row.summary && !diagnosisOf.has(runId)) diagnosisOf.set(runId, row.summary);
  }
  return {
    lastSevenDays: stats,
    runs: page.items.map((run) => ({
      repository: run.repository.fullName,
      workflow: run.workflow,
      number: run.number,
      attempt: run.attempt,
      title: run.title,
      event: run.event,
      branch: run.branch,
      sha: run.sha?.slice(0, 12) ?? null,
      actor: run.actor,
      state: run.state,
      waitingOn: run.waitingOn,
      startedAt: iso(run.startedAt),
      finishedAt: iso(run.finishedAt),
      durationSec: run.durationMs === null ? null : Math.round(run.durationMs / 1000),
      deployed: run.deployed,
      deploysTo: run.targets.map((target) => target.name),
      pullRequests: run.pullNumbers,
      diagnosis: diagnosisOf.get(run.id) ?? null,
      page: `/p/${project.slug}/delivery?run=${run.id}`,
      url: run.url,
    })),
  };
}

const PULL_FILTER: Record<string, PullFilter> = { open: 'open', merged: 'merged', closed: 'closed', all: 'all' };

async function listPullRequests(project: Project, input: Input) {
  const repository = await repositoryId(project.id, text(input, 'repository'));
  if (repository && typeof repository === 'object') return repository;
  const page = await listPulls(project.id, { repositoryId: repository, filter: PULL_FILTER[text(input, 'state') ?? 'open'] ?? 'open', page: 1 });
  return {
    pullRequests: page.items.slice(0, limitOf(input)).map((pull) => ({
      repository: pull.repository.fullName,
      number: pull.number,
      title: pull.title,
      author: pull.author,
      state: pull.state,
      head: pull.head,
      base: pull.base,
      labels: pull.labels,
      reviewers: pull.reviewers,
      deploysTo: pull.deploysTo.map((target) => target.name),
      claudeRisk: pull.analysis?.risk ?? null,
      createdAt: iso(pull.createdAt),
      updatedAt: iso(pull.updatedAt),
      mergedAt: iso(pull.mergedAt),
      url: pull.url,
    })),
    unreadable: page.errors,
  };
}

async function listDeployChecks(project: Project, input: Input) {
  const days = typeof input.days === 'number' && Number.isFinite(input.days) ? Math.min(30, Math.max(1, Math.floor(input.days))) : 7;
  const watch = await regressionWatch(project.id, days);
  return {
    counts: watch.counts,
    waiting: watch.pending.map((item) => ({ resource: item.resource, deployedAt: iso(item.at), checkAt: iso(item.dueAt) })),
    checks: watch.checks.slice(0, limitOf(input)).map((check) => ({
      resource: check.resource,
      deployedAt: iso(check.at),
      checkedAt: iso(check.checkedAt),
      status: check.status,
      revision: check.revision,
      description: check.description,
      author: check.author,
      regressed: check.results.filter((result) => result.regressed).map((result) => ({ metric: result.key, before: result.before, after: result.after, changePct: result.changePct })),
      page: `/p/${project.slug}/resources/${check.resourceId}`,
    })),
  };
}

async function listTestRuns(project: Project, input: Input) {
  const overview = await testsOverview(project.id);
  const wanted = text(input, 'scenario')?.toLowerCase() ?? null;
  const pick = <T extends { name: string }>(rows: T[]) => (wanted ? rows.filter((row) => row.name.toLowerCase().includes(wanted)) : rows);
  const view = (run: (typeof overview.recent)[number]) => ({
    name: run.name,
    type: run.type,
    target: run.target,
    trigger: run.trigger,
    status: run.status,
    verdict: run.verdict,
    endReason: run.endReason,
    resource: run.resourceName,
    startedAt: iso(run.startedAt),
    endedAt: iso(run.endedAt),
    summary: run.summary,
    page: `/p/${project.slug}/tests/runs/${run.id}`,
  });
  return {
    scenarios: overview.scenarios,
    running: pick(overview.running).map(view),
    recent: pick(overview.recent).slice(0, limitOf(input, 10)).map(view),
    scheduled: pick(overview.scheduled).map((item) => ({ name: item.name, type: item.type, cron: item.cron, timeZone: item.timeZone, lastRunAt: iso(item.lastRunAt) })),
  };
}

async function listJobRuns(project: Project, input: Input) {
  const resources = await visibleResources(project.id);
  const jobs = [];
  for (const resource of resources) {
    if (resource.kind === 'cluster') continue;
    const target = await reachable(resource).catch(() => null);
    if (target && hostAbilities(target.host).executions) jobs.push({ resource, target });
  }
  const wanted = text(input, 'resource')?.toLowerCase() ?? null;
  if (!wanted) return { jobs: jobs.map((job) => ({ name: job.resource.name, kind: job.resource.kind })), note: 'Pass resource to read one job\'s executions and schedules.' };
  const job = jobs.find((item) => item.resource.name.toLowerCase() === wanted || item.resource.id === wanted);
  if (!job) return { error: `"${wanted}" is not a job with executions. Jobs: ${jobs.map((item) => item.resource.name).join(', ') || 'none'}.` };
  const view = await executionsOf(job.target);
  return {
    job: view.resourceName,
    platform: view.platform,
    suspended: view.suspended,
    schedules: view.schedules.map((item) => ({ label: item.label, schedule: item.schedule, timeZone: item.timeZone, paused: item.paused, lastRun: item.lastRun, nextRun: item.nextRun })),
    scheduleError: view.scheduleError,
    executions: view.rows.slice(0, limitOf(input, 10)).map((row) => ({ name: row.name, state: row.state, trigger: row.trigger, by: row.by, started: row.started, finished: row.finished, tasks: row.tasks, message: row.message })),
    problem: view.error,
    page: `/p/${project.slug}/resources/${job.resource.id}/executions`,
  };
}

async function getCosts(project: Project, input: Input) {
  const range = (COST_RANGES as readonly string[]).includes(text(input, 'range') ?? '') ? (text(input, 'range') as CostRange) : 'mtd';
  const groupBy = (COST_GROUPS as readonly string[]).includes(text(input, 'groupBy') ?? '') ? (text(input, 'groupBy') as CostGroup) : 'resource';
  const today = new Date().toISOString().slice(0, 10);
  const query = parseCostQuery({ range: range === 'custom' ? 'mtd' : range, group: groupBy, granularity: 'day', service: text(input, 'service') ?? undefined }, today);
  const [payload, budgets] = await Promise.all([costReport(project.id, query), budgetRows(project.id)]);
  const report = payload.report;
  return {
    period: { from: report.query.from, to: report.query.to, range: report.query.range },
    currency: report.currency,
    otherCurrencies: report.otherCurrencies,
    total: report.total,
    gross: report.gross,
    credits: report.credits,
    previousPeriodTotal: report.previousTotal,
    changePct: report.change,
    perDay: report.perDay,
    lastDataDay: report.lastDataDay,
    month: report.month,
    unassigned: report.unassigned,
    groupBy,
    groups: report.groups.slice(0, limitOf(input)).map((group) => ({ name: group.key === UNASSIGNED || group.label === UNASSIGNED ? 'not matched to a resource' : group.label, kind: group.kind, total: group.total, previous: group.previous })),
    anomalies: report.anomalies,
    budgets: budgets.map((budget) => ({ name: budget.name, amount: budget.amount, currency: budget.currency, scope: budget.scope, resource: budget.resourceName, service: budget.service, enabled: budget.enabled, spent: budget.status.spent, forecast: budget.status.forecast, level: budget.status.level, forecastOver: budget.status.forecastOver })),
    sources: payload.sources.map((source) => ({ name: source.name, kind: source.kind, lastSyncAt: iso(source.lastSyncAt), error: source.lastError })),
    page: `/p/${project.slug}/costs`,
  };
}

async function listDashboards(project: Project) {
  const rows = await dashboardList(project.id);
  return { dashboards: rows.map((row) => ({ name: row.name, description: row.description, widgets: row.widgets, kinds: row.kinds, range: row.range, createdBy: row.createdBy, updatedAt: iso(row.updatedAt), page: `/p/${project.slug}/dashboards/${row.id}` })) };
}

function compactStates({ from, to, bucketSec, rows, more }: StatesData) {
  return {
    from: iso(from),
    to: iso(to),
    rows: rows.map(({ name, source, kind, up, marks }) => ({
      name,
      kind: source === 'check' ? 'synthetic check' : kind,
      upShare: up,
      notUp: stateRuns(marks, from, bucketSec * 1000, to)
        .filter((run) => run.mark !== 'up')
        .map((run) => ({ state: run.mark === 'none' ? 'no reading' : run.mark, from: iso(run.from), to: iso(run.to) })),
    })),
    more,
  };
}

function compactPayload(payload: WidgetPayload) {
  switch (payload.kind) {
    case 'series':
      return {
        from: iso(payload.series.from),
        to: iso(payload.series.to),
        series: Object.fromEntries(
          Object.entries(payload.series.series).map(([key, points]) => {
            if (!points.length) return [key, null];
            const avg = points.reduce((sum, point) => sum + point.avg, 0) / points.length;
            return [key, { last: points[points.length - 1].avg, avg, min: Math.min(...points.map((point) => point.min)), max: Math.max(...points.map((point) => point.max)), points: points.length }];
          }),
        ),
      };
    case 'query':
      return { columns: payload.run.table.columns.map((column) => column.key), rows: payload.run.table.rows.slice(0, TABLE_ROWS_MAX), totalRows: payload.run.table.rows.length, truncated: payload.run.table.truncated || payload.run.table.rows.length > TABLE_ROWS_MAX, failures: payload.run.failures };
    case 'data':
      return payload.data.kind === 'states' ? compactStates(payload.data) : payload.data;
    case 'text':
      return null;
    case 'error':
      return { error: message(payload.error) };
  }
}

async function readDashboard(project: Project, userId: string, input: Input) {
  const wanted = text(input, 'dashboard')?.toLowerCase();
  if (!wanted) return { error: 'Pass the dashboard name.' };
  const list = await dashboardList(project.id);
  const summary = list.find((row) => row.name.toLowerCase() === wanted || row.id === wanted) ?? list.find((row) => row.name.toLowerCase().includes(wanted));
  if (!summary) return { error: `No dashboard named "${wanted}". Dashboards: ${list.map((row) => row.name).join(', ') || 'none'}.` };
  const dashboard = await dashboardOf(project.id, summary.id);
  if (!dashboard) return { error: `No dashboard named "${wanted}".` };
  const actor = userId ? await projectActor(userId, project.id) : null;
  const range = (DASHBOARD_RANGES as readonly string[]).includes(text(input, 'range') ?? '') ? (text(input, 'range') as DashboardRange) : dashboard.range;
  const widgetWanted = text(input, 'widget')?.toLowerCase() ?? null;
  const widgets = dashboard.widgets.filter((widget) => widget.kind !== 'text' && (!widgetWanted || widget.id === widgetWanted || widget.title.toLowerCase().includes(widgetWanted)));
  const shown = widgets.slice(0, DASHBOARD_WIDGETS_MAX);
  const values = await Promise.all(shown.map((widget: Widget) => widgetPayload(project.id, widget, range, actor)));
  return {
    dashboard: dashboard.name,
    description: dashboard.description,
    range,
    widgets: shown.map((widget, index) => ({ id: widget.id, title: widget.title || null, kind: widget.kind, value: compactPayload(values[index]) })),
    notShown: widgets.length - shown.length,
    page: `/p/${project.slug}/dashboards/${dashboard.id}`,
  };
}

const AGE_TEXT = { expired: 'expired', expiring: 'expires soon', rotate: 'due for a new value' } as const;

async function listEnvironments(project: Project, userId: string, input: Input) {
  const actor = userId ? await projectActor(userId, project.id) : null;
  if (!actor || !permits(actor.access, 'environments', 'view')) return { error: 'The asking person has no access to the environments of this project.' };
  const data = await loadEnvironments({ id: project.id, slug: project.slug, name: project.slug }, actor);
  const wanted = text(input, 'environment')?.toLowerCase() ?? null;
  const shown = data.environments.filter((environment) => !wanted || environment.name.toLowerCase() === wanted || environment.key === wanted);
  if (wanted && !shown.length) return { error: `No environment named "${wanted}". Environments: ${data.environments.map((environment) => environment.name).join(', ') || 'none'}.` };
  const every = [...new Set(data.environments.flatMap((environment) => environment.entries.map((entry) => entry.key)))].sort();
  return {
    environments: shown.map((environment) => {
      const names = new Set(environment.entries.map((entry) => entry.key));
      return {
        name: environment.name,
        stage: environment.stage,
        asksForApproval: environment.protected,
        variables: environment.entries.filter((entry) => entry.kind === 'variable').map((entry) => entry.key),
        secrets: environment.entries.filter((entry) => entry.kind === 'secret').map((entry) => entry.key),
        secretsNotShown: environment.hiddenSecrets,
        attention: environment.entries.flatMap((entry) => {
          const reasons = [...(entry.age === 'fresh' ? [] : [AGE_TEXT[entry.age]]), ...entry.warnings.map((warning) => message(`env.warn.${warning}`))];
          return reasons.length ? [{ name: entry.key, reasons, expiresAt: iso(entry.expiresAt), changedAt: iso(entry.changedAt) }] : [];
        }),
        onlyInOtherEnvironments: every.filter((name) => !names.has(name)),
        targets: environment.targets.map((target) => ({ name: target.name, kind: target.kind, place: target.place, state: target.state, waiting: target.waiting, changedOutside: target.drift, sentAt: iso(target.deliveredAt), checkedAt: iso(target.checkedAt), error: message(target.error) })),
        page: `/p/${project.slug}/environments?env=${environment.key}`,
      };
    }),
    waitingForApproval: data.requests.filter((request) => request.status === 'OPEN').map((request) => ({ environment: request.environment, change: request.summary.op, by: request.requestedBy, at: iso(request.requestedAt) })),
    note: 'Values are never returned to the assistant.',
  };
}

const PAST_UPGRADES = 10;

function installationUpgrade(upgrade: UpgradeView) {
  const answered = upgrade.mode === 'managed' ? upgrade.approvedBy : null;
  return {
    kind: upgrade.kind,
    from: upgrade.from,
    to: upgrade.to,
    state: upgrade.state,
    origin: message(`onprem.origin.${upgrade.mode}`),
    window: upgrade.startsAt === null ? null : { from: iso(upgrade.startsAt), to: iso(upgrade.endsAt) },
    approvedBy: upgrade.state === 'declined' ? null : answered,
    refusedBy: upgrade.state === 'declined' ? answered : null,
    reason: upgrade.error ? message(`onprem.reason.${upgrade.error}`) : null,
    at: iso(upgrade.endedAt ?? upgrade.startedAt ?? upgrade.createdAt),
    servers: upgrade.servers.map((server) => ({ name: server.name, state: server.state, failedStep: server.steps.find((step) => step.state === 'failed')?.name ?? null })),
  };
}

async function getInstallation(project: Project, userId: string) {
  const actor = userId ? await projectActor(userId, project.id) : null;
  if (!actor || !permits(actor.access, 'onprem', 'view')) return { error: 'The asking person has no access to the installation of this project.' };
  const { name, environment } = await prisma.project.findUniqueOrThrow({ where: { id: project.id }, select: { name: true, environment: true } });
  if (!projectHas(environment, 'installation')) return { error: 'This project runs in the cloud. Only projects of the on-premises and hybrid types have an installation at a customer.' };
  const { installation: item } = await onpremView({ id: project.id, slug: project.slug, name });
  const page = `/p/${project.slug}/onprem`;
  if (!item) return { installation: null, note: 'The installation has not been set up yet.', page };
  const { offer, licence } = item;
  const params = { version: offer.newest ?? '', target: offer.target ?? '' };
  const day = (at: number | null) => (at === null ? null : dayOf(at));
  return {
    customer: item.customer,
    product: item.product.name,
    serversReach: message(`onprem.access.${item.access}`),
    upgradesDoneBy: message(`onprem.mode.${item.mode}`),
    installedVersion: item.version,
    versionKnownSince: iso(item.versionAt),
    support: item.support,
    nextVersion: offer.target,
    newestVersion: offer.newest,
    inTheWay: offer.blocked ? translateDynamic('en', `onprem.path.${offer.target ? 'partly' : 'blocked'}.${offer.blocked}`, params, offer.blocked) : null,
    securityUpdate: offer.security,
    installBy: day(offer.deadline),
    licence: licence && {
      number: licence.serial,
      state: licence.state,
      plan: licence.planName,
      contract: licence.contract || null,
      firstDay: day(licence.startsAt),
      lastDay: day(licence.expiresAt),
      updatesUntil: day(licence.updatesUntil),
      servers: licence.servers,
      limits: Object.fromEntries(licence.limits.map((limit) => [limit.key, limit.value])),
      features: licence.features,
    },
    withdrawnLicence: item.withdrawnLicence,
    servers: item.servers.map((server) => ({
      name: server.name,
      role: server.role || null,
      connected: server.connected,
      lastReportAt: iso(server.lastSeenAt),
      version: server.version,
      hasCurrentLicence: server.licenceCurrent,
      allowsUpgradesFromHere: server.managed,
      hardwareChanged: server.machineBefore !== null,
      servicesInTrouble: server.troubled,
      healthAddressAnswers: server.facts.answers,
      diskFreeMb: server.facts.diskFreeMb,
    })),
    openUpgrade: item.open && installationUpgrade(item.open),
    pastUpgrades: item.history.slice(0, PAST_UPGRADES).map(installationUpgrade),
    needsAttention: item.attention.map((entry) => ({ level: entry.tone, what: translateDynamic('en', `onprem.attention.${entry.key}`, entry.params, entry.key), page: `${page}?tab=${entry.tab}` })),
    page,
  };
}

export async function consoleRead(name: string, project: Project, userId: string, input: Input): Promise<object | null> {
  switch (name) {
    case 'list_releases':
      return releaseDigest(project, { flow: text(input, 'flow'), limit: typeof input.limit === 'number' ? input.limit : undefined, details: input.details === true });
    case 'list_pipelines':
      return listPipelines(project, input);
    case 'list_pull_requests':
      return listPullRequests(project, input);
    case 'list_deploy_checks':
      return listDeployChecks(project, input);
    case 'list_test_runs':
      return listTestRuns(project, input);
    case 'list_job_runs':
      return listJobRuns(project, input);
    case 'get_costs':
      return getCosts(project, input);
    case 'list_dashboards':
      return listDashboards(project);
    case 'read_dashboard':
      return readDashboard(project, userId, input);
    case 'list_environments':
      return listEnvironments(project, userId, input);
    case 'get_installation':
      return getInstallation(project, userId);
    case 'get_security':
      await audit('assistant.read', { tool: name, input }, { projectId: project.id, userId: userId || null }).catch(() => undefined);
      return securityRead(project, input);
    default:
      return null;
  }
}
