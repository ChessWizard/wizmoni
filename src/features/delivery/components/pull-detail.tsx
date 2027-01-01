'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import type { ImpactResult } from '@/core/delivery/impact';
import type { MergeBlocker, MergeMethod, ReviewEvent } from '@/core/delivery/pulls';
import { MERGE_METHODS } from '@/core/delivery/pulls';
import { useAllowed } from '@/features/access/components/access-provider';
import type { TargetView } from '@/services/delivery/pipelines';
import type { PullDetail } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { mergePullAction } from '../actions';
import { StateChip, shortSha, useErrorText } from './delivery-parts';
import { DeployDialog } from './deploy-dialog';
import { isEmptyReview, newCommentId, usePendingReview } from '../review-store';
import { CodeReviewPanel, problemMarkers } from './pull-claude-review';
import type { FilesHandle, LineTarget } from './pull-files';
import { FilesView } from './pull-files';
import { PullImpactPanel } from './pull-impact';
import { Conversation, ReviewBar, ReviewDialog } from './pull-review';
import { PullStateChip } from './pulls-view';
import { CheckChip, ResultsTable } from './regression-panel';

const HARD: readonly MergeBlocker[] = ['closed', 'draft', 'conflicts'];
const VERDICT_EVENT: Record<ImpactResult['review']['verdict'], ReviewEvent> = { approve: 'APPROVE', comment: 'COMMENT', request_changes: 'REQUEST_CHANGES' };

function Readiness({ detail }: { detail: PullDetail }) {
  const t = useTranslator();
  const summary = detail.checksSummary;
  const reviews = detail.reviewSummary;
  const open = detail.pull.state === 'open' || detail.pull.state === 'draft';
  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.ready.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.ready.help')}</HelpTip>
        </span>
      }
      icon="check"
    >
      <div className="stack" style={{ gap: 12 }}>
        {open ? (
          detail.blockers.length ? (
            <div className="row wrap" style={{ gap: 6 }}>
              {detail.blockers.map((blocker) => (
                <Chip key={blocker} tone={HARD.includes(blocker) || blocker === 'checksFailing' || blocker === 'changesRequested' ? 'crit' : 'warn'}>
                  {t(`delivery.pull.blocker.${blocker}` as MessageKey)}
                </Chip>
              ))}
            </div>
          ) : (
            <Chip tone="ok">
              <Icon name="check" size={12} />
              {t('delivery.pull.ready.clear')}
            </Chip>
          )
        ) : null}
        <div className="stack" style={{ gap: 6 }}>
          <span className="small">
            <b>{t('delivery.pull.ready.checks')}</b>{' '}
            <span className="muted">
              {summary.total ? t('delivery.pull.ready.checkCounts', { passed: summary.passed, failed: summary.failed, pending: summary.pending }) : t('delivery.pull.ready.noChecks')}
            </span>
          </span>
          {detail.checks.length ? (
            <ul className="pull-checks">
              {detail.checks.slice(0, 30).map((check) => (
                <li key={check.name}>
                  <StateChip state={check.state} />
                  {check.url ? (
                    <a href={check.url} target="_blank" rel="noreferrer" className="small">
                      {check.name}
                    </a>
                  ) : (
                    <span className="small">{check.name}</span>
                  )}
                  {check.detail ? <span className="xs faint">{check.detail}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <b className="small">{t('delivery.pull.ready.reviews')}</b>
          {reviews.approved.length ? <span className="xs ok-text">{t('delivery.pull.ready.approvedBy', { names: reviews.approved.join(', ') })}</span> : null}
          {reviews.changes.length ? <span className="xs warn-text">{t('delivery.pull.ready.changesBy', { names: reviews.changes.join(', ') })}</span> : null}
          {detail.pull.reviewers.length ? <span className="xs muted">{t('delivery.pull.ready.waitingOn', { names: detail.pull.reviewers.join(', ') })}</span> : null}
          {!reviews.approved.length && !reviews.changes.length && !detail.pull.reviewers.length ? <span className="xs muted">{t('delivery.pull.ready.noReviews')}</span> : null}
        </div>
        {detail.partial.length ? <span className="xs faint">{t('delivery.pull.partial', { parts: detail.partial.join(', ') })}</span> : null}
      </div>
    </Panel>
  );
}

function Landing({ detail, base }: { detail: PullDetail; base: string }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const reached = detail.links.filter((link) => link.files > 0);
  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.lands.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.lands.help')}</HelpTip>
        </span>
      }
      icon="server"
    >
      {detail.links.length ? (
        <div className="stack" style={{ gap: 10 }}>
          <span className="small">{reached.length ? t('delivery.pull.lands.reached', { count: reached.length, total: detail.links.length }) : t('delivery.pull.lands.none')}</span>
          <ul className="pull-lands">
            {detail.links.map((link) => (
              <li key={link.linkId} className={link.files ? 'is-hit' : undefined}>
                <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <b className="small">{link.name}</b>
                  <span className="xs muted mono">
                    {link.branch || '—'}
                    {link.workflow ? ` · ${link.workflow}` : ''}
                    {link.environment ? ` · ${link.environment}` : ''}
                  </span>
                </div>
                <span className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  {link.files ? <Chip tone="accent">{link.wholeRepository ? t('delivery.pull.lands.whole') : t('delivery.pull.lands.files', { count: link.files })}</Chip> : <Chip>{t('delivery.pull.lands.untouched')}</Chip>}
                  {link.deploysOnMerge && link.files ? (
                    <Chip tone="warn">
                      <Icon name="rocket" size={11} />
                      {t('delivery.pull.lands.onMerge')}
                    </Chip>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="small muted">
          {t('delivery.pull.lands.noLinks')}{' '}
          {allowed('delivery.connections.links') ? (
            <Link href={`${base}?tab=repositories`} className="link-btn">
              {t('delivery.targets.manage')}
            </Link>
          ) : null}
        </p>
      )}
    </Panel>
  );
}

function Merge({ project, detail }: { project: { id: string; slug: string }; detail: PullDetail }) {
  const t = useTranslator();
  const router = useRouter();
  const errorText = useErrorText();
  const [method, setMethod] = useState<MergeMethod>('squash');
  const [confirmed, setConfirmed] = useState(false);
  const [override, setOverride] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const hard = detail.blockers.filter((blocker) => HARD.includes(blocker));
  const soft = detail.blockers.filter((blocker) => !HARD.includes(blocker));
  const deploys = detail.links.filter((link) => link.deploysOnMerge && link.files > 0);
  const disabled = pending || hard.length > 0 || !confirmed || (soft.length > 0 && !override);

  const merge = () => {
    setError(null);
    start(async () => {
      const result = await mergePullAction(project.id, { repositoryId: detail.repository.id, number: detail.pull.number, method, sha: detail.pull.headSha }).catch((): { error: string; detail?: string } => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) setError(result.detail ? `${errorText(result.error)} — ${result.detail}` : errorText(result.error));
      else router.refresh();
    });
  };

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.merge.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.merge.help')}</HelpTip>
        </span>
      }
      icon="split"
      className="pull-merge"
    >
      <div className="stack" style={{ gap: 12 }}>
        {hard.length ? <Notice tone="crit">{t('delivery.pull.merge.blocked', { reasons: hard.map((blocker) => t(`delivery.pull.blocker.${blocker}` as MessageKey)).join(', ') })}</Notice> : null}
        {detail.blockers.includes('conflicts') ? (
          <div className="conflict-entry">
            <span className="small">{t('delivery.conflict.entryHint', { base: detail.pull.base })}</span>
            <ButtonLink href={`/p/${project.slug}/delivery/pull/${detail.repository.id}/${detail.pull.number}/conflicts`} small variant="primary" icon="split">
              {t('delivery.conflict.entry')}
            </ButtonLink>
          </div>
        ) : null}
        {deploys.length ? (
          <Notice tone="warn">{t('delivery.pull.merge.deploys', { base: detail.pull.base, servers: deploys.map((link) => link.name).join(', ') })}</Notice>
        ) : (
          <span className="xs muted">{t('delivery.pull.merge.noDeploys', { base: detail.pull.base })}</span>
        )}
        <div className="row wrap" style={{ gap: 10 }}>
          <label className="row small" style={{ gap: 6 }}>
            {t('delivery.pull.merge.method')}
            <SelectBox className="select select-sm" value={method} onChange={(event) => setMethod(event.target.value as MergeMethod)}>
              {MERGE_METHODS.map((value) => (
                <option key={value} value={value}>
                  {t(`delivery.pull.method.${value}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </label>
          <span className="xs muted">{t(`delivery.pull.method.${method}.hint` as MessageKey)}</span>
        </div>
        {soft.length && !hard.length ? (
          <label className="row small warn-text" style={{ gap: 6, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} />
            {t('delivery.pull.merge.override', { reasons: soft.map((blocker) => t(`delivery.pull.blocker.${blocker}` as MessageKey)).join(', ') })}
          </label>
        ) : null}
        <label className="row small" style={{ gap: 6, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={confirmed} disabled={hard.length > 0} onChange={(event) => setConfirmed(event.target.checked)} />
          {t('delivery.pull.merge.confirm', { number: detail.pull.number, base: detail.pull.base, sha: shortSha(detail.pull.headSha) })}
        </label>
        {error ? <Notice tone="crit">{error}</Notice> : null}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" disabled={disabled} onClick={merge}>
            <Icon name={pending ? 'refresh' : 'split'} size={14} className={pending ? 'spin' : undefined} />
            {t('delivery.pull.merge.button', { method: t(`delivery.pull.method.${method}` as MessageKey) })}
          </button>
        </div>
      </div>
    </Panel>
  );
}

function Trail({ project, detail, targets }: { project: { id: string; slug: string }; detail: PullDetail; targets: TargetView[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [deploying, setDeploying] = useState<TargetView | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const trail = detail.trail;
  const router = useRouter();
  const base = `/p/${project.slug}/delivery`;
  const reached = new Set(detail.links.filter((link) => link.files > 0).map((link) => link.linkId));
  const deployable = targets.filter((target) => target.workflow && reached.has(target.linkId));
  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.trail.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.trail.help')}</HelpTip>
        </span>
      }
      icon="rocket"
      actions={
        allowed('delivery.runs.start') && deployable.length ? (
          <span className="row wrap" style={{ gap: 6 }}>
            {deployable.map((target) => (
              <button key={target.linkId} type="button" className="btn btn-sm" onClick={() => setDeploying(target)}>
                <Icon name="rocket" size={14} />
                {t('delivery.pull.trail.deploy', { server: target.resource.name })}
              </button>
            ))}
          </span>
        ) : undefined
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <span className="xs muted">
          {t('delivery.pull.trail.merged', { time: detail.pull.mergedAt ? format.dateTime(detail.pull.mergedAt) : '—', sha: shortSha(detail.pull.mergeCommitSha) || '—' })}
        </span>
        {sent ? <Notice tone="ok">{sent}</Notice> : null}
        {trail && trail.runs.length ? (
          <ul className="delivery-list">
            {trail.runs.map((run) => (
              <li key={run.id} className="delivery-list-row">
                <StateChip state={run.state} />
                <Link href={`${base}?run=${run.id}`} className="small">
                  <b>{run.workflow}</b> <span className="faint">#{run.number}</span>
                </Link>
                <span className="xs muted">{run.at ? t('delivery.ago', { time: format.ago(run.at) }) : ''}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">{t('delivery.pull.trail.noRuns')}</p>
        )}
        {trail && trail.deploys.length ? (
          <div className="stack" style={{ gap: 8 }}>
            <b className="small">{t('delivery.pull.trail.deploys')}</b>
            <ul className="delivery-list">
              {trail.deploys.map((deploy) => (
                <li key={deploy.id} className="pull-trail-deploy">
                  <div className="delivery-list-row">
                    <CheckChip status={deploy.check ? deploy.check.status : 'pending'} />
                    <b className="small">{deploy.resource ?? '—'}</b>
                    <span className="xs muted" title={format.dateTime(deploy.at)}>
                      {t('delivery.ago', { time: format.ago(deploy.at) })}
                    </span>
                    {deploy.check?.results.length ? (
                      <button type="button" className="link-btn xs" onClick={() => setOpen(open === deploy.id ? null : deploy.id)}>
                        {open === deploy.id ? t('delivery.pull.trail.hide') : t('delivery.pull.trail.show')}
                      </button>
                    ) : null}
                  </div>
                  {open === deploy.id && deploy.check ? <ResultsTable results={deploy.check.results} /> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {deploying ? (
        <DeployDialog
          project={project}
          target={deploying}
          onClose={() => setDeploying(null)}
          onSent={(result) => {
            setDeploying(null);
            if (result.runId) router.push(`${base}?run=${result.runId}`);
            else setSent(t('delivery.deploy.sent', { resource: deploying.resource.name, ref: result.ref }));
          }}
        />
      ) : null}
    </Panel>
  );
}

type PullTab = 'overview' | 'files' | 'review';
const PULL_TABS: readonly PullTab[] = ['overview', 'files', 'review'];
const TAB_ICON: Record<PullTab, IconName> = { overview: 'overview', files: 'code', review: 'assistant' };

function tabOf(value: string | null): PullTab {
  return value && (PULL_TABS as readonly string[]).includes(value) ? (value as PullTab) : 'overview';
}

export function PullDetailView({
  project,
  detail,
  targets,
}: {
  project: { id: string; slug: string };
  detail: PullDetail;
  targets: TargetView[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const params = useSearchParams();
  const [tab, setTabState] = useState<PullTab>(() => tabOf(params.get('view')));
  const [review, setReview] = usePendingReview(detail.repository.id, detail.pull.number);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const files = useRef<FilesHandle>(null);
  const pull = detail.pull;
  const open = pull.state === 'open' || pull.state === 'draft';
  const canReview = allowed('delivery.pulls.review') && open;
  const base = `/p/${project.slug}/delivery`;
  const latest = detail.codeReviews.find((item) => item.status === 'SUCCEEDED') ?? null;
  const problems = useMemo(() => problemMarkers(latest), [latest]);
  const unresolved = detail.threads.filter((thread) => !thread.resolved).length;
  const freshReview = latest && !latest.stale ? latest.review : null;

  const setTab = (next: PullTab) => {
    setTabState(next);
    const url = new URL(window.location.href);
    if (next === 'overview') url.searchParams.delete('view');
    else url.searchParams.set('view', next);
    showAddress(url);
  };

  const jump = (target: LineTarget) => {
    setTab('files');
    files.current?.jump(target);
  };

  const applyDraft = (impact: ImpactResult) => {
    setReview((current) => ({
      ...current,
      event: VERDICT_EVENT[impact.review.verdict],
      body: impact.review.body,
      drafted: true,
      sha: current.sha ?? pull.headSha,
      comments: [
        ...current.comments.filter((comment) => comment.source !== 'impact'),
        ...impact.review.comments.map((comment) => ({ id: newCommentId(), path: comment.path, line: comment.line, side: 'RIGHT' as const, startLine: null, startSide: null, body: comment.body, source: 'impact' })),
      ],
    }));
    setSubmitting(true);
  };

  return (
    <div className="stack-lg pr-page">
      <Panel className="pull-head">
        <div className="stack" style={{ gap: 10 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <PullStateChip state={pull.state} />
            <span className="small mono">
              <span className="delivery-branch">{pull.head}</span>
              <span className="faint"> → </span>
              <span className="delivery-branch">{pull.base}</span>
            </span>
            <span className="xs muted">
              {t('delivery.pull.meta', { author: pull.author ?? '—', commits: pull.commits, files: pull.changedFiles })}
              {pull.updatedAt ? ` · ${t('delivery.pull.updated', { time: format.ago(pull.updatedAt) })}` : ''}
            </span>
            <span className="xs mono">
              <span className="ok-text">+{format.number(pull.additions)}</span> <span className="error-text">−{format.number(pull.deletions)}</span>
            </span>
          </div>
          {pull.labels.length ? (
            <div className="row wrap" style={{ gap: 4 }}>
              {pull.labels.map((label) => (
                <span key={label} className="delivery-label">
                  {label}
                </span>
              ))}
            </div>
          ) : null}
          <div className="row wrap" style={{ gap: 8 }}>
            <Link href={`${base}?tab=pulls`} className="btn btn-sm btn-ghost">
              <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
              {t('delivery.pull.back')}
            </Link>
            {pull.url ? (
              <a href={pull.url} target="_blank" rel="noreferrer" className="btn btn-sm">
                <Icon name="external" size={14} />
                {t('delivery.pull.openOnGitHub')}
              </a>
            ) : null}
            <span className="xs faint mono">
              {detail.repository.fullName} · {shortSha(pull.headSha)}
            </span>
          </div>
        </div>
      </Panel>

      <div className="pr-tabs" role="tablist" aria-label={t('delivery.pr.tab.aria')}>
        {PULL_TABS.map((key) => (
          <button key={key} type="button" role="tab" id={`pr-tab-${key}`} aria-selected={tab === key} aria-controls={`pr-panel-${key}`} className={cn('pr-tab', tab === key && 'is-on')} onClick={() => setTab(key)}>
            <Icon name={TAB_ICON[key]} size={14} />
            <span>{t(`delivery.pr.tab.${key}` as MessageKey)}</span>
            {key === 'files' ? <span className="pr-tab-count">{detail.files.length}</span> : null}
            {key === 'files' && unresolved ? (
              <span className="pr-tab-count is-info" title={t('delivery.pr.file.comments', { count: unresolved })}>
                <Icon name="message" size={10} />
                {unresolved}
              </span>
            ) : null}
            {key === 'review' && freshReview ? (
              freshReview.problems.length ? (
                <span className="pr-tab-count is-crit" title={t('delivery.pr.code.problems', { count: freshReview.problems.length })}>
                  {freshReview.problems.length}
                </span>
              ) : (
                <Icon name="check" size={12} className="ok-text" />
              )
            ) : null}
          </button>
        ))}
        {canReview ? (
          <button type="button" className="btn btn-sm btn-primary pr-tabs-review" onClick={() => setSubmitting(true)}>
            <Icon name="send" size={13} />
            {t('delivery.pr.bar.review')}
            {review.comments.length ? <span className="pr-tab-count">{review.comments.length}</span> : null}
          </button>
        ) : null}
      </div>

      {sent ? (
        <Notice tone="ok">
          <span className="row wrap" style={{ gap: 8, justifyContent: 'space-between' }}>
            {sent}
            <button type="button" className="link-btn xs" onClick={() => setSent(null)}>
              {t('common.close')}
            </button>
          </span>
        </Notice>
      ) : null}

      <div className="pr-panel" id="pr-panel-overview" role="tabpanel" aria-labelledby="pr-tab-overview" hidden={tab !== 'overview'}>
        <div className="stack-lg">
          <div className="grid cols-2 pull-top">
            <Readiness detail={detail} />
            <Landing detail={detail} base={base} />
          </div>
          <PullImpactPanel
            project={project}
            repositoryId={detail.repository.id}
            number={pull.number}
            headSha={pull.headSha}
            analyses={detail.analyses}
            links={detail.links}
            canDraft={canReview}
            onUseDraft={applyDraft}
          />
          {allowed('delivery.pulls.merge') && pull.state !== 'merged' && pull.state !== 'closed' ? <Merge project={project} detail={detail} /> : null}
          {pull.state === 'merged' ? <Trail project={project} detail={detail} targets={targets} /> : null}
          <Conversation project={project} detail={detail} canComment={allowed('delivery.pulls.review')} onJump={jump} />
        </div>
      </div>

      <div className="pr-panel" id="pr-panel-files" role="tabpanel" aria-labelledby="pr-tab-files" hidden={tab !== 'files'}>
        <FilesView project={project} detail={detail} canComment={canReview} review={review} setReview={setReview} problems={problems} active={tab === 'files'} handle={files} />
      </div>

      <div className="pr-panel" id="pr-panel-review" role="tabpanel" aria-labelledby="pr-tab-review" hidden={tab !== 'review'}>
        <CodeReviewPanel
          project={project}
          repositoryId={detail.repository.id}
          number={pull.number}
          headSha={pull.headSha}
          reviews={detail.codeReviews}
          canDraft={canReview}
          review={review}
          setReview={setReview}
          onJump={jump}
          onFinish={() => setSubmitting(true)}
        />
      </div>

      {canReview && !isEmptyReview(review) ? <ReviewBar review={review} onFinish={() => setSubmitting(true)} /> : null}
      {canReview ? (
        <ReviewDialog
          project={project}
          detail={detail}
          review={review}
          setReview={setReview}
          open={submitting}
          onClose={() => setSubmitting(false)}
          onJump={jump}
          onSent={(message) => {
            setSubmitting(false);
            setSent(message);
          }}
        />
      ) : null}
    </div>
  );
}
