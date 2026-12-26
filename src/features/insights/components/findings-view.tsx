'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import type { FindingLink } from '@/core/insights/links';
import { LOGS_AFTER_MIN, LOGS_BEFORE_MIN } from '@/core/insights/links';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { ActionButton, LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, Kv, Panel } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import type { PlaybookView } from '@/features/assistant/components/ask-claude';
import { AnalyseButton } from '@/features/assistant/components/ask-claude';
import { FindingClaude } from './finding-claude';
import { acknowledgeAction, findingLifecycleAction, loadFindingsAction, reopenAction } from '../actions';
import { useState, useTransition } from 'react';
import type { Confirmation } from '@/core/insights/confirm';
import type { ArchiveMode, FindingBulkAction } from '@/core/insights/lifecycle';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BulkChoice } from './finding-lifecycle';
import { ArchiveDialog, BulkBar, PickBox, ResolveDialog } from './finding-lifecycle';
import type { MessageKey } from '@/shared/i18n/translate';
import { CommandBlock } from '@/shared/ui/interactive';
import { silenceFindingAction } from '@/features/incidents/actions';
import { SilenceDialog } from '@/features/incidents/components/incident-detail';
import { STATUS_TONE } from '@/features/incidents/components/shared';

export interface FindingRow {
  id: string;
  ruleKey: string;
  subject: string;
  severity: 'INFO' | 'WARN' | 'CRIT';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'ARCHIVED';
  params: Record<string, string | number>;
  evidence: unknown;
  resourceId: string | null;
  resourceName: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  resolvedAt: number | null;
  occurrences: number;
  reopens: number;
  fixes: number;
  category: string;
  latestAnalysisId: string | null;
  links: FindingLink[];
  source?: string;
  suppressedBy?: string | null;
  incident?: { id: string; number: number; status: string } | null;
  resolvedByName?: string | null;
  resolveNote?: string | null;
  archivedAt?: number | null;
  archivedByName?: string | null;
  archivedUntil?: number | null;
  confirmedAt?: number | null;
  confirmation?: Confirmation | null;
}

const NO_ROWS: PageOf<FindingRow> = { items: [], next: null };

function confirmedText(t: ReturnType<typeof useTranslator>, format: ReturnType<typeof useFormat>, row: FindingRow): string | null {
  const confirmation = row.confirmation;
  if (!confirmation || !row.confirmedAt) return null;
  if (confirmation.frames <= 1 && confirmation.minutes <= 0) return t('finding.confirmed.now');
  const duration = format.duration(Math.max(0, Math.round((row.confirmedAt - Date.parse(confirmation.since)) / 1000)));
  return confirmation.mode === 'repeated' ? t('finding.confirmed.repeated', { seen: confirmation.seen, duration }) : t('finding.confirmed.sustained', { seen: confirmation.seen, duration });
}

export interface FindingRunbook {
  id: string;
  name: string;
  steps: { id: string; title: string; command: string | null; url: string | null }[];
}

const LINK_ICON: Record<FindingLink['kind'], IconName> = {
  logs: 'logs',
  explorer: 'search',
  certificates: 'shield',
  revisions: 'split',
  backups: 'backups',
  cluster: 'cluster',
  remote: 'server',
  security: 'target',
};

export function FindingsView({
  project,
  first,
  focused,
  counts,
  statusFilter,
  analyse,
  playbooks,
  runbooks,
}: {
  project: { id: string; slug: string };
  first: PageOf<FindingRow>;
  /** The finding named in the address, read on its own when it is not on the first page. */
  focused: FindingRow | null;
  counts: { active: number; resolved: number; archived?: number; bySeverity: Record<'INFO' | 'WARN' | 'CRIT', number>; byCategory: Record<string, number> };
  statusFilter: 'active' | 'resolved' | 'archived';
  /** Opened from a notification's "Analyse with Claude": bring the analysis panel into view. */
  analyse: boolean;
  /** The stored playbooks for the finding shown, one per language that has one. */
  playbooks: PlaybookView[];
  runbooks: FindingRunbook[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const list = usePaged(first, (cursor) => loadFindingsAction(project.id, statusFilter, cursor) as Promise<PageOf<FindingRow>>);
  const [archivedFirst, setArchivedFirst] = useState<PageOf<FindingRow> | null>(null);
  const archivedList = usePaged(archivedFirst ?? NO_ROWS, (cursor) => loadFindingsAction(project.id, 'archived', cursor) as Promise<PageOf<FindingRow>>);
  const [loadingArchived, startArchived] = useTransition();
  const archivedView = archivedFirst !== null;
  const shown = archivedView ? archivedList : list;
  const findings = shown.items;
  const selected = archivedView ? (focused?.status === 'ARCHIVED' ? focused : (findings[0] ?? null)) : (focused ?? findings[0] ?? null);
  const base = `/p/${project.slug}/insights`;
  const [silencing, setSilencing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'resolve' | 'archive'; id: string } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const visible = new Set(findings.map((finding) => finding.id));
  const chosen = picked.filter((id) => visible.has(id));
  const view = archivedView ? 'archived' : statusFilter;
  const loadArchived = () =>
    startArchived(async () => {
      const page = (await loadFindingsAction(project.id, 'archived', null)) as PageOf<FindingRow>;
      archivedList.reset();
      setArchivedFirst(page);
    });
  const showServer = (status: 'active' | 'resolved' | 'archived') => {
    setPicked([]);
    setArchivedFirst(null);
    router.push(`${base}?status=${status}`);
  };
  const showArchived = () => {
    if (statusFilter === 'archived') {
      showServer('archived');
      return;
    }
    loadArchived();
    router.replace(`${base}?status=archived`, { scroll: false });
  };
  const settle = () => {
    setPicked([]);
    list.reset();
    if (archivedView) loadArchived();
  };
  const lifecycle = async (ids: string[], action: FindingBulkAction, extra: { mode?: ArchiveMode; note?: string } = {}) => {
    const outcome = await findingLifecycleAction(project.id, { ids, action, ...extra });
    if (!('error' in outcome)) settle();
    return outcome;
  };
  const toggle = (id: string, on: boolean) => setPicked((current) => (on ? [...current.filter((item) => item !== id), id] : current.filter((item) => item !== id)));
  const bulkChoices: BulkChoice[] =
    view === 'archived'
      ? [
          { key: 'unarchive', label: t('archive.unarchive'), icon: 'eye', run: () => lifecycle(chosen, 'reopen') },
          { key: 'resolve', label: t('lifecycle.resolve'), icon: 'check', run: () => lifecycle(chosen, 'resolve') },
        ]
      : view === 'resolved'
        ? [{ key: 'reopen', label: t('lifecycle.reopen'), icon: 'refresh', run: () => lifecycle(chosen, 'reopen') }]
        : [
            { key: 'acknowledge', label: t('finding.acknowledge'), icon: 'check', run: () => lifecycle(chosen, 'acknowledge') },
            { key: 'resolve', label: t('lifecycle.resolve'), icon: 'check', run: () => lifecycle(chosen, 'resolve') },
          ];
  const confirmed = selected ? confirmedText(t, format, selected) : null;

  return (
    <div className="split">
      <Panel
        title={t('insights.findings')}
        icon="alert"
        actions={
          <div className="segmented">
            <button type="button" className={view === 'active' ? 'is-on' : ''} onClick={() => showServer('active')}>
              {t('insights.active')} · {format.number(counts.active)}
            </button>
            <button type="button" className={view === 'resolved' ? 'is-on' : ''} onClick={() => showServer('resolved')}>
              {t('insights.resolved')} · {format.number(counts.resolved)}
            </button>
            <button type="button" className={view === 'archived' ? 'is-on' : ''} disabled={loadingArchived} onClick={showArchived}>
              {t('insights.archived')} · {format.number(counts.archived ?? 0)}
            </button>
          </div>
        }
      >
        {view === 'active' && counts.active > 0 ? (
          <div className="row wrap finding-summary">
            {(['CRIT', 'WARN', 'INFO'] as const)
              .filter((severity) => counts.bySeverity[severity] > 0)
              .map((severity) => (
                <span key={severity} className="row" style={{ gap: 4 }}>
                  <SeverityChip severity={severity} />
                  <strong>{format.number(counts.bySeverity[severity])}</strong>
                </span>
              ))}
            <span className="faint">·</span>
            {Object.entries(counts.byCategory)
              .sort((a, b) => b[1] - a[1])
              .map(([category, count]) => (
                <Chip key={category} tone="muted">
                  {t(`category.${category}` as Parameters<typeof t>[0])} · {format.number(count)}
                </Chip>
              ))}
          </div>
        ) : null}
        {findings.length === 0 ? (
          <Empty
            title={view === 'active' ? t('insights.none.title') : view === 'archived' ? t('insights.noneArchived') : t('insights.noneResolved')}
            body={view === 'active' ? t('insights.none.body') : view === 'archived' ? t('insights.archivedHint') : undefined}
          />
        ) : (
          <div className="stack">
            {allowed('insights.act') && findings.length > 1 ? (
              <label className="check small">
                <input type="checkbox" checked={chosen.length === findings.length} onChange={(event) => setPicked(event.target.checked ? findings.map((finding) => finding.id) : [])} />
                {t('bulk.selectAll')}
              </label>
            ) : null}
            {findings.map((finding) => (
              <div key={finding.id} className="trust-pick">
              {allowed('insights.act') ? <PickBox checked={chosen.includes(finding.id)} label={t('bulk.pick')} onChange={(on) => toggle(finding.id, on)} /> : null}
              <Link href={`${base}?status=${statusFilter}&f=${finding.id}`} className={`finding${selected?.id === finding.id ? ' is-on' : ''}`} scroll={false}>
                <span className={`sev-bar ${finding.severity}`} />
                <div className="grow">
                  <div className="row spread wrap">
                    <span className="title small">{translateDynamic(locale, `rule.${finding.ruleKey}.title`, undefined, finding.ruleKey)}</span>
                    <div className="row">
                      {finding.incident ? <Chip tone={STATUS_TONE[finding.incident.status] ?? 'muted'}>#{finding.incident.number}</Chip> : null}
                      {finding.suppressedBy ? <Chip tone="muted">{t(`incident.hold.${finding.suppressedBy.split(':')[0]}` as MessageKey)}</Chip> : null}
                      {finding.status === 'ACKNOWLEDGED' ? <Chip tone="info">{t('finding.acknowledged')}</Chip> : null}
                      <SeverityChip severity={finding.severity} />
                    </div>
                  </div>
                  <div className="msg">{translateDynamic(locale, `rule.${finding.ruleKey}.message`, finding.params)}</div>
                  <div className="faint xs row wrap" style={{ marginTop: 4 }}>
                    <Icon name={finding.resourceName ? 'resources' : 'info'} size={12} />
                    {finding.resourceName ?? '—'} ·{' '}
                    {finding.status === 'RESOLVED' && finding.resolvedAt
                      ? t('finding.resolvedAgo', { ago: format.ago(finding.resolvedAt) })
                      : t('finding.seen', { ago: format.ago(finding.lastSeenAt), count: finding.occurrences })}
                    {finding.reopens ? <Chip tone="warn">{t('finding.reopens', { count: finding.reopens })}</Chip> : null}
                    {finding.status === 'RESOLVED' && finding.resolvedByName ? <Chip tone="muted">{t('finding.resolvedByHand')}</Chip> : null}
                    {finding.status === 'ARCHIVED' ? <Chip tone="muted">{finding.archivedUntil ? t('archive.untilDate', { date: format.dateTime(finding.archivedUntil) }) : t('archive.span.escalates')}</Chip> : null}
                  </div>
                </div>
              </Link>
              </div>
            ))}
            <LoadMore shown={findings.length} next={shown.next} pending={shown.pending} error={shown.error} onMore={shown.loadMore} />
            {allowed('insights.act') ? <BulkBar count={chosen.length} choices={bulkChoices} archive={view === 'active' ? (mode) => lifecycle(chosen, 'archive', { mode }) : null} onClear={() => setPicked([])} onDone={() => undefined} /> : null}
          </div>
        )}
      </Panel>

      {selected ? (
        <div className="stack-lg">
          <Panel
            title={translateDynamic(locale, `rule.${selected.ruleKey}.title`, undefined, selected.ruleKey)}
            icon="insights"
            actions={<SeverityChip severity={selected.severity} />}
            glow={selected.severity === 'CRIT'}
          >
            <div className="stack">
              <p>{translateDynamic(locale, `rule.${selected.ruleKey}.message`, selected.params)}</p>
              <Kv
                items={[
                  ...(selected.incident
                    ? ([
                        [
                          t('finding.incident'),
                          <Link key="i" href={`/p/${project.slug}/incidents/${selected.incident.number}`}>
                            #{selected.incident.number} · {t(`incident.status.${selected.incident.status}` as MessageKey)}
                          </Link>,
                        ],
                      ] as [string, React.ReactNode][])
                    : []),
                  ...(selected.suppressedBy ? ([[t('finding.suppressed'), t(`incident.hold.${selected.suppressedBy.split(':')[0]}` as MessageKey)]] as [string, string][]) : []),
                  [t('finding.resource'), selected.resourceId ? <Link key="r" href={`/p/${project.slug}/resources/${selected.resourceId}`}>{selected.resourceName}</Link> : '—'],
                  [t('finding.subject'), <span key="s" className="mono xs">{selected.subject}</span>],
                  [t('finding.category'), t(`category.${selected.category}` as Parameters<typeof t>[0])],
                  [t('finding.firstSeen'), format.dateTime(selected.firstSeenAt)],
                  [t('finding.lastSeen'), format.dateTime(selected.lastSeenAt)],
                  [t('finding.occurrences'), format.number(selected.occurrences)],
                  ...(selected.resolvedAt ? ([[t('finding.resolvedAt'), format.dateTime(selected.resolvedAt)]] as [string, string][]) : []),
                  ...(selected.resolvedAt && selected.resolvedByName ? ([[t('finding.resolvedBy'), selected.resolvedByName]] as [string, string][]) : []),
                  ...(selected.resolveNote ? ([[t('lifecycle.note'), selected.resolveNote]] as [string, string][]) : []),
                  ...(selected.status === 'ARCHIVED' && selected.archivedAt
                    ? ([
                        [t('finding.archivedAt'), `${format.dateTime(selected.archivedAt)}${selected.archivedByName ? ` · ${selected.archivedByName}` : ''}`],
                        [t('archive.until'), selected.archivedUntil ? format.dateTime(selected.archivedUntil) : t('archive.option.escalates')],
                      ] as [string, string][])
                    : []),
                  ...(confirmed ? ([[t('finding.confirmed'), confirmed]] as [string, string][]) : []),
                ]}
              />
              {selected.links.length ? (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="eyebrow">{t('finding.investigate')}</span>
                  <div className="row wrap">
                    {selected.links.map((link) => (
                      <Link key={link.kind} href={link.href} className="btn btn-sm">
                        <Icon name={LINK_ICON[link.kind]} size={14} />
                        {t(`finding.link.${link.kind}`)}
                      </Link>
                    ))}
                  </div>
                  {selected.links.some((link) => link.kind === 'logs') ? <span className="faint xs">{t('finding.link.logsHint', { before: LOGS_BEFORE_MIN, after: LOGS_AFTER_MIN })}</span> : null}
                </div>
              ) : null}
              {runbooks.length ? (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="eyebrow">{t('finding.runbooks')}</span>
                  {runbooks.map((runbook) => (
                    <details key={runbook.id} className="action-card small">
                      <summary style={{ cursor: 'pointer' }}>
                        <Icon name="book" size={13} /> <b>{runbook.name}</b> <span className="faint">· {t('runbooks.steps', { count: runbook.steps.length })}</span>
                      </summary>
                      <ol className="runbook-steps" style={{ marginTop: 8 }}>
                        {runbook.steps.map((step) => (
                          <li key={step.id} className="runbook-step">
                            {step.title}
                            {step.command ? <CommandBlock command={step.command} /> : null}
                            {step.url ? (
                              <a href={step.url} target="_blank" rel="noreferrer" className="xs">
                                {step.url}
                              </a>
                            ) : null}
                          </li>
                        ))}
                      </ol>
                      {selected.incident ? (
                        <Link className="btn btn-sm" href={`/p/${project.slug}/incidents/${selected.incident.number}`}>
                          <Icon name="incident" size={13} />
                          {t('finding.runInIncident')}
                        </Link>
                      ) : null}
                    </details>
                  ))}
                </div>
              ) : null}
              {selected.fixes > 0 ? (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="eyebrow">{t('finding.fixes')}</span>
                  {Array.from({ length: selected.fixes }, (_, index) => (
                    <div key={index} className="action-card small">
                      {translateDynamic(locale, `rule.${selected.ruleKey}.fix.${index + 1}`, selected.params)}
                    </div>
                  ))}
                </div>
              ) : null}
              <details>
                <summary className="small muted" style={{ cursor: 'pointer' }}>
                  {t('finding.evidence')}
                </summary>
                <pre className="code" style={{ marginTop: 8 }}>
                  {JSON.stringify(selected.evidence, null, 2)}
                </pre>
              </details>
              {allowed('insights.act') ? (
                <div className="row wrap">
                  {selected.status === 'OPEN' ? (
                    <ActionButton action={() => acknowledgeAction(selected.id)} icon="check">
                      {t('finding.acknowledge')}
                    </ActionButton>
                  ) : null}
                  {selected.status === 'ACKNOWLEDGED' ? (
                    <ActionButton action={() => reopenAction(selected.id)} icon="refresh">
                      {t('finding.reopen')}
                    </ActionButton>
                  ) : null}
                  {selected.status !== 'RESOLVED' ? (
                    <button type="button" className="btn" onClick={() => setDialog({ kind: 'resolve', id: selected.id })}>
                      <Icon name="check" size={14} />
                      {t('lifecycle.resolve')}
                    </button>
                  ) : null}
                  {selected.status === 'OPEN' || selected.status === 'ACKNOWLEDGED' ? (
                    <button type="button" className="btn" onClick={() => setDialog({ kind: 'archive', id: selected.id })}>
                      <Icon name="eyeOff" size={14} />
                      {t('archive.action')}
                    </button>
                  ) : null}
                  {selected.status === 'RESOLVED' || selected.status === 'ARCHIVED' ? (
                    <ActionButton action={() => lifecycle([selected.id], 'reopen')} icon={selected.status === 'ARCHIVED' ? 'eye' : 'refresh'}>
                      {selected.status === 'ARCHIVED' ? t('archive.unarchive') : t('lifecycle.reopen')}
                    </ActionButton>
                  ) : null}
                  {selected.status !== 'RESOLVED' && selected.status !== 'ARCHIVED' && !selected.suppressedBy && allowed('incidents.silences.manage') ? (
                    <button type="button" className="btn" onClick={() => setSilencing(selected.id)}>
                      <Icon name="mute" size={14} />
                      {t('finding.silence')}
                    </button>
                  ) : null}
                  {allowed('insights.claude') ? (
                    <FindingClaude
                      projectId={project.id}
                      slug={project.slug}
                      findingId={selected.id}
                      resourceId={selected.resourceId}
                      title={translateDynamic(locale, `rule.${selected.ruleKey}.title`, undefined, selected.ruleKey)}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          </Panel>
          <Panel title={t('analysis.title')} icon="assistant" glow={analyse}>
            {allowed('assistant.analyses') ? (
              <AnalyseButton
                key={selected.id}
                projectId={project.id}
                findingId={selected.id}
                resourceId={selected.resourceId}
                initialId={selected.latestAnalysisId}
                playbooks={playbooks}
                focus={analyse}
              />
            ) : (
              <span className="muted small">{t('analysis.noPermission')}</span>
            )}
          </Panel>
        </div>
      ) : null}
      {silencing ? <SilenceDialog findingId={silencing} onClose={() => setSilencing(null)} onSilence={(minutes, reason) => silenceFindingAction(silencing, minutes, reason)} /> : null}
      {dialog?.kind === 'resolve' ? <ResolveDialog title={t('lifecycle.resolveTitle')} body={t('lifecycle.resolveBody')} onResolve={(note) => lifecycle([dialog.id], 'resolve', { note })} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'archive' ? <ArchiveDialog title={t('archive.findingTitle')} body={t('archive.findingBody')} onArchive={(mode) => lifecycle([dialog.id], 'archive', { mode })} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
