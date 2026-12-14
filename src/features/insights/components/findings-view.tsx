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
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import { acknowledgeAction, loadFindingsAction, reopenAction } from '../actions';
import { useState } from 'react';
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
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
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
};

export function FindingsView({
  project,
  first,
  focused,
  counts,
  canOperate,
  statusFilter,
  analyse,
  playbooks,
  runbooks,
}: {
  project: { id: string; slug: string };
  first: PageOf<FindingRow>;
  /** The finding named in the address, read on its own when it is not on the first page. */
  focused: FindingRow | null;
  counts: { active: number; resolved: number; bySeverity: Record<'INFO' | 'WARN' | 'CRIT', number>; byCategory: Record<string, number> };
  canOperate: boolean;
  statusFilter: 'active' | 'resolved';
  /** Opened from a notification's "Analyse with Claude": bring the analysis panel into view. */
  analyse: boolean;
  /** The stored playbooks for the finding shown, one per language that has one. */
  playbooks: PlaybookView[];
  runbooks: FindingRunbook[];
}) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const list = usePaged(first, (cursor) => loadFindingsAction(project.id, statusFilter, cursor) as Promise<PageOf<FindingRow>>);
  const findings = list.items;
  const selected = focused ?? findings[0] ?? null;
  const base = `/p/${project.slug}/insights`;
  const [silencing, setSilencing] = useState<string | null>(null);

  return (
    <div className="split">
      <Panel
        title={t('insights.findings')}
        icon="alert"
        actions={
          <div className="segmented">
            <button type="button" className={statusFilter === 'active' ? 'is-on' : ''} onClick={() => router.push(`${base}?status=active`)}>
              {t('insights.active')} · {format.number(counts.active)}
            </button>
            <button type="button" className={statusFilter === 'resolved' ? 'is-on' : ''} onClick={() => router.push(`${base}?status=resolved`)}>
              {t('insights.resolved')} · {format.number(counts.resolved)}
            </button>
          </div>
        }
      >
        {statusFilter === 'active' && counts.active > 0 ? (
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
          <Empty title={statusFilter === 'active' ? t('insights.none.title') : t('insights.noneResolved')} body={statusFilter === 'active' ? t('insights.none.body') : undefined} />
        ) : (
          <div className="stack">
            {findings.map((finding) => (
              <Link key={finding.id} href={`${base}?status=${statusFilter}&f=${finding.id}`} className={`finding${selected?.id === finding.id ? ' is-on' : ''}`} scroll={false}>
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
                  </div>
                </div>
              </Link>
            ))}
            <LoadMore shown={findings.length} next={list.next} pending={list.pending} error={list.error} onMore={list.loadMore} />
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
              {canOperate ? (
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
                  {selected.status !== 'RESOLVED' && !selected.suppressedBy ? (
                    <button type="button" className="btn" onClick={() => setSilencing(selected.id)}>
                      <Icon name="mute" size={14} />
                      {t('finding.silence')}
                    </button>
                  ) : null}
                  <AskClaudeButton
                    projectId={project.id}
                    slug={project.slug}
                    findingId={selected.id}
                    resourceId={selected.resourceId}
                    title={translateDynamic(locale, `rule.${selected.ruleKey}.title`, undefined, selected.ruleKey)}
                  />
                </div>
              ) : null}
            </div>
          </Panel>
          <Panel title={t('analysis.title')} icon="assistant" glow={analyse}>
            {canOperate ? (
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
    </div>
  );
}
