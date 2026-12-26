'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { readFailure } from '@/core/claude/failures';
import { plainText } from '@/core/markdown/plain';
import { useAllowed } from '@/features/access/components/access-provider';
import type { AnalysisFilter, AnalysisItem, PlaybookItem } from '@/services/claude/history';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, LoadMore, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { setPlaybookStatusAction } from '@/features/assistant/actions';
import { loadAnalysesAction, loadPlaybooksAction } from '../actions';
import { AnalysisDetailView, FollowUpComposer, ThreadLinks, useAnalysisDetail } from './analysis-detail';

const FILTERS: AnalysisFilter[] = ['all', 'finding', 'resource', 'project', 'capacity', 'system', 'forecast', 'postmortem', 'auto', 'review', 'reused'];
const STATUS_TONE = { RUNNING: 'info', SUCCEEDED: 'ok', FAILED: 'crit' } as const;
const RISK_TONE: Record<string, 'ok' | 'info' | 'warn' | 'crit'> = { low: 'ok', medium: 'info', high: 'warn', critical: 'crit' };

function titleOf(item: AnalysisItem, locale: ReturnType<typeof useLocale>, t: ReturnType<typeof useTranslator>): string {
  if (item.kind === 'postmortem' && item.label) return item.label;
  if (item.periodic) return t(`assessment.title.${item.periodic}` as MessageKey);
  if (item.finding) return translateDynamic(locale, `rule.${item.finding.ruleKey}.title`, item.finding.params, item.finding.ruleKey);
  if (item.label) return item.label;
  if (item.kind === 'project') return t('analyses.projectReview');
  return item.resourceName ?? t(`analyses.kind.${item.kind}` as MessageKey);
}

function AnalysisList({ project, filter, first, selectedId }: { project: { id: string; slug: string }; filter: AnalysisFilter; first: PageOf<AnalysisItem>; selectedId: string | null }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const list = usePaged(first, (cursor) => loadAnalysesAction(project.id, filter, cursor));
  const selected = list.items.find((item) => item.id === selectedId) ?? null;
  const base = `/p/${project.slug}/insights?tab=analyses${filter !== 'all' ? `&kind=${filter}` : ''}`;
  return (
    <div className="split">
      <Panel title={t('analyses.list')} icon="assistant">
        {!list.items.length ? (
          <Empty title={t('analyses.none')} body={t('analyses.noneBody')} />
        ) : (
          <div className="stack">
            {list.items.map((item) => (
              <Link key={item.id} href={`${base}&a=${item.id}`} scroll={false} className={`finding${(selected?.id ?? selectedId) === item.id ? ' is-on' : ''}`}>
                <span className={`sev-bar ${item.status === 'FAILED' ? 'CRIT' : item.risk === 'critical' ? 'CRIT' : item.risk === 'high' ? 'WARN' : 'INFO'}`} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row spread wrap">
                    <span className="title small">{titleOf(item, locale, t)}</span>
                    <span className="row wrap" style={{ gap: 6 }}>
                      {item.periodic ? <Chip tone="accent">{t('analyses.periodic')}</Chip> : null}
                      {item.question ? <Chip tone="info">{t('analyses.followUp')}</Chip> : null}
                      {item.reused ? <Chip tone="accent">{t('analysis.reused')}</Chip> : null}
                      {item.risk ? <Chip tone={RISK_TONE[item.risk] ?? 'info'}>{t(`analysis.risk.${item.risk}` as MessageKey)}</Chip> : null}
                      <Chip tone={STATUS_TONE[item.status]}>{t(`analyses.status.${item.status}` as MessageKey)}</Chip>
                    </span>
                  </div>
                  {item.question ? <div className="msg clamp-2 analysis-text">{item.question}</div> : null}
                  {item.summary ? <div className="msg clamp-2">{plainText(item.summary)}</div> : item.error ? <div className="msg error-text clamp-2 analysis-text">{readFailure(item.error).message}</div> : null}
                  <div className="faint xs row wrap" style={{ marginTop: 4 }}>
                    <span>{t(`analyses.kind.${item.kind}` as MessageKey)}</span>·<span>{t(`analyses.trigger.${item.trigger}` as MessageKey)}</span>·
                    <span>{item.reused ? t('analyses.noCall') : [item.model, item.effort].filter(Boolean).join(' · ')}</span>·<span title={format.dateTime(item.createdAt)}>{format.ago(item.createdAt)}</span>
                    {item.by ? <span>· {item.by}</span> : null}
                  </div>
                </div>
              </Link>
            ))}
            <LoadMore shown={list.items.length} next={list.next} pending={list.pending} error={list.error} onMore={list.loadMore} />
          </div>
        )}
      </Panel>
      <div className="stack-lg">
        {selectedId ? (
          <SelectedAnalysis key={selectedId} project={project} id={selectedId} title={selected ? titleOf(selected, locale, t) : null} base={base} />
        ) : (
          <Panel title={t('analyses.detail')} icon="insights">
            <div className="muted small">{t('analyses.pick')}</div>
          </Panel>
        )}
      </div>
    </div>
  );
}

function SelectedAnalysis({ project, id, title, base }: { project: { id: string; slug: string }; id: string; title: string | null; base: string }) {
  const t = useTranslator();
  const router = useRouter();
  const { data } = useAnalysisDetail(id);
  const choice = useModelChoice(project.id, 'analysis');
  const [pick, setPick] = useModelPick(choice);
  const followable = data && data.status === 'SUCCEEDED' && data.canOperate && (data.kind === 'finding' || data.kind === 'resource' || data.kind === 'project' || data.kind === 'system' || data.kind === 'capacity') && !data.periodic;
  const busy = Boolean(data?.followUps.some((item) => item.status === 'RUNNING'));
  return (
    <>
      <Panel
        title={title ?? (data?.periodic ? t(`assessment.title.${data.periodic}` as MessageKey) : t('analyses.detail'))}
        icon="insights"
        actions={
          <span className="row wrap" style={{ gap: 6 }}>
            {data?.finding ? (
              <Link className="btn btn-sm" href={`/p/${project.slug}/insights?f=${data.finding.id}`}>
                <Icon name="external" size={13} />
                {t('analyses.openFinding')}
              </Link>
            ) : null}
            {data?.source ? (
              <Link className="btn btn-sm" href={data.source}>
                <Icon name="external" size={13} />
                {t('analysisDetail.openSource')}
              </Link>
            ) : null}
          </span>
        }
      >
        <AnalysisDetailView id={id} onFinished={() => router.refresh()} onRetried={(next) => router.push(`${base}&a=${next}`, { scroll: false })} />
      </Panel>
      {data && (data.rootId || data.followUps.length || followable) ? (
        <Panel title={t('analysisDetail.thread')} icon="message">
          <div className="stack">
            <ThreadLinks data={data} base={base} />
            {followable ? <FollowUpComposer parentId={data.id} projectId={data.projectId} choice={choice} pick={pick} onPick={setPick} onStarted={(next) => router.push(`${base}&a=${next}`, { scroll: false })} disabled={busy} /> : null}
          </div>
        </Panel>
      ) : null}
    </>
  );
}

function PlaybookList({ project, first }: { project: { id: string; slug: string }; first: PageOf<PlaybookItem> }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const list = usePaged(first, (cursor) => loadPlaybooksAction(project.id, cursor));
  return (
    <Panel title={t('playbook.list')} icon="flows">
      <div className="small muted" style={{ marginBottom: 10 }}>
        {t('playbook.listLede')}
      </div>
      {!list.items.length ? (
        <Empty title={t('playbook.none')} body={t('playbook.noneBody')} />
      ) : (
        <div className="stack">
          {list.items.map((item) => (
            <div key={item.id} className="action-card">
              <div className="row spread wrap">
                <span className="row wrap" style={{ gap: 8 }}>
                  <b>{translateDynamic(locale, `rule.${item.ruleKey}.title`, undefined, item.ruleKey)}</b>
                  <span className="faint xs">{item.resourceName ?? t('playbook.anyResource')}</span>
                </span>
                <span className="row wrap" style={{ gap: 6 }}>
                  <Chip tone={RISK_TONE[item.risk] ?? 'info'}>{t(`analysis.risk.${item.risk}` as MessageKey)}</Chip>
                  <Chip tone={item.status === 'approved' ? 'ok' : item.status === 'retired' ? 'muted' : 'info'}>{t(`playbook.status.${item.status}` as MessageKey)}</Chip>
                  <Chip tone="muted">{translateDynamic(locale, `analysis.languageName.${item.language}`, undefined, item.language.toUpperCase())}</Chip>
                </span>
              </div>
              <div className="small muted clamp-2">{plainText(item.summary)}</div>
              <div className="row spread wrap">
                <span className="xs faint">{t('playbook.meta', { uses: item.uses, model: item.model ?? '—', date: format.dateTime(item.updatedAt) })}</span>
                {allowed('assistant.playbooks') ? (
                  <span className="row wrap" style={{ gap: 6 }}>
                    {item.sourceAnalysisId ? (
                      <Link className="btn btn-sm btn-ghost" href={`/p/${project.slug}/insights?tab=analyses&a=${item.sourceAnalysisId}`}>
                        {t('playbook.source')}
                      </Link>
                    ) : null}
                    {item.status === 'active' ? (
                      <ActionButton small icon="check" action={() => setPlaybookStatusAction(item.id, 'approved')}>
                        {t('playbook.approve')}
                      </ActionButton>
                    ) : null}
                    {item.status !== 'retired' ? (
                      <ActionButton small variant="ghost" icon="x" action={() => setPlaybookStatusAction(item.id, 'retired')}>
                        {t('playbook.retire')}
                      </ActionButton>
                    ) : (
                      <ActionButton small icon="refresh" action={() => setPlaybookStatusAction(item.id, 'active')}>
                        {t('playbook.restore')}
                      </ActionButton>
                    )}
                  </span>
                ) : null}
              </div>
            </div>
          ))}
          <LoadMore shown={list.items.length} next={list.next} pending={list.pending} error={list.error} onMore={list.loadMore} />
        </div>
      )}
    </Panel>
  );
}

export function AnalysesView({
  project,
  view,
  filter,
  analyses,
  playbooks,
  counts,
  selectedId,
}: {
  project: { id: string; slug: string };
  view: 'analyses' | 'playbooks';
  filter: AnalysisFilter;
  analyses: PageOf<AnalysisItem>;
  playbooks: PageOf<PlaybookItem>;
  counts: { all: number; reused: number; running: number; playbooks: number; today: number };
  selectedId: string | null;
}) {
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const base = `/p/${project.slug}/insights?tab=analyses`;
  return (
    <div className="stack-lg">
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('analyses.tile.all')}</div>
          <div className="tile-value">{format.number(counts.all)}</div>
          <div className="tile-sub">{t('analyses.tile.running', { count: counts.running })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('analyses.tile.today')}</div>
          <div className="tile-value">{format.number(counts.today)}</div>
          <div className="tile-sub">{t('analyses.tile.todaySub')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('analyses.tile.reused')}</div>
          <div className="tile-value">{format.number(counts.reused)}</div>
          <div className="tile-sub">{t('analyses.tile.reusedSub')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('analyses.tile.playbooks')}</div>
          <div className="tile-value">{format.number(counts.playbooks)}</div>
          <div className="tile-sub">{t('analyses.tile.playbooksSub')}</div>
        </div>
      </div>
      <div className="row spread wrap">
        <Segmented<'analyses' | 'playbooks'>
          value={view}
          onChange={(next) => router.push(next === 'playbooks' ? `${base}&view=playbooks` : base)}
          options={[
            { value: 'analyses', label: t('analyses.view.analyses') },
            { value: 'playbooks', label: t('analyses.view.playbooks') },
          ]}
        />
        {view === 'analyses' ? (
          <SelectBox className="select select-sm" value={filter} onChange={(event) => router.push(event.target.value === 'all' ? base : `${base}&kind=${event.target.value}`)} aria-label={t('analyses.filter')}>
            {FILTERS.map((item) => (
              <option key={item} value={item}>
                {t(`analyses.filter.${item}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        ) : null}
      </div>
      {view === 'analyses' ? <AnalysisList key={filter} project={project} filter={filter} first={analyses} selectedId={selectedId} /> : <PlaybookList project={project} first={playbooks} />}
    </div>
  );
}
