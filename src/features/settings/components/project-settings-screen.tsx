'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { Environment, Provider, ProviderId } from '@/core/providers/registry';
import { PROVIDERS, providerOfConnection } from '@/core/providers/registry';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { IconName } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, PageHead, Panel } from '@/shared/ui/primitives';
import { TechLogo } from '@/shared/ui/tech-logos';
import { deleteProjectAction } from '@/features/projects/actions';
import { ProjectForm } from '@/features/projects/components/project-form';
import type { FormResult } from '../actions';
import { deleteCredentialAction, testCredentialAction } from '../actions';
import type { ProjectTab } from '../project-tabs';
import { PROJECT_TABS } from '../project-tabs';
import { ConnectionForm } from './connection-forms';
import { FormResultLine } from './form-result';

export interface CredentialRow {
  id: string;
  name: string;
  kind: string;
  label: string;
  project: string | null;
  createdAt: number;
  usedBy: number;
}

const TAB_ICON: Record<ProjectTab, IconName> = { general: 'layers', providers: 'key', danger: 'alert' };

function ConnectionCard({ credential, canConfigure }: { credential: CredentialRow; canConfigure: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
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
        <span className="mono">{credential.label}</span>
        {credential.project ? <span className="mono"> · {credential.project}</span> : null}
        {' · '}
        {t('credential.usedBy', { count: credential.usedBy })}
      </div>
      <FormResultLine result={result} />
      {canConfigure ? (
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setResult((await testCredentialAction(credential.id)) ?? null))}>
            <Icon name={pending ? 'refresh' : 'zap'} size={14} className={pending ? 'spin' : undefined} />
            {t('credential.test')}
          </button>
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

function ProviderCard({ provider, environment, connections, canConfigure, onAdd }: { provider: Provider; environment: Environment; connections: CredentialRow[]; canConfigure: boolean; onAdd: () => void }) {
  const t = useTranslator();
  const planned = provider.status === 'planned';
  const suggested = !planned && provider.environments.includes(environment);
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
                <ConnectionCard key={credential.id} credential={credential} canConfigure={canConfigure} />
              ))}
            </div>
          ) : (
            <div className="small muted">{t('provider.noConnection')}</div>
          )}
          {canConfigure ? (
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={onAdd}>
                <Icon name="plus" size={14} />
                {t('connection.add')}
              </button>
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
  canConfigure,
  tab,
}: {
  project: { id: string; slug: string; name: string; description: string | null; environment: Environment };
  credentials: CredentialRow[];
  counts: { resources: number; flows: number; policies: number };
  canConfigure: boolean;
  tab: ProjectTab;
}) {
  const t = useTranslator();
  const [adding, setAdding] = useState<ProviderId | null>(null);
  const tabs = PROJECT_TABS.filter((item) => item !== 'danger' || canConfigure);
  const ordered = [...PROVIDERS].sort((a, b) => {
    const rank = (provider: Provider) => (provider.status === 'planned' ? 2 : provider.environments.includes(project.environment) ? 0 : 1);
    return rank(a) - rank(b);
  });
  const base = `/p/${project.slug}/settings`;
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.projectSettings')} title={t('projectSettings.title', { name: project.name })} lede={t('projectSettings.lede')} />
      <nav className="tabs" aria-label={t('nav.projectSettings')}>
        {tabs.map((item) => (
          <Link key={item} href={item === 'general' ? base : `${base}?tab=${item}`} className={`tab${tab === item ? ' is-on' : ''}`} aria-current={tab === item ? 'page' : undefined}>
            <Icon name={TAB_ICON[item]} size={15} />
            {t(`projectSettings.tab.${item}` as MessageKey)}
          </Link>
        ))}
      </nav>

      {tab === 'general' ? (
        <Panel title={t('projectSettings.project')} icon="layers">
          {canConfigure ? <ProjectForm project={project} /> : <div className="muted small">{t('common.readOnly')}</div>}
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
                environment={project.environment}
                connections={credentials.filter((credential) => providerOfConnection(credential.kind)?.id === provider.id)}
                canConfigure={canConfigure}
                onAdd={() => setAdding(provider.id)}
              />
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'danger' && canConfigure ? (
        <Panel title={t('projectSettings.danger')} icon="alert">
          <div className="stack">
            <div className="small muted">{t('projectSettings.deleteHint', counts)}</div>
            <div>
              <ConfirmButton
                label={t('projectSettings.delete')}
                icon="trash"
                variant="danger"
                title={t('projectSettings.deleteTitle', { name: project.name })}
                body={t('projectSettings.deleteBody', counts)}
                confirmLabel={t('common.delete')}
                onConfirm={() => deleteProjectAction(project.id)}
              />
            </div>
          </div>
        </Panel>
      ) : null}

      <Modal open={adding !== null} onClose={() => setAdding(null)} title={adding ? t('connection.addTo', { provider: t(`provider.${adding}` as MessageKey) }) : ''} size="lg">
        {adding ? <ConnectionForm provider={adding} projectId={project.id} onDone={() => setAdding(null)} /> : null}
      </Modal>
    </div>
  );
}
