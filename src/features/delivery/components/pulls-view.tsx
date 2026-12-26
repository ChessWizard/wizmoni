'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import type { PullState } from '@/core/delivery/pulls';
import { useAllowed } from '@/features/access/components/access-provider';
import type { PullFilter, PullListItem } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { ButtonLink, Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { useErrorText } from './delivery-parts';

const PULL_TONE: Record<PullState, Tone> = { open: 'ok', draft: 'muted', merged: 'accent', closed: 'crit' };
export const RISK_TONE: Record<string, Tone> = { low: 'ok', medium: 'warn', high: 'crit' };

export function PullStateChip({ state }: { state: PullState }) {
  const t = useTranslator();
  return (
    <Chip tone={PULL_TONE[state]}>
      <Icon name="split" size={12} />
      {t(`delivery.pull.state.${state}` as MessageKey)}
    </Chip>
  );
}

export function RiskChip({ risk, stale }: { risk: string | null; stale?: boolean }) {
  const t = useTranslator();
  if (!risk) return null;
  return (
    <Chip tone={stale ? 'muted' : (RISK_TONE[risk] ?? 'muted')} title={stale ? t('delivery.pull.impact.staleShort') : undefined}>
      <Icon name="assistant" size={12} />
      {t(`delivery.pull.risk.${risk}` as MessageKey)}
      {stale ? ' *' : ''}
    </Chip>
  );
}

export function PullsView({
  project,
  items,
  errors,
  state,
  page,
  more,
  repositories,
  repositoryId,
}: {
  project: { id: string; slug: string };
  items: PullListItem[];
  errors: { repository: string; error: string }[];
  state: PullFilter;
  page: number;
  more: boolean;
  repositories: { id: string; fullName: string }[];
  repositoryId: string | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const [pending, start] = useTransition();
  const base = `/p/${project.slug}/delivery`;
  const pullHref = (item: PullListItem) => `${base}/pull/${item.repository.id}/${item.number}`;
  const listHref = (next: { state?: PullFilter; page?: number; repo?: string | null }) => {
    const query = new URLSearchParams({ tab: 'pulls' });
    const nextState = next.state ?? state;
    const nextRepo = next.repo === undefined ? repositoryId : next.repo;
    if (nextState !== 'open') query.set('state', nextState);
    if (nextRepo) query.set('repo', nextRepo);
    if ((next.page ?? 1) > 1) query.set('page', String(next.page));
    return `${base}?${query.toString()}`;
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

  return (
    <div className="stack-lg">
      {errors.map((item) => (
        <Notice key={item.repository} tone="warn">
          {t('delivery.pulls.repoError', { repository: item.repository, error: errorText(item.error) })}
        </Notice>
      ))}
      <Panel
        title={
          <span className="row" style={{ gap: 6 }}>
            {t(`delivery.pulls.titleBy.${state}` as MessageKey, { count: items.length })}
            <HelpTip label={t('delivery.help.aria')}>{t('delivery.pulls.help')}</HelpTip>
          </span>
        }
        icon="split"
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <Segmented
              value={state}
              onChange={(value) => router.push(listHref({ state: value as PullFilter, page: 1 }))}
              options={(['open', 'merged', 'closed', 'all'] as const).map((value) => ({ value, label: t(`delivery.pulls.filter.${value}` as MessageKey) }))}
            />
            {repositories.length > 1 ? (
              <SelectBox
                className="select select-sm"
                value={repositoryId ?? ''}
                onChange={(event) => router.push(listHref({ repo: event.target.value || null, page: 1 }))}
                aria-label={t('delivery.field.repository')}
              >
                <option value="">{t('delivery.runs.allRepositories')}</option>
                {repositories.map((repository) => (
                  <option key={repository.id} value={repository.id}>
                    {repository.fullName}
                  </option>
                ))}
              </SelectBox>
            ) : null}
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(() => router.refresh())}>
              <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
              {t('delivery.pulls.refresh')}
            </button>
          </div>
        }
      >
        {items.length ? (
          <div className="table-wrap">
            <table className="table compact delivery-pulls">
              <thead>
                <tr>
                  <th>{t('delivery.pulls.pull')}</th>
                  <th>{t('delivery.pulls.branches')}</th>
                  <th>{t('delivery.pulls.deploysTo')}</th>
                  <th>{t('delivery.pulls.claude')}</th>
                  <th>{t('delivery.pulls.updated')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={`${item.repository.id}-${item.number}`} className="clickable" onClick={() => router.push(pullHref(item))}>
                    <td>
                      <div className="stack" style={{ gap: 3, minWidth: 0 }}>
                        <span className="row" style={{ gap: 6, minWidth: 0 }}>
                          {item.state !== 'open' ? <PullStateChip state={item.state} /> : null}
                          <Link href={pullHref(item)} className="delivery-title small" onClick={(event) => event.stopPropagation()}>
                            <b>{item.title}</b>
                          </Link>
                        </span>
                        <span className="xs muted">
                          {repositories.length > 1 ? `${item.repository.fullName} ` : ''}#{item.number}
                          {item.author ? ` · ${item.author}` : ''}
                          {item.reviewers.length ? ` · ${t('delivery.pulls.reviewers', { names: item.reviewers.join(', ') })}` : ''}
                        </span>
                        {item.labels.length ? (
                          <span className="row wrap" style={{ gap: 4 }}>
                            {item.labels.map((label) => (
                              <span key={label} className="delivery-label">
                                {label}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="xs mono">
                      <span className="delivery-branch">{item.head}</span>
                      <span className="faint"> → </span>
                      <span className="delivery-branch">{item.base}</span>
                    </td>
                    <td className="xs">{item.deploysTo.length ? item.deploysTo.map((target) => target.name).join(', ') : <span className="faint">{t('delivery.pulls.noDeploy')}</span>}</td>
                    <td>{item.analysis ? <RiskChip risk={item.analysis.risk} stale={item.analysis.stale} /> : <span className="xs faint">{t('delivery.pulls.notAnalyzed')}</span>}</td>
                    <td className="xs" title={item.updatedAt ? format.dateTime(item.updatedAt) : undefined}>
                      {item.mergedAt ? t('delivery.pulls.mergedAgo', { time: format.ago(item.mergedAt) }) : item.closedAt && item.state === 'closed' ? t('delivery.pulls.closedAgo', { time: format.ago(item.closedAt) }) : item.updatedAt ? t('delivery.ago', { time: format.ago(item.updatedAt) }) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="small muted">{t(`delivery.pulls.emptyBy.${state}` as MessageKey)}</p>
        )}
        {page > 1 || more ? (
          <div className="row spread" style={{ marginTop: 10 }}>
            {page > 1 ? <ButtonLink href={listHref({ page: page - 1 })} small>{t('delivery.pulls.newer')}</ButtonLink> : <span />}
            <span className="xs muted">{t('delivery.pulls.page', { page })}</span>
            {more ? <ButtonLink href={listHref({ page: page + 1 })} icon="chevron" small>{t('delivery.pulls.older')}</ButtonLink> : <span />}
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
