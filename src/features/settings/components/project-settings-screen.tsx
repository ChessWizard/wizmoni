'use client';

import { useState, useTransition } from 'react';
import type { ComponentProps } from 'react';
import type { RightsPlace } from '@/core/cloud/rights';
import { lookSourceOf } from '@/core/discovery/model';
import type { CloudId, Environment, Provider, ProviderId } from '@/core/providers/registry';
import { PROVIDERS, isCloudId, providerOfConnection } from '@/core/providers/registry';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { IconName } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, PageHead, Panel } from '@/shared/ui/primitives';
import { TechLogo } from '@/shared/ui/tech-logos';
import { deleteProjectAction } from '@/features/projects/actions';
import { ProjectForm } from '@/features/projects/components/project-form';
import type { FormResult } from '../actions';
import { deleteCredentialAction, testCredentialAction } from '../actions';
import type { ProjectTab } from '../project-tabs';
import { CloudRights } from './cloud-rights';
import { ConnectionForm } from './connection-forms';
import type { IncidentSettings } from '@/core/incidents/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import { IncidentSettingsForm } from '@/features/incidents/components/incident-settings-form';
import { FormResultLine } from './form-result';
import { IngestPanel } from './ingest-panel';
import type { StatusSettingsView, StatusSourcesView } from '@/features/status/components/status-settings';
import { StatusIncidentsPanel } from '@/features/status/components/status-incidents';
import { StatusPagePanel } from '@/features/status/components/status-settings';
import type { StatusBoard } from '@/services/status/incidents';
import { ClaudeProcessesPanel } from './claude-processes';
import { TabNav } from '@/shared/ui/tab-nav';

export interface CredentialRow {
  id: string;
  name: string;
  kind: string;
  label: string;
  project: string | null;
  createdAt: number;
  usedBy: number;
}

const TAB_ICON: Record<ProjectTab, IconName> = { general: 'layers', providers: 'key', incidents: 'incident', ingest: 'upload', status: 'globe', claude: 'assistant', danger: 'alert' };

function ConnectionCard({ credential, slug }: { credential: CredentialRow; slug: string }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const about = [credential.label, credential.project].filter(Boolean).join(' · ');
  return (
    <div className="action-card">
      <div className="row spread wrap">
        <span className="row" style={{ minWidth: 0 }}>
          <Icon name="key" size={14} />
          <b style={{ overflowWrap: 'anywhere' }}>{credential.name}</b>
          <Chip tone="accent">{t(`credential.kind.${credential.kind}` as MessageKey)}</Chip>
        </span>
        <span className="xs faint">{format.ago(credential.createdAt)}</span>
      </div>
      <div className="small muted" style={{ overflowWrap: 'anywhere' }}>
        {about ? <span className="mono">{about}</span> : null}
        {about ? ' · ' : null}
        {t('credential.usedBy', { count: credential.usedBy })}
      </div>
      <FormResultLine result={result} />
      {allowed('settings.credentials') ? (
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setResult((await testCredentialAction(credential.id)) ?? null))}>
            <Icon name={pending ? 'refresh' : 'zap'} size={14} className={pending ? 'spin' : undefined} />
            {t('credential.test')}
          </button>
          {lookSourceOf(credential.kind) && allowed('resources.manage') ? (
            <ButtonLink href={`/p/${slug}/resources?discover=${credential.id}`} small icon="search">
              {t('discover.open')}
            </ButtonLink>
          ) : null}
          <ConfirmButton
            label=""
            icon="trash"
            small
            variant="ghost"
            title={t('credential.deleteTitle', { name: credential.name })}
            body={t('credential.deleteBody', { count: credential.usedBy })}
            confirmLabel={t('common.delete')}
            onConfirm={() => deleteCredentialAction(credential.id)}
          />
        </div>
      ) : null}
    </div>
  );
}

/** What a connection already says about its place, so that the lines for its rights are filled in. */
function rightsOf(cloud: CloudId, connection: CredentialRow | undefined): RightsPlace {
  if (!connection) return {};
  if (cloud === 'azure') return { subscription: connection.project ?? undefined };
  if (cloud === 'gcp') return { project: connection.project ?? undefined, who: connection.label.includes('.gserviceaccount.com') ? connection.label : undefined };
  return {};
}

function ProviderCard({ provider, project, connections, onAdd }: { provider: Provider; project: { slug: string; environment: Environment }; connections: CredentialRow[]; onAdd: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const planned = provider.status === 'planned';
  const suggested = !planned && provider.environments.includes(project.environment);
  return (
    <section className={`provider-card${planned ? ' is-planned' : ''}`} aria-label={t(`provider.${provider.id}` as MessageKey)}>
      <div className="row spread wrap">
        <span className="row" style={{ gap: 10 }}>
          {provider.tech ? <TechLogo tech={provider.tech} size={22} /> : <Icon name="layers" size={20} />}
          <span className="stack" style={{ gap: 0 }}>
            <b>{t(`provider.${provider.id}` as MessageKey)}</b>
            <span className="xs faint">{t(`provider.${provider.id}.about` as MessageKey)}</span>
          </span>
        </span>
        {planned ? <Chip>{t('provider.planned')}</Chip> : suggested ? <Chip tone="ok">{t('provider.suggested')}</Chip> : <Chip tone="muted">{t('provider.available')}</Chip>}
      </div>
      {!planned ? (
        <>
          <div className="row wrap" style={{ gap: 6 }}>
            {provider.capabilities.map((capability) => (
              <Chip key={capability} tone="info">
                {t(`provider.capability.${capability}` as MessageKey)}
              </Chip>
            ))}
          </div>
          {connections.length ? (
            <div className="stack" style={{ gap: 8 }}>
              {connections.map((credential) => (
                <ConnectionCard key={credential.id} credential={credential} slug={project.slug} />
              ))}
            </div>
          ) : (
            <div className="small muted">{t('provider.noConnection')}</div>
          )}
          {allowed('settings.credentials') ? (
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={onAdd}>
                <Icon name="plus" size={14} />
                {t('connection.add')}
              </button>
              {isCloudId(provider.id) ? <CloudRights cloud={provider.id} title={t(`provider.${provider.id}` as MessageKey)} start={rightsOf(provider.id, connections[0])} /> : null}
            </div>
          ) : null}
        </>
      ) : (
        <div className="small muted">{t('provider.plannedHint')}</div>
      )}
    </section>
  );
}

export function ProjectSettingsScreen({
  project,
  credentials,
  counts,
  installation,
  tab,
  tabs,
  incidents,
  ingest,
  status,
  claude,
}: {
  project: { id: string; slug: string; name: string; description: string | null; environment: Environment };
  credentials: CredentialRow[];
  counts: { resources: number; flows: number; policies: number };
  installation: { customer: string; licences: number; upgrades: number } | null;
  tab: ProjectTab;
  tabs: readonly ProjectTab[];
  incidents: { settings: IncidentSettings; apiReady: boolean } | null;
  ingest: Omit<ComponentProps<typeof IngestPanel>, 'projectId' | 'canConfigure'> | null;
  status: { settings: StatusSettingsView; sources: StatusSourcesView; board: StatusBoard } | null;
  claude: Omit<ComponentProps<typeof ClaudeProcessesPanel>, 'projectId' | 'canConfigure'> | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [adding, setAdding] = useState<ProviderId | null>(null);
  const ordered = [...PROVIDERS].sort((a, b) => {
    const rank = (provider: Provider) => (provider.status === 'planned' ? 2 : provider.environments.includes(project.environment) ? 0 : 1);
    return rank(a) - rank(b);
  });
  const base = `/p/${project.slug}/settings`;
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.govern')} title={t('projectSettings.title', { name: project.name })} lede={t('projectSettings.lede')} />
      <TabNav label={t('nav.projectSettings')} skeleton="form" items={tabs.map((item) => ({ href: item === 'general' ? base : `${base}?tab=${item}`, label: t(`projectSettings.tab.${item}` as MessageKey), icon: TAB_ICON[item], on: tab === item }))} />

      {tab === 'general' ? (
        <Panel title={t('projectSettings.project')} icon="layers">
          {allowed('settings.project') ? <ProjectForm project={project} /> : <div className="muted small">{t('common.readOnly')}</div>}
        </Panel>
      ) : null}

      {tab === 'providers' ? (
        <div className="stack-lg">
          <div className="small muted">{t('projectSettings.providersLede', { environment: t(`project.env.${project.environment}` as MessageKey) })}</div>
          <div className="provider-grid">
            {ordered.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                project={project}
                connections={credentials.filter((credential) => providerOfConnection(credential.kind)?.id === provider.id)}
                onAdd={() => setAdding(provider.id)}
              />
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'incidents' && incidents ? (
        <Panel title={t('incidentSettings.title')} icon="incident">
          <div className="stack">
            <div className="small muted">{t('incidentSettings.lede')}</div>
            <IncidentSettingsForm projectId={project.id} initial={incidents.settings} apiReady={incidents.apiReady} />
          </div>
        </Panel>
      ) : null}

      {tab === 'ingest' && ingest ? <IngestPanel projectId={project.id} {...ingest} /> : null}

      {tab === 'status' && status ? (
        <div className="stack-lg">
          <StatusIncidentsPanel projectId={project.id} slug={project.slug} board={status.board} components={status.settings.components} />
          <StatusPagePanel projectId={project.id} initial={status.settings} sources={status.sources} />
        </div>
      ) : null}

      {tab === 'claude' && claude ? <ClaudeProcessesPanel projectId={project.id} {...claude} /> : null}

      {tab === 'danger' && allowed('settings.project.delete') ? (
        <Panel title={t('projectSettings.danger')} icon="alert">
          <div className="stack">
            <div className="small muted">{t('projectSettings.deleteHint', counts)}</div>
            {installation ? <div className="small muted">{t('projectSettings.deleteInstallation', installation)}</div> : null}
            <div>
              <ConfirmButton
                label={t('projectSettings.delete')}
                icon="trash"
                variant="danger"
                title={t('projectSettings.deleteTitle', { name: project.name })}
                body={
                  <div className="stack">
                    <p>{t('projectSettings.deleteBody', counts)}</p>
                    {installation ? <p>{t('projectSettings.deleteInstallation', installation)}</p> : null}
                  </div>
                }
                confirmLabel={t('common.delete')}
                onConfirm={async () => {
                  const outcome = await deleteProjectAction(project.id);
                  if (outcome) throw new Error(t(outcome.error as MessageKey, { detail: outcome.detail ?? '' }));
                }}
              />
            </div>
          </div>
        </Panel>
      ) : null}

      {adding ? <ConnectionForm provider={adding} connections={credentials} projectId={project.id} title={t('connection.addTo', { provider: t(`provider.${adding}` as MessageKey) })} onClose={() => setAdding(null)} /> : null}
    </div>
  );
}
