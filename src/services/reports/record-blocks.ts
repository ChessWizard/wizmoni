import { OTHER, UNASSIGNED, dayAt } from '@/core/costs/query';
import type { WidgetOf } from '@/core/dashboards/model';
import { deployLabel, shortImage } from '@/core/deploys/model';
import { DASH, formatDuration, formatMoney, formatNumber, formatPercent } from '@/core/format/units';
import type { ReportBlock, ReportFact, ReportTable } from '@/core/reports/model';
import type { CertificatesData, CostsData, DeploysData, ExpiryItem, OnCallData, PipelinesData, SecurityData } from '@/services/dashboards/records';
import { translateDynamic } from '@/shared/i18n/translate';
import type { Context } from './parts';
import { barChart, changeCell, changeText, column, dayCell, lineChart, moreNote, notes, numberCell, shareCell, textCell, timeCell, toneOf } from './parts';

export function onCallBlock(context: Context, data: OnCallData, base: ReportBlock): ReportBlock {
  if (!data.items.length) return { ...base, paragraphs: [context.t('dashboards.widget.oncall.none')] };
  const table: ReportTable = {
    columns: [column(context, 'schedule'), column(context, 'onDuty'), column(context, 'until', 'time'), column(context, 'next'), column(context, 'from', 'time')],
    rows: data.items.map(({ name, now, next }) => [
      textCell(name),
      textCell(now ? (now.override ? `${now.name} (${context.t('dashboards.widget.oncall.override')})` : now.name) : context.t('dashboards.widget.oncall.nobody')),
      timeCell(context, now?.until),
      textCell(next?.name),
      timeCell(context, next?.from),
    ]),
    total: data.items.length,
  };
  return { ...base, table, note: notes(context.custom && context.t('dashboards.report.period.current')) };
}

export function deploysBlock(context: Context, data: DeploysData, base: ReportBlock): ReportBlock {
  if (!data.items.length) return { ...base, paragraphs: [context.t(context.custom ? 'dashboards.widget.deploys.nonePeriod' : 'dashboards.widget.deploys.none')] };
  const rows = data.items.map((item) => ({
    when: timeCell(context, item.at),
    resource: textCell(item.resourceName ?? context.t('dashboards.widget.findings.project')),
    label: textCell(deployLabel(item)),
    by: textCell(translateDynamic(context.locale, `deploy.source.${item.source}`, undefined, item.source)),
    author: textCell(item.author),
    check: textCell(item.check ? context.t(`delivery.watch.status.${item.check.status}`) : null),
    load: changeCell(context, item.check?.loadChangePct === null || item.check?.loadChangePct === undefined ? null : item.check.loadChangePct / 100),
    item,
  }));
  return {
    ...base,
    table: {
      columns: [column(context, 'time', 'time'), column(context, 'resource'), column(context, 'version'), column(context, 'reportedBy'), column(context, 'author'), column(context, 'check')],
      rows: rows.map((row) => [row.when, row.resource, row.label, row.by, row.author, row.check]),
      total: rows.length,
    },
    data: {
      columns: [column(context, 'time', 'time'), column(context, 'resource'), column(context, 'version'), column(context, 'revision'), column(context, 'image'), column(context, 'description'), column(context, 'reportedBy'), column(context, 'author'), column(context, 'check'), column(context, 'load', 'number')],
      rows: rows.map((row) => [row.when, row.resource, textCell(row.item.version), textCell(row.item.revision), textCell(shortImage(row.item.image)), textCell(row.item.description), row.by, row.author, row.check, row.load]),
      total: rows.length,
    },
  };
}

export function pipelinesBlock(context: Context, data: PipelinesData, base: ReportBlock): ReportBlock {
  const { stats } = data;
  const count = (value: number) => formatNumber(value, context.numbers);
  const duration = (ms: number | null) => (ms === null ? DASH : formatDuration(ms / 1000, context.numbers));
  const facts: ReportFact[] | undefined = stats?.runs
    ? [
        { label: context.t('dashboards.report.fact.runs'), value: count(stats.runs) },
        { label: context.t('dashboards.report.fact.success'), value: stats.successPct === null ? DASH : formatPercent(stats.successPct / 100, context.numbers, 0) },
        { label: context.t('dashboards.report.fact.median'), value: duration(stats.medianMs) },
        { label: context.t('delivery.filter.deploys'), value: count(stats.deploys) },
      ]
    : undefined;
  const note = notes(facts && context.t('dashboards.report.period.statsLast7'));
  if (!data.items.length) return { ...base, facts, paragraphs: [context.t(context.custom ? 'dashboards.widget.pipelines.nonePeriod' : 'dashboards.widget.pipelines.none')], note };
  return {
    ...base,
    facts,
    table: {
      columns: [column(context, 'started', 'time'), column(context, 'workflow'), { label: '#', type: 'number' }, column(context, 'title'), column(context, 'branch'), column(context, 'repository'), column(context, 'status'), column(context, 'duration', 'number')],
      rows: data.items.map((item) => [
        timeCell(context, item.startedAt),
        textCell(item.workflow),
        numberCell(item.number, `#${item.number}`),
        textCell(item.title),
        textCell(item.branch),
        textCell(item.repository),
        textCell(context.t(`delivery.state.${item.state}`)),
        numberCell(item.durationMs === null ? null : item.durationMs / 1000, duration(item.durationMs)),
      ]),
      total: data.items.length,
    },
    note,
  };
}

export function securityBlock(context: Context, data: SecurityData, base: ReportBlock): ReportBlock {
  const count = (value: number) => formatNumber(value, context.numbers);
  const total = data.passed + data.failed;
  const { attacks } = data;
  const fact = (label: string, value: number, tone: ReportFact['tone'] = null): ReportFact => ({ label, value: count(value), tone });
  const facts: ReportFact[] = [
    fact(context.t('severity.CRIT'), data.crit, toneOf(data.crit, 'crit')),
    fact(context.t('severity.WARN'), data.warn, toneOf(data.warn, 'warn')),
    fact(context.t('severity.INFO'), data.info),
    fact(context.t('dashboards.report.fact.unread'), data.unread),
    fact(context.t('dashboards.report.fact.accepted'), data.accepted),
    fact(context.t('dashboards.report.fact.attacks'), attacks.active, toneOf(attacks.active, attacks.worst === 'CRIT' ? 'crit' : 'warn')),
    ...(data.blocked === null ? [] : [fact(context.t('dashboards.report.fact.blocked'), data.blocked)]),
    ...(data.checkedAt === null ? [] : [{ label: context.t('dashboards.report.fact.checked'), value: context.time(data.checkedAt) }]),
  ];
  const trend = [
    { label: context.t('dashboards.report.failedChecks'), points: data.trend.map((point) => ({ at: point.at, value: point.failed })) },
    { label: context.t('severity.CRIT'), points: data.trend.map((point) => ({ at: point.at, value: point.crit })) },
  ];
  const scanned = data.checkedAt !== null;
  return {
    ...base,
    value: {
      text: total ? formatPercent(data.passed / total, context.numbers, 0) : DASH,
      caption: scanned ? context.t('dashboards.widget.security.passed', { passed: data.passed, total }) : context.t('dashboards.widget.security.never'),
      tone: !scanned ? null : data.crit ? 'crit' : data.warn ? 'warn' : 'ok',
    },
    facts,
    ...(data.trend.length > 1
      ? {
          chart: lineChart(context, trend, count, data.trend[0].at, data.trend[data.trend.length - 1].at),
          data: {
            columns: [column(context, 'time', 'time'), ...trend.map((item) => ({ label: item.label, type: 'number' as const }))],
            rows: data.trend.map((point) => [timeCell(context, point.at), numberCell(point.failed, count(point.failed)), numberCell(point.crit, count(point.crit))]),
            total: data.trend.length,
          },
        }
      : {}),
    note: notes(context.custom && context.t('dashboards.report.period.current')),
  };
}

function expiryKind(context: Context, item: ExpiryItem): string {
  return translateDynamic(context.locale, `${item.source === 'certificate' ? 'certs' : 'security'}.kind.${item.kind}`, undefined, item.kind);
}

export function certificatesBlock(context: Context, widget: WidgetOf<'certificates'>, data: CertificatesData, base: ReportBlock): ReportBlock {
  const none = data.known && widget.days !== null ? context.t('dashboards.widget.certificates.noneSoon', { days: widget.days }) : context.t('dashboards.widget.certificates.none');
  if (!data.items.length) return { ...base, paragraphs: [none] };
  return {
    ...base,
    table: {
      columns: [column(context, 'expires', 'time'), column(context, 'daysLeft', 'number'), column(context, 'name'), column(context, 'type'), column(context, 'resource')],
      rows: data.items.map((item) => [timeCell(context, item.expiresAt), numberCell(item.daysLeft, item.daysLeft < 0 ? context.t('dashboards.widget.certificates.expired') : formatNumber(item.daysLeft, context.numbers)), textCell(item.name), textCell(expiryKind(context, item)), textCell(item.resourceName)]),
      total: data.total,
    },
    note: notes(moreNote(context, data.total - data.items.length), context.custom && context.t('dashboards.report.period.current')),
  };
}

export function costsBlock(context: Context, widget: WidgetOf<'costs'>, data: CostsData, base: ReportBlock): ReportBlock {
  if (!data.connected) return { ...base, paragraphs: [context.t('dashboards.widget.costs.notConnected')] };
  const amount = (value: number | null) => formatMoney(value, data.currency, context.numbers);
  const day = (text: string) => context.day(dayAt(text));
  const nameOf = (key: string): string => {
    if (key === UNASSIGNED) return context.t('costs.unassigned');
    if (key === OTHER) return context.t('costs.other');
    if (widget.groupBy === 'kind') return translateDynamic(context.locale, `kind.${key}`, undefined, key);
    if (widget.groupBy === 'none') return context.t('costs.group.none');
    return data.groups.find((group) => group.key === key)?.label ?? key;
  };
  const total: ReportFact = { label: context.t('dashboards.report.fact.before'), value: amount(data.previous) };
  const facts: ReportFact[] = [
    ...(data.change === null ? [] : [{ label: context.t('dashboards.widget.change'), value: changeText(context, data.change) }]),
    total,
    { label: context.t('dashboards.report.fact.monthToDate'), value: amount(data.month.toDate) },
    ...(data.month.forecast === null ? [] : [{ label: context.t('dashboards.report.fact.forecast'), value: amount(data.month.forecast) }]),
  ];
  const cost = column(context, 'cost', 'number');
  const series = data.series.map(nameOf);
  const buckets: ReportTable = {
    columns: [column(context, 'day'), { ...column(context, 'total', 'number') }, ...(widget.groupBy === 'none' ? [] : series.map((label) => ({ label, type: 'number' as const })))],
    rows: data.buckets.map((bucket) => [dayCell(context, dayAt(bucket.start)), numberCell(bucket.total, amount(bucket.total)), ...(widget.groupBy === 'none' ? [] : data.series.map((key) => numberCell(bucket.values[key] ?? null, amount(bucket.values[key] ?? null))))]),
    total: data.buckets.length,
  };
  const groups: ReportTable = {
    columns: [{ label: context.t(`costs.group.${widget.groupBy}`), type: 'text' }, cost, column(context, 'share', 'number'), { label: context.t('dashboards.widget.change'), type: 'number' }],
    rows: data.groups.map((group) => [textCell(nameOf(group.key)), numberCell(group.total, amount(group.total)), shareCell(context, group.share, 0), changeCell(context, group.change)]),
    total: data.groups.length + data.moreGroups,
  };
  return {
    ...base,
    value: { text: amount(data.total), caption: context.t('dashboards.report.costNote', { metric: context.t(`costs.metric.${widget.metric}`), from: day(data.from), to: day(data.to) }), tone: null },
    facts,
    chart: data.buckets.length ? barChart(data.buckets.map((bucket) => day(bucket.start)), [{ label: cost.label, values: data.buckets.map((bucket) => bucket.total) }], amount) : undefined,
    table: widget.groupBy === 'none' || !data.groups.length ? undefined : groups,
    data: buckets.rows.length ? buckets : undefined,
    note: notes(moreNote(context, data.moreGroups)),
  };
}
