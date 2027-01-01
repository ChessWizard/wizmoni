'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Chip, Empty, Notice, PageHead } from '@/shared/ui/primitives';
import { TabNav } from '@/shared/ui/tab-nav';
import type { EnvTab } from '../tabs';
import { environmentsHref } from '../tabs';
import { EnvAccess } from './env-access';
import { EnvActivity, EnvApprovals } from './env-approvals';
import type { Flash } from './env-bits';
import { StageDot, needsAttention } from './env-bits';
import { EnvTargets } from './env-targets';
import { EnvValues } from './env-values';
import { EnvironmentDialog } from './environment-dialog';

function EnvironmentCard({ environment, on, onChoose }: { environment: EnvironmentView; on: boolean; onChoose: () => void }) {
  const t = useTranslator();
  const secrets = environment.entries.filter((entry) => entry.kind === 'secret').length + environment.hiddenSecrets;
  const waiting = environment.targets.filter((target) => target.state === 'waiting' || target.state === 'new').length;
  const drift = environment.targets.filter((target) => target.state === 'drift' || target.state === 'failed').length;
  const attention = environment.entries.filter(needsAttention).length;
  return (
    <button type="button" className={cn('env-card', on && 'is-on')} aria-pressed={on} onClick={onChoose}>
      <span className="env-card-head">
        <StageDot stage={environment.stage} />
        <span className="trunc">{environment.name}</span>
        {environment.protected ? <Icon name="lock" size={13} aria-label={t('env.protected')} /> : null}
      </span>
      <span className="xs muted">{t('env.card.counts', { variables: environment.entries.length + environment.hiddenSecrets - secrets, secrets })}</span>
      <span className="env-card-state">
        {drift ? <Chip tone="warn">{t('env.card.drift', { count: drift })}</Chip> : null}
        {waiting ? <Chip tone="info">{t('env.card.waiting', { count: waiting })}</Chip> : null}
        {attention ? <Chip tone="warn">{t('env.card.attention', { count: attention })}</Chip> : null}
        {!drift && !waiting && !attention ? <Chip tone={environment.targets.length ? 'ok' : 'muted'}>{environment.targets.length ? t('env.card.ok') : t('env.card.noTargets')}</Chip> : null}
      </span>
    </button>
  );
}

export function EnvironmentsScreen({ data, tab }: { data: EnvironmentsData; tab: EnvTab }) {
  const t = useTranslator();
  const wanted = useSearchParams().get('env');
  const [told, setTold] = useState<{ at: string; flash: Flash }>({ at: '', flash: null });
  const [dialog, setDialog] = useState<'new' | 'edit' | null>(null);
  const environment = data.environments.find((item) => item.key === wanted) ?? data.environments[0] ?? null;
  const hrefOf = (next: EnvTab, key: string | undefined = environment?.key) => environmentsHref(data.project.slug, { tab: next, env: key });
  const here = environmentsHref(data.project.slug, { tab, env: wanted ?? undefined });
  const flash = told.at === here ? told.flash : null;
  const setFlash = (next: Flash) => setTold({ at: here, flash: next });
  const show = (key: string | undefined, next: Flash) => {
    const address = environmentsHref(data.project.slug, { tab, env: key });
    setTold({ at: address, flash: next });
    showAddress(address);
  };
  const open = data.requests.filter((request) => request.status === 'OPEN').length;
  const create = data.rights.manage ? (
    <button type="button" className="btn btn-primary" onClick={() => setDialog('new')}>
      <Icon name="plus" size={16} />
      {t('env.new')}
    </button>
  ) : null;
  const perEnvironment = tab === 'values' || tab === 'targets';
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.operate')} title={t('env.title')} lede={t('env.lede')} actions={create} />
      {data.environments.length || data.stores.length ? (
        <TabNav
          label={t('env.title')}
          items={[
            { href: hrefOf('values'), label: t('env.tab.values'), icon: 'key', on: tab === 'values' },
            { href: hrefOf('targets'), label: t('env.tab.targets'), icon: 'send', on: tab === 'targets' },
            ...(data.rights.secretsView ? [{ href: hrefOf('access'), label: t('env.tab.access'), icon: 'lock' as const, on: tab === 'access' }] : []),
            {
              href: hrefOf('approvals'),
              label: (
                <>
                  {t('env.tab.approvals')}
                  {open ? <span className="tab-count">{open}</span> : null}
                </>
              ),
              icon: 'check',
              on: tab === 'approvals',
            },
            ...(data.rights.history ? [{ href: hrefOf('activity'), label: t('env.tab.activity'), icon: 'clock' as const, on: tab === 'activity' }] : []),
          ]}
        />
      ) : null}
      {flash ? <Notice tone={flash.tone}>{flash.text}</Notice> : null}
      {!data.environments.length && perEnvironment ? (
        <div className="panel">
          <Empty title={t('env.empty.title')} body={t('env.empty.body')} action={create} />
          <ol className="env-start">
            {(['one', 'two', 'three'] as const).map((step, index) => (
              <li key={step}>
                <span className="env-start-number">{index + 1}</span>
                <div>
                  <strong>{t(`env.empty.${step}.title`)}</strong>
                  <p className="small muted">{t(`env.empty.${step}.body`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {environment && perEnvironment ? (
        <>
          <div className="env-strip" role="group" aria-label={t('env.title')}>
            {data.environments.map((item) => (
              <EnvironmentCard key={item.id} environment={item} on={item.id === environment.id} onChoose={() => show(item.key, null)} />
            ))}
          </div>
          {tab === 'values' ? (
            <EnvValues key={environment.id} data={data} environment={environment} onFlash={setFlash} onEdit={data.rights.manage ? () => setDialog('edit') : null} />
          ) : (
            <EnvTargets key={environment.id} data={data} environment={environment} onFlash={setFlash} />
          )}
        </>
      ) : null}
      {tab === 'access' ? <EnvAccess data={data} environment={environment} onFlash={setFlash} /> : null}
      {tab === 'approvals' ? <EnvApprovals data={data} onFlash={setFlash} /> : null}
      {tab === 'activity' ? <EnvActivity data={data} /> : null}
      {dialog ? (
        <EnvironmentDialog
          data={data}
          environment={dialog === 'edit' ? environment : null}
          onClose={() => setDialog(null)}
          onDone={(next, key) => {
            setDialog(null);
            show(key ?? undefined, next);
          }}
        />
      ) : null}
    </div>
  );
}
