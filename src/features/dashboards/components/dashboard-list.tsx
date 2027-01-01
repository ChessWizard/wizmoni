'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { DashboardRange, WidgetKind } from '@/core/dashboards/model';
import type { PlannedBoard } from '@/core/dashboards/plan-changes';
import { applyChanges } from '@/core/dashboards/plan-changes';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { saidText } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, PageHead, Panel } from '@/shared/ui/primitives';
import { createDashboardAction, deleteDashboardAction, duplicateDashboardAction, planDashboardAction } from '../actions';
import type { PlanFailure } from './board-planner';
import { PlanFailureNotice, PlanPrompt, PlanThinking } from './board-planner';
import { KIND_ICON } from './kind-gallery';
import { settled } from '@/features/assistant/deferred';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';

export interface DashboardCard {
  id: string;
  name: string;
  description: string | null;
  widgets: number;
  kinds: string[];
  range: DashboardRange;
  createdById: string | null;
  createdBy: string | null;
  updatedAt: number;
}

function CreateDialog({ projectId, slug, onClose }: { projectId: string; slug: string; onClose: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [origin, setOrigin] = useState<'starter' | 'blank' | 'claude'>('starter');
  const [prompt, setPrompt] = useState('');
  const attachments = useAttachments('dashboard', projectId);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<PlanFailure | null>(null);
  const [kept, setKept] = useState<{ asked: string; plan: PlannedBoard } | null>(null);
  const [pending, start] = useTransition();
  const ready = origin === 'claude' ? !attachments.busy && Boolean(prompt.trim()) : Boolean(name.trim());
  const create = () => {
    if (pending || !ready) return;
    start(async () => {
      setError(null);
      setFailure(null);
      if (origin === 'claude') {
        const asked = JSON.stringify([prompt, attachments.ids]);
        let plan = kept?.asked === asked ? kept.plan : null;
        if (!plan) {
          const planned = await settled(await planDashboardAction(projectId, { prompt, files: attachments.ids }));
          if ('error' in planned) {
            setError(planned.error);
            setFailure(planned);
            return;
          }
          plan = planned.plan;
          setKept({ asked, plan });
        }
        const own = name.trim();
        const made = await createDashboardAction(projectId, { name: own || plan.name || prompt.trim().slice(0, 80), description: (description.trim() || plan.summary).slice(0, 300) || null, range: plan.range ?? '6h', widgets: applyChanges([], plan.changes).widgets }, false, !own);
        if ('error' in made) {
          setError(made.error);
          return;
        }
        router.push(`/p/${slug}/dashboards/${made.id}?edit=1`);
        return;
      }
      const result = await createDashboardAction(projectId, { name, description: description || null, range: '6h', widgets: [] }, origin === 'starter');
      if ('error' in result) {
        setError(result.error);
        return;
      }
      router.push(`/p/${slug}/dashboards/${result.id}${origin === 'starter' ? '' : '?edit=1'}`);
    });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboards.new')}
      size={origin === 'claude' ? 'lg' : undefined}
      footer={
        <div className="row">
          {error && !failure?.dropped ? <span className="error-text grow">{saidText(t, error)}</span> : <span className="grow" />}
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !ready} onClick={create}>
            {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name={origin === 'claude' ? 'assistant' : 'plus'} size={16} />}
            {origin === 'claude' ? t('dashboards.start.claudeCreate') : t('dashboards.create')}
          </button>
        </div>
      }
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <div className="field">
          <label htmlFor="new-dash-name">{t('dashboards.field.name')}</label>
          <input id="new-dash-name" className="input" value={name} maxLength={80} autoFocus onChange={(event) => setName(event.target.value)} placeholder={origin === 'claude' ? t('dashboards.start.claudeName') : t('dashboards.field.namePlaceholder')} />
        </div>
        <div className="field">
          <label htmlFor="new-dash-description">{t('dashboards.field.description')}</label>
          <input id="new-dash-description" className="input" value={description} maxLength={300} onChange={(event) => setDescription(event.target.value)} />
        </div>
        <div className="field">
          <label>{t('dashboards.field.start')}</label>
          <label className="check">
            <input type="radio" name="dash-start" checked={origin === 'starter'} onChange={() => setOrigin('starter')} />
            <span>
              <b>{t('dashboards.start.starter')}</b> <span className="xs faint">{t('dashboards.start.starterHint')}</span>
            </span>
          </label>
          <label className="check">
            <input type="radio" name="dash-start" checked={origin === 'blank'} onChange={() => setOrigin('blank')} />
            <span>
              <b>{t('dashboards.start.blank')}</b> <span className="xs faint">{t('dashboards.start.blankHint')}</span>
            </span>
          </label>
          {allowed('dashboards.edit.claude') ? (
            <label className="check">
              <input type="radio" name="dash-start" checked={origin === 'claude'} onChange={() => setOrigin('claude')} />
              <span>
                <b>{t('dashboards.start.claude')}</b> <span className="xs faint">{t('dashboards.start.claudeHint')}</span>
              </span>
            </label>
          ) : null}
        </div>
        {origin === 'claude' ? (
          <>
            <PlanPrompt id="new-dash-prompt" value={prompt} onChange={setPrompt} onSubmit={create} />
            <AttachField attachments={attachments} disabled={pending} hint={t('dashboards.plan.files')} />
          </>
        ) : null}
        {pending && origin === 'claude' ? <PlanThinking /> : failure && origin === 'claude' ? <PlanFailureNotice failure={failure} /> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function DashboardList({
  project,
  dashboards,
  me,
  canCreate,
  canChangeOthers,
  openNew,
}: {
  project: { id: string; slug: string; name: string };
  dashboards: DashboardCard[];
  me: string;
  canCreate: boolean;
  canChangeOthers: boolean;
  openNew: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [creating, setCreating] = useState(openNew && canCreate);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.section.observe')}
        title={t('dashboards.title')}
        lede={t('dashboards.lede')}
        actions={
          canCreate ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} />
              {t('dashboards.new')}
            </button>
          ) : null
        }
      />
      {error ? <div className="notice crit">{saidText(t, error)}</div> : null}
      {dashboards.length ? (
        <div className="dash-cards">
          {dashboards.map((dashboard) => {
            const mayChange = canCreate && (dashboard.createdById === me || canChangeOthers);
            return (
              <article key={dashboard.id} className="panel dash-card">
                <Link href={`/p/${project.slug}/dashboards/${dashboard.id}`} className="dash-card-main">
                  <div className="row">
                    <Icon name="grid" size={18} />
                    <b className="trunc grow">{dashboard.name}</b>
                    <Chip>{dashboard.range}</Chip>
                  </div>
                  {dashboard.description ? <p className="small muted clamp-2">{dashboard.description}</p> : null}
                  <div className="row wrap" style={{ gap: 6 }}>
                    {dashboard.kinds.map((kind) => (
                      <span key={kind} className="dash-kind" title={t(`dashboards.kind.${kind}` as MessageKey)}>
                        <Icon name={KIND_ICON[kind as WidgetKind] ?? 'grid'} size={13} />
                      </span>
                    ))}
                    <span className="xs faint">{t('dashboards.widgetsCount', { count: dashboard.widgets })}</span>
                  </div>
                  <span className="xs faint">{dashboard.createdBy ? t('dashboards.byline', { name: dashboard.createdBy, ago: format.ago(dashboard.updatedAt) }) : t('dashboards.updated', { ago: format.ago(dashboard.updatedAt) })}</span>
                </Link>
                {canCreate ? (
                  <div className="row dash-card-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const result = await duplicateDashboardAction(project.id, dashboard.id);
                          if ('error' in result) setError(result.error);
                          else router.push(`/p/${project.slug}/dashboards/${result.id}`);
                        })
                      }
                    >
                      <Icon name="copy" size={14} />
                      {t('dashboards.duplicate')}
                    </button>
                    {mayChange ? (
                      <ConfirmButton
                        small
                        variant="ghost"
                        icon="trash"
                        label={t('common.delete')}
                        title={t('dashboards.deleteTitle', { name: dashboard.name })}
                        body={t('dashboards.deleteBody')}
                        confirmLabel={t('common.delete')}
                        onConfirm={async () => {
                          const result = await deleteDashboardAction(project.id, dashboard.id);
                          if ('error' in result) setError(result.error);
                          else router.refresh();
                        }}
                      />
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <Panel>
          <Empty
            title={t('dashboards.none')}
            body={canCreate ? t('dashboards.noneBody') : t('dashboards.noneReadOnly')}
            action={
              canCreate ? (
                <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                  <Icon name="plus" size={16} />
                  {t('dashboards.new')}
                </button>
              ) : undefined
            }
          />
        </Panel>
      )}
      {creating ? <CreateDialog projectId={project.id} slug={project.slug} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
