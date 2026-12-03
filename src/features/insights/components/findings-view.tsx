'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { ActionButton, LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, Kv, Panel } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import type { PlaybookView } from '@/features/assistant/components/ask-claude';
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import { acknowledgeAction, loadFindingsAction, reopenAction } from '../actions';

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
}

export function FindingsView({
  project,
  first,
  focused,
  counts,
  canOperate,
  statusFilter,
  analyse,
  playbooks,
}: {
  project: { id: string; slug: string };
  first: PageOf<FindingRow>;
  /** The finding named in the address, read on its own when it is not on the first page. */
  focused: FindingRow | null;
  counts: { active: number; resolved: number };
  canOperate: boolean;
  statusFilter: 'active' | 'resolved';
  /** Opened from a notification's "Analyse with Claude": bring the analysis panel into view. */
  analyse: boolean;
  /** The stored playbooks for the finding shown, one per language that has one. */
  playbooks: PlaybookView[];
}) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const list = usePaged(first, (cursor) => loadFindingsAction(project.id, statusFilter, cursor) as Promise<PageOf<FindingRow>>);
  const findings = list.items;
  const selected = focused ?? findings[0] ?? null;
  const base = `/p/${project.slug}/insights`;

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
                  [t('finding.resource'), selected.resourceId ? <Link key="r" href={`/p/${project.slug}/resources/${selected.resourceId}`}>{selected.resourceName}</Link> : '—'],
                  [t('finding.subject'), <span key="s" className="mono xs">{selected.subject}</span>],
                  [t('finding.category'), t(`category.${selected.category}` as Parameters<typeof t>[0])],
                  [t('finding.firstSeen'), format.dateTime(selected.firstSeenAt)],
                  [t('finding.lastSeen'), format.dateTime(selected.lastSeenAt)],
                  [t('finding.occurrences'), format.number(selected.occurrences)],
                  ...(selected.resolvedAt ? ([[t('finding.resolvedAt'), format.dateTime(selected.resolvedAt)]] as [string, string][]) : []),
                ]}
              />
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
    </div>
  );
}
