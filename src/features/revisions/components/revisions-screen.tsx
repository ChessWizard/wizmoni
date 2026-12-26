'use client';

import { useRouter } from 'next/navigation';
import { Fragment, useMemo, useState, useTransition } from 'react';
import type { SplitEntry } from '@/core/revisions/split';
import { checkSplit } from '@/core/revisions/split';
import type { RevisionsView } from '@/services/revisions/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { rolloutAction, setTrafficAction } from '../actions';
import { DeployPanel, RevisionDetail } from './revision-deploy';
import { CURRENT_TEMPLATE } from '@/core/revisions/template';
import { useAllowed } from '@/features/access/components/access-provider';

/**
 * What a service has deployed and where its traffic goes. Cloud Run revisions get a split
 * editor (checked by Cloud Run first, then applied); Kubernetes workloads get their rollout
 * history with restart, pause, resume and roll back, each checked by the API server first.
 */
type Result = { ok: true; dryRun: boolean } | { error: string };

function useOutcome() {
  const t = useTranslator();
  return (result: Result): void => {
    if ('error' in result) throw new Error(/^revisions\.[a-zA-Z.]+$/.test(result.error) ? t(result.error as MessageKey) : result.error);
  };
}

function SplitEditor({ resourceId, view }: { resourceId: string; view: RevisionsView }) {
  const t = useTranslator();
  const router = useRouter();
  const outcome = useOutcome();
  const initial = useMemo(() => {
    const shares: Record<string, number> = {};
    for (const row of view.rows) if ((row.sharePct ?? 0) > 0) shares[row.name] = row.sharePct ?? 0;
    return shares;
  }, [view.rows]);
  const [shares, setShares] = useState<Record<string, number>>(initial);
  const [checked, setChecked] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ready = view.rows.filter((row) => row.ready !== false).slice(0, 12);
  const split: SplitEntry[] = Object.entries(shares)
    .filter(([, percent]) => percent > 0)
    .map(([revision, percent]) => ({ revision, percent }));
  const total = split.reduce((sum, entry) => sum + entry.percent, 0);
  const invalid = checkSplit(split);
  return (
    <Panel title={t(view.kind === 'workerPool' ? 'revisions.split.titlePool' : 'revisions.split.title')} icon="split">
      <div className="stack">
        <p className="muted small">{t(view.kind === 'workerPool' ? 'revisions.split.aboutPool' : 'revisions.split.about')}</p>
        <div className="split-editor">
          {ready.map((row) => (
            <label key={row.name} className="split-row">
              <span className="mono xs">{row.name}</span>
              {row.current ? <Chip tone="info">{t('revisions.latest')}</Chip> : <span />}
              <input
                className="input input-sm num"
                type="number"
                min={0}
                max={100}
                value={shares[row.name] ?? 0}
                onChange={(event) => {
                  setChecked(null);
                  setShares({ ...shares, [row.name]: Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0))) });
                }}
              />
              <Meter ratio={(shares[row.name] ?? 0) / 100} tone="accent" />
            </label>
          ))}
        </div>
        <div className="row wrap">
          <Chip tone={total === 100 ? 'ok' : 'warn'}>{t('revisions.split.total', { total })}</Chip>
          {invalid ? <span className="error-text xs">{t(invalid)}</span> : null}
          {checked ? <span className="ok-text xs">{checked}</span> : null}
        </div>
        <div className="row wrap">
          <button
            type="button"
            className="btn"
            disabled={Boolean(invalid) || pending}
            onClick={() =>
              start(async () => {
                setChecked(null);
                const result = await setTrafficAction(resourceId, split, true);
                setChecked('error' in result ? null : t('revisions.dryRunOk'));
                if ('error' in result) setChecked(/^revisions\./.test(result.error) ? t(result.error as MessageKey) : result.error);
              })
            }
          >
            <Icon name="check" size={14} />
            {t('revisions.check')}
          </button>
          <ConfirmButton
            variant="primary"
            icon="split"
            disabled={Boolean(invalid)}
            label={t('revisions.split.apply')}
            title={t('revisions.split.confirmTitle')}
            body={t('revisions.split.confirmBody', { split: split.map((entry) => `${entry.revision} ${entry.percent}%`).join(', ') })}
            confirmLabel={t('revisions.split.apply')}
            onConfirm={async () => {
              outcome(await setTrafficAction(resourceId, split, true));
              outcome(await setTrafficAction(resourceId, split, false));
              router.refresh();
            }}
          />
        </div>
      </div>
    </Panel>
  );
}

export function RevisionsScreen({ slug, resource, view }: { slug: string; resource: { id: string; name: string }; view: RevisionsView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const outcome = useOutcome();
  const rollout = async (action: 'restart' | 'pause' | 'resume' | 'undo', revision: string | null = null) => {
    outcome(await rolloutAction(resource.id, action, revision, true));
    outcome(await rolloutAction(resource.id, action, revision, false));
    router.refresh();
  };
  const isRun = view.platform === 'cloud_run';
  const [open, setOpen] = useState<string | null>(null);
  const [source, setSource] = useState<string>(CURRENT_TEMPLATE);
  const redeploy = (revision: string) => {
    setSource(revision);
    document.getElementById('revision-deploy')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />}
        title={resource.name}
        lede={t(isRun ? 'revisions.lede.cloudRun' : 'revisions.lede.kubernetes')}
        actions={
          allowed('resources.revisions.change') && !isRun ? (
            <>
              <ConfirmButton icon="refresh" label={t('revisions.restart')} title={t('revisions.restart')} body={t('revisions.restartBody')} confirmLabel={t('revisions.restart')} onConfirm={() => rollout('restart')} />
              {view.kind === 'deployment' ? (
                view.paused ? (
                  <ConfirmButton icon="play" label={t('revisions.resume')} title={t('revisions.resume')} body={t('revisions.resumeBody')} confirmLabel={t('revisions.resume')} onConfirm={() => rollout('resume')} />
                ) : (
                  <ConfirmButton icon="stop" label={t('revisions.pause')} title={t('revisions.pause')} body={t('revisions.pauseBody')} confirmLabel={t('revisions.pause')} onConfirm={() => rollout('pause')} />
                )
              ) : null}
            </>
          ) : null
        }
      />
      {view.error ? <Notice tone="crit">{view.error}</Notice> : null}
      {view.paused ? <Notice tone="warn">{t('revisions.paused')}</Notice> : null}
      <Notice>{t('revisions.dryRunNote')}</Notice>
      <Panel title={t('revisions.history')} icon="layers">
        {view.rows.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('revisions.col.revision')}</th>
                  <th>{t('revisions.col.created')}</th>
                  {isRun ? <th style={{ width: 180 }}>{t(view.kind === 'workerPool' ? 'revisions.col.instances' : 'revisions.col.traffic')}</th> : null}
                  <th>{t('revisions.col.ready')}</th>
                  <th>{t('revisions.col.image')}</th>
                  <th>{t('revisions.col.detail')}</th>
                  {allowed('resources.revisions.change') || isRun ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <Fragment key={row.name}>
                  <tr>
                    <td className="mono xs">
                      <span className="row">
                        {row.name}
                        {row.current ? <Chip tone="info">{t(isRun ? 'revisions.latest' : 'revisions.current')}</Chip> : null}
                        {(isRun ? row.tags : []).map((tag) => (
                          <Chip key={tag}>{tag}</Chip>
                        ))}
                      </span>
                    </td>
                    <td className="xs">{row.created ? format.dateTime(row.created) : '—'}</td>
                    {isRun ? (
                      <td>
                        <span className="row">
                          <Meter ratio={(row.sharePct ?? 0) / 100} tone="accent" />
                          <span className="num xs">{row.sharePct ?? 0}%</span>
                        </span>
                      </td>
                    ) : null}
                    <td>{row.ready === null ? '—' : row.ready ? <Chip tone="ok">{t('revisions.ready')}</Chip> : <Chip tone="crit">{t('revisions.notReady')}</Chip>}</td>
                    <td className="mono xs explorer-cell" title={row.image}>
                      {row.image || '—'}
                    </td>
                    <td className="xs">{row.detail || '—'}</td>
                    {allowed('resources.revisions.change') || isRun ? (
                      <td>
                        <span className="row">
                        {isRun && row.config ? (
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(open === row.name ? null : row.name)} aria-expanded={open === row.name}>
                            <Icon name={open === row.name ? 'chevron' : 'down'} size={14} />
                            {t('revisions.details')}
                          </button>
                        ) : null}
                        {allowed('resources.revisions.change') && isRun && row.ready !== false && (row.sharePct ?? 0) < 100 ? (
                          <ConfirmButton
                            small
                            icon="split"
                            label={t('revisions.sendAll')}
                            title={t('revisions.sendAll')}
                            body={t('revisions.sendAllBody', { revision: row.name })}
                            confirmLabel={t('revisions.sendAll')}
                            onConfirm={async () => {
                              outcome(await setTrafficAction(resource.id, [{ revision: row.name, percent: 100 }], true));
                              outcome(await setTrafficAction(resource.id, [{ revision: row.name, percent: 100 }], false));
                              router.refresh();
                            }}
                          />
                        ) : null}
                        {allowed('resources.revisions.change') && !isRun && view.kind === 'deployment' && !row.current ? (
                          <ConfirmButton small icon="refresh" label={t('revisions.rollback')} title={t('revisions.rollback')} body={t('revisions.rollbackBody', { revision: row.name })} confirmLabel={t('revisions.rollback')} onConfirm={() => rollout('undo', row.name)} />
                        ) : null}
                        </span>
                      </td>
                    ) : null}
                  </tr>
                  {open === row.name ? (
                    <tr>
                      <td colSpan={allowed('resources.revisions.change') || isRun ? 7 : 6}>
                        <RevisionDetail resourceId={resource.id} row={row} view={view} onRedeploy={redeploy} />
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={t('revisions.empty')} />
        )}
      </Panel>
      {isRun && allowed('resources.revisions.change') && view.rows.length ? <SplitEditor resourceId={resource.id} view={view} /> : null}
      {isRun && allowed('resources.revisions.change') && !view.error ? (
        <div id="revision-deploy">
          <DeployPanel key={source} resourceId={resource.id} view={view} source={source} onSource={setSource} />
        </div>
      ) : null}
    </div>
  );
}
