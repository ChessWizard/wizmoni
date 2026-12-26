'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { DeployView } from '@/core/deploys/model';
import { shortImage } from '@/core/deploys/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { useConsoleOrigin } from '@/shared/lib/origin';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { addDeployAction, deleteDeployAction, loadDeploysAction } from '../actions';

export function DeployChange({ deploy }: { deploy: DeployView }) {
  const t = useTranslator();
  return (
    <div className="stack" style={{ gap: 2 }}>
      {deploy.version ? (
        <span className="small">
          <b>{deploy.version}</b>
        </span>
      ) : null}
      {deploy.revision ? (
        <span className="xs mono">
          {deploy.previousRevision ? (
            <>
              <span className="faint">{deploy.previousRevision}</span> → {deploy.revision}
            </>
          ) : (
            deploy.revision
          )}
        </span>
      ) : null}
      {deploy.image ? (
        <span className="xs mono" title={deploy.image}>
          {deploy.previousImage && deploy.previousImage !== deploy.image ? (
            <>
              <span className="faint">{shortImage(deploy.previousImage)}</span> → {shortImage(deploy.image)}
            </>
          ) : (
            shortImage(deploy.image)
          )}
        </span>
      ) : null}
      {deploy.description ? <span className="xs muted">{deploy.description}</span> : null}
      {deploy.link ? (
        <a className="xs" href={deploy.link} target="_blank" rel="noreferrer">
          {t('deploy.openLink')}
        </a>
      ) : null}
    </div>
  );
}

function AddDeploy({ project, resources, onClose }: { project: { id: string }; resources: { id: string; name: string }[]; onClose: () => void }) {
  const t = useTranslator();
  const [resourceId, setResourceId] = useState('');
  const [version, setVersion] = useState('');
  const [description, setDescription] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const result = await addDeployAction(project.id, { resourceId: resourceId || null, version, description, link });
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('deploy.add')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('deploy.addLede')}</p>
        <div className="field">
          <label className="label" htmlFor="deploy-resource">
            {t('deploy.field.resource')}
          </label>
          <SelectBox id="deploy-resource" className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
            <option value="">{t('deploy.field.wholeProject')}</option>
            {resources.map((resource) => (
              <option key={resource.id} value={resource.id}>
                {resource.name}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label className="label" htmlFor="deploy-version">
            {t('deploy.field.version')}
          </label>
          <input id="deploy-version" className="input mono" value={version} onChange={(event) => setVersion(event.target.value)} maxLength={200} placeholder="v1.42.0" />
        </div>
        <div className="field">
          <label className="label" htmlFor="deploy-description">
            {t('deploy.field.description')}
          </label>
          <textarea id="deploy-description" className="input" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} placeholder={t('deploy.field.descriptionPlaceholder')} />
        </div>
        <div className="field">
          <label className="label" htmlFor="deploy-link">
            {t('deploy.field.link')}
          </label>
          <input id="deploy-link" className="input mono" value={link} onChange={(event) => setLink(event.target.value)} maxLength={1000} placeholder="https://github.com/org/repo/releases/tag/v1.42.0" />
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

export function DeploysView({
  project,
  initial,
  resources,
  graceMin,
  endpoint,
}: {
  project: { id: string; slug: string };
  initial: { items: DeployView[]; next: string | null };
  resources: { id: string; name: string }[];
  graceMin: number;
  endpoint: string | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const origin = useConsoleOrigin(endpoint);
  const [filter, setFilter] = useState('');
  const [pages, setPages] = useState<{ key: string; items: DeployView[]; next: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, start] = useTransition();
  const current = pages && pages.key === filter ? pages : filter ? null : { key: '', items: initial.items, next: initial.next };
  const items = current?.items ?? [];
  const load = (resourceId: string, cursor: string | null) =>
    start(async () => {
      const page = await loadDeploysAction(project.id, cursor, resourceId || null);
      setPages((before) => ({ key: resourceId, items: cursor && before && before.key === resourceId ? [...before.items, ...page.items] : page.items, next: page.next }));
    });
  const pick = (resourceId: string) => {
    setFilter(resourceId);
    if (resourceId || pages) load(resourceId, null);
  };
  const url = `${endpoint ?? `${origin}/api/ingest/deploys`}`;
  const example = [
    `curl -fsS -X POST '${url}' \\`,
    `  -H "Authorization: Bearer $WIZMONI_INGEST_TOKEN" \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -d '{"resource": "${resources[0]?.name ?? 'orders-api'}", "version": "'"$GIT_TAG"'", "revision": "'"$GIT_SHA"'", "description": "Release '"$GIT_TAG"'", "link": "'"$CI_PIPELINE_URL"'", "author": "'"$GIT_AUTHOR"'"}'`,
  ].join('\n');
  return (
    <div className="stack">
      <Panel
        title={t('deploy.title')}
        icon="rocket"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <SelectBox className="select" style={{ width: 200 }} value={filter} onChange={(event) => pick(event.target.value)} aria-label={t('deploy.field.resource')}>
              <option value="">{t('deploy.allResources')}</option>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
            {allowed('reliability.deploys.add') ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
                <Icon name="plus" size={14} />
                {t('deploy.add')}
              </button>
            ) : null}
          </div>
        }
      >
        <p className="small muted">{t('deploy.lede', { minutes: graceMin })}</p>
        {!items.length && !pending ? (
          <Empty title={t('deploy.empty')} body={t('deploy.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('deploy.when')}</th>
                  <th>{t('deploy.field.resource')}</th>
                  <th>{t('deploy.change')}</th>
                  <th>{t('deploy.source')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((deploy) => (
                  <tr key={deploy.id}>
                    <td className="small">
                      {format.dateTime(deploy.at)}
                      <div className="xs faint">{format.ago(deploy.at)}</div>
                    </td>
                    <td className="small">{deploy.resourceId ? <Link href={`/p/${project.slug}/resources/${deploy.resourceId}`}>{deploy.resourceName}</Link> : <span className="faint">{t('deploy.field.wholeProject')}</span>}</td>
                    <td>
                      <DeployChange deploy={deploy} />
                    </td>
                    <td className="small">
                      <Chip tone={deploy.source === 'platform' ? 'muted' : 'accent'}>{t(`deploy.source.${deploy.source}` as MessageKey)}</Chip>
                      {deploy.author ? <div className="xs faint">{deploy.author}</div> : null}
                    </td>
                    <td>
                      {allowed('reliability.deploys.delete') ? (
                        <ConfirmButton
                          label={t('common.delete')}
                          icon="trash"
                          small
                          variant="ghost"
                          title={t('deploy.deleteTitle')}
                          body={t('deploy.deleteBody')}
                          confirmLabel={t('common.delete')}
                          onConfirm={async () => {
                            const result = await deleteDeployAction(project.id, deploy.id);
                            if ('ok' in result) setPages((before) => (before ? { ...before, items: before.items.filter((item) => item.id !== deploy.id) } : before));
                            return result;
                          }}
                        />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {current?.next ? (
          <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => load(filter, current.next)}>
            {t('deploy.more')}
          </button>
        ) : null}
      </Panel>
      <Panel title={t('deploy.ciTitle')} icon="code">
        <p className="small muted">{t('deploy.ciLede')}</p>
        <div className="cmd">
          <pre className="code">{example}</pre>
          <CopyButton text={example} />
        </div>
        <ul className="small muted">
          <li>{t('deploy.ciFields')}</li>
          <li>{t('deploy.ciToken')}</li>
          <li>{t('deploy.ciPlatform')}</li>
        </ul>
        <Link className="btn btn-sm" href={`/p/${project.slug}/settings?tab=ingest`}>
          <Icon name="key" size={13} />
          {t('deploy.manageTokens')}
        </Link>
      </Panel>
      {adding ? <AddDeploy project={project} resources={resources} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
