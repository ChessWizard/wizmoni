'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CodeHost, PipelineStats } from '@/core/delivery/model';
import { workflowFile } from '@/core/delivery/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { RunFilter, RunView, TargetView } from '@/services/delivery/pipelines';
import type { WatchView } from '@/services/delivery/regression';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { usePaged } from '@/shared/lib/use-paged';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { LoadMore, Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { loadRunsAction } from '../actions';
import { CommitRef, ProviderBadge, StateChip } from './delivery-parts';
import { DeployDialog } from './deploy-dialog';
import { RegressionPanel } from './regression-panel';
import { RollbackDialog } from './rollback-dialog';
import { RunDetailDialog } from './run-detail';
import { RunWorkflowDialog } from './run-workflow-dialog';

const FILTERS: RunFilter[] = ['all', 'active', 'deploys', 'failed'];

export function PipelinesView({
  project,
  stats,
  first,
  waiting,
  targets,
  repositories,
  filter,
  repositoryId,
  resourceId,
  openRun,
  watch,
  openDeploy,
}: {
  project: { id: string; slug: string };
  stats: PipelineStats;
  first: { items: RunView[]; next: string | null };
  waiting: RunView[];
  targets: TargetView[];
  repositories: { id: string; fullName: string; provider: CodeHost }[];
  filter: RunFilter;
  repositoryId: string | null;
  resourceId: string | null;
  openRun: string | null;
  watch: WatchView;
  openDeploy: string | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const [runId, setRunId] = useState<string | null>(openRun);
  const [deploying, setDeploying] = useState<TargetView | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [rollingBack, setRollingBack] = useState<TargetView | null>(null);
  const paged = usePaged(first, (cursor) => loadRunsAction(project.id, { filter, repositoryId, resourceId, cursor }));
  const base = `/p/${project.slug}/delivery`;
  const mixed = new Set(repositories.map((repository) => repository.provider)).size > 1;
  const runName = (run: RunView) => {
    if (run.provider === 'argocd') return t('delivery.provider.argocd.runTitle');
    if (run.provider === 'gitlab' && run.workflowPath && run.workflow === run.workflowPath.split('/').pop()) return t('delivery.provider.gitlab.runTitle');
    return run.workflow;
  };

  useEffect(() => {
    if (!sent) return;
    const timers = [6_000, 15_000, 30_000].map((delay) => window.setTimeout(() => router.refresh(), delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [sent, router]);

  const href = (next: { filter?: RunFilter; repo?: string | null; resource?: string | null }) => {
    const query = new URLSearchParams();
    const value = { filter: next.filter ?? filter, repo: next.repo === undefined ? repositoryId : next.repo, resource: next.resource === undefined ? resourceId : next.resource };
    if (value.filter !== 'all') query.set('filter', value.filter);
    if (value.repo) query.set('repo', value.repo);
    if (value.resource) query.set('resource', value.resource);
    const text = query.toString();
    return text ? `${base}?${text}` : base;
  };

  if (!repositories.length) {
    return (
      <Panel>
        <Empty
          title={t('delivery.empty.title')}
          body={t(allowed('delivery.connections') ? 'delivery.empty.body' : 'delivery.empty.bodyViewer')}
          action={allowed('delivery.connections') ? <ButtonLink href={`${base}?tab=repositories`} variant="primary" icon="plus">{t('delivery.empty.action')}</ButtonLink> : undefined}
        />
      </Panel>
    );
  }

  const resources = [...new Map(targets.map((target) => [target.resource.id, target.resource.name])).entries()];

  return (
    <div className="stack-lg">
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('delivery.tile.runs')}</div>
          <div className="tile-value">{format.number(stats.runs)}</div>
          <div className="tile-sub">{stats.active ? t('delivery.tile.active', { count: stats.active }) : t('delivery.tile.idle')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('delivery.tile.success')}</div>
          <div className="tile-value">{stats.successPct === null ? '—' : `${format.number(stats.successPct, 1)}%`}</div>
          <div className="tile-sub">{stats.medianMs === null ? t('delivery.tile.noDuration') : t('delivery.tile.median', { duration: format.duration(stats.medianMs / 1000) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('delivery.tile.deploys')}</div>
          <div className="tile-value">{format.number(stats.deploys)}</div>
          <div className={stats.failedDeploys ? 'tile-sub warn-text' : 'tile-sub'}>{t('delivery.tile.failedDeploys', { count: stats.failedDeploys })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('delivery.tile.waiting')}</div>
          <div className={stats.waiting ? 'tile-value warn-text' : 'tile-value'}>{format.number(stats.waiting)}</div>
          <div className="tile-sub">{t('delivery.tile.waitingSub')}</div>
        </div>
      </div>

      {sent ? (
        <Notice tone="ok">
          <span className="row wrap" style={{ gap: 8 }}>
            {sent}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSent(null)}>
              {t('common.close')}
            </button>
          </span>
        </Notice>
      ) : null}

      {waiting.length ? (
        <Panel title={t('delivery.approvals.title', { count: waiting.length })} icon="lock" className="delivery-approvals">
          <ul className="delivery-list">
            {waiting.map((run) => (
              <li key={run.id} className="delivery-list-row">
                <StateChip state={run.state} />
                <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <b className="small">
                    {runName(run)} #{run.number}
                  </b>
                  <span className="xs muted">
                    {run.repository.fullName} · {run.waitingOn.length ? t('delivery.approvals.environments', { environments: run.waitingOn.join(', ') }) : t('delivery.approvals.unknown')}
                    {run.actor ? ` · ${run.actor}` : ''}
                  </span>
                </div>
                <CommitRef branch={run.branch} sha={run.sha} url={run.commitUrl} />
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setRunId(run.id)}>
                  <Icon name="eye" size={14} />
                  {t('delivery.approvals.review')}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel
        title={
          <span className="row" style={{ gap: 6 }}>
            {t('delivery.targets.title')}
            <HelpTip label={t('delivery.help.aria')}>{t('delivery.targets.help')}</HelpTip>
          </span>
        }
        icon="server"
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <ButtonLink small href={`${base}/workflow${repositoryId ? `?repo=${repositoryId}` : ''}`} icon="code">
              {t('delivery.workflow.entry')}
            </ButtonLink>
            {allowed('delivery.runs.start') ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setStarting(true)}>
                <Icon name="play" size={14} />
                {t('delivery.start.open')}
              </button>
            ) : null}
            {allowed('delivery.connections.links') ? <ButtonLink small href={`${base}?tab=repositories`} icon="link">{t('delivery.targets.manage')}</ButtonLink> : null}
          </div>
        }
      >
        {targets.length ? (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('delivery.field.resource')}</th>
                  <th>{t('delivery.field.pipeline')}</th>
                  <th>{t('delivery.field.lastDeploy')}</th>
                  <th>{t('delivery.field.lastRun')}</th>
                  <th aria-label={t('delivery.field.actions')} />
                </tr>
              </thead>
              <tbody>
                {targets.map((target) => (
                  <tr key={target.linkId}>
                    <td>
                      <div className="stack" style={{ gap: 2 }}>
                        <b className="small">{target.resource.name}</b>
                        <span className="xs faint">{target.resource.kind}</span>
                      </div>
                    </td>
                    <td>
                      <div className="stack" style={{ gap: 2 }}>
                        <span className="row wrap" style={{ gap: 6 }}>
                          <span className="small mono">{target.repository.fullName}</span>
                          {target.repository.provider !== 'github' || mixed ? <ProviderBadge provider={target.repository.provider} compact /> : null}
                        </span>
                        <span className="xs muted">
                          {target.repository.provider === 'argocd' ? t('delivery.provider.argocd.workflow') : target.workflow ? workflowFile(target.workflow) : t('delivery.targets.noWorkflow')}
                          {' · '}
                          {target.ref ?? target.repository.defaultBranch ?? '—'}
                          {target.environment ? ` · ${target.environment}` : ''}
                        </span>
                      </div>
                    </td>
                    <td>
                      {target.lastDeploy ? (
                        <div className="stack" style={{ gap: 2 }}>
                          <span className="small">{t('delivery.ago', { time: format.ago(target.lastDeploy.at) })}</span>
                          <span className="xs muted mono">
                            {target.lastDeploy.revision ? target.lastDeploy.revision.slice(0, 7) : ''}
                            {target.lastDeploy.author ? ` · ${target.lastDeploy.author}` : ''}
                          </span>
                        </div>
                      ) : (
                        <span className="xs muted">{t('delivery.targets.never')}</span>
                      )}
                    </td>
                    <td>
                      {target.lastRun ? (
                        <button type="button" className="link-btn row" style={{ gap: 6 }} onClick={() => setRunId(target.lastRun!.id)}>
                          <StateChip state={target.lastRun.state} />
                          <span className="xs muted">#{target.lastRun.number}</span>
                        </button>
                      ) : (
                        <span className="xs muted">—</span>
                      )}
                    </td>
                    <td className="right">
                      {allowed('delivery.runs.rollback') ? (
                        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                          {target.lastDeploy ? (
                            <button type="button" className="btn btn-sm" title={t('delivery.rollback.hint')} onClick={() => setRollingBack(target)}>
                              <Icon name="refresh" size={14} />
                              {t('delivery.rollback.open')}
                            </button>
                          ) : null}
                          <button type="button" className="btn btn-sm btn-primary" disabled={!target.workflow} title={target.workflow ? undefined : t('delivery.targets.noWorkflow')} onClick={() => setDeploying(target)}>
                            <Icon name="rocket" size={14} />
                            {t('delivery.targets.deploy')}
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="small muted">{t(allowed('delivery.connections.links') ? 'delivery.targets.empty' : 'delivery.targets.emptyViewer')}</p>
        )}
      </Panel>

      <RegressionPanel watch={watch} openDeploy={openDeploy} onRun={setRunId} />

      <Panel
        title={t('delivery.runs.title')}
        icon="activity"
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <Segmented value={filter} options={FILTERS.map((value) => ({ value, label: t(`delivery.filter.${value}`) }))} onChange={(value) => router.push(href({ filter: value }))} />
            {repositories.length > 1 ? (
              <SelectBox className="select select-sm" value={repositoryId ?? ''} onChange={(event) => router.push(href({ repo: event.target.value || null }))} aria-label={t('delivery.field.repository')}>
                <option value="">{t('delivery.runs.allRepositories')}</option>
                {repositories.map((repository) => (
                  <option key={repository.id} value={repository.id}>
                    {repository.fullName}
                  </option>
                ))}
              </SelectBox>
            ) : null}
            {resources.length ? (
              <SelectBox className="select select-sm" value={resourceId ?? ''} onChange={(event) => router.push(href({ resource: event.target.value || null }))} aria-label={t('delivery.field.resource')}>
                <option value="">{t('delivery.runs.allResources')}</option>
                {resources.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </SelectBox>
            ) : null}
          </div>
        }
      >
        {paged.items.length ? (
          <>
            <div className="table-wrap">
              <table className="table compact delivery-runs">
                <thead>
                  <tr>
                    <th>{t('delivery.field.state')}</th>
                    <th>{t('delivery.field.workflow')}</th>
                    <th>{t('delivery.field.commit')}</th>
                    <th>{t('delivery.field.event')}</th>
                    <th>{t('delivery.field.started')}</th>
                    <th className="right">{t('delivery.field.duration')}</th>
                    <th>{t('delivery.field.targets')}</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map((run) => (
                    <tr key={run.id} className="clickable" onClick={() => setRunId(run.id)} tabIndex={0} onKeyDown={(event) => (event.key === 'Enter' ? setRunId(run.id) : undefined)}>
                      <td>
                        <StateChip state={run.state} />
                      </td>
                      <td>
                        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                          <span className="small row wrap" style={{ gap: 6 }}>
                            <span>
                              <b>{runName(run)}</b> <span className="faint">#{run.number}</span>
                            </span>
                            {run.provider !== 'github' || mixed ? <ProviderBadge provider={run.provider} compact /> : null}
                          </span>
                          <span className="xs muted delivery-title" title={run.title ?? undefined}>
                            {run.title ?? ''}
                            {repositories.length > 1 ? ` · ${run.repository.fullName}` : ''}
                          </span>
                        </div>
                      </td>
                      <td>
                        <CommitRef branch={run.branch} sha={run.sha} />
                      </td>
                      <td className="xs">
                        {translateDynamic(locale, `delivery.event.${run.event}`, undefined, run.event)}
                        {run.actor ? <div className="faint">{run.actor}</div> : null}
                      </td>
                      <td className="xs" title={run.startedAt ? format.dateTime(run.startedAt) : undefined}>
                        {run.startedAt ? t('delivery.ago', { time: format.ago(run.startedAt) }) : '—'}
                      </td>
                      <td className="right xs num">{run.durationMs === null ? '—' : format.duration(run.durationMs / 1000)}</td>
                      <td className="xs">
                        {run.targets.length ? (
                          <span className="row wrap" style={{ gap: 4 }}>
                            {run.deployed ? <Icon name="rocket" size={12} /> : null}
                            {run.targets.map((target) => target.name).join(', ')}
                          </span>
                        ) : (
                          <span className="faint">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <LoadMore shown={paged.items.length} next={paged.next} pending={paged.pending} error={paged.error} onMore={paged.loadMore} />
          </>
        ) : (
          <p className="small muted">{filter === 'all' && !repositoryId && !resourceId ? t('delivery.runs.empty') : t('delivery.runs.emptyFiltered')}</p>
        )}
      </Panel>

      <p className="xs faint">
        {t('delivery.runs.foot')} <Link href={`/p/${project.slug}/reliability?tab=deploys`}>{t('delivery.runs.deploysLink')}</Link>
      </p>

      {runId ? <RunDetailDialog key={runId} project={project} runId={runId} onClose={() => setRunId(null)} onChanged={() => router.refresh()} onFollow={setRunId} /> : null}
      {deploying ? (
        <DeployDialog
          project={project}
          target={deploying}
          onClose={() => setDeploying(null)}
          onSent={(result) => {
            setDeploying(null);
            if (result.runId) setRunId(result.runId);
            else setSent(t('delivery.deploy.sent', { resource: deploying.resource.name, ref: result.ref }));
            router.refresh();
          }}
        />
      ) : null}
      {starting ? (
        <RunWorkflowDialog
          project={project}
          repositories={repositories}
          initial={{ repositoryId }}
          onClose={() => setStarting(false)}
          onStarted={(result) => {
            setStarting(false);
            if (result.runId) setRunId(result.runId);
            else setSent(t('delivery.start.sent', { workflow: result.workflow, ref: result.ref }));
            router.refresh();
          }}
        />
      ) : null}
      {rollingBack ? (
        <RollbackDialog
          project={project}
          target={rollingBack}
          onClose={() => setRollingBack(null)}
          onDone={(id) => {
            setRollingBack(null);
            setRunId(id);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
