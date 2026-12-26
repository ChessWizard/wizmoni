'use client';

import { useState } from 'react';
import type { AttentionTab } from '@/core/onprem/attention';
import { useAllowed } from '@/features/access/components/access-provider';
import type { OnpremView } from '@/services/onprem/view';
import type { RemoteServerView } from '@/services/remote/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { IconName } from '@/shared/ui/icons';
import { ButtonLink, Empty, PageHead, Panel } from '@/shared/ui/primitives';
import { TabNav } from '@/shared/ui/tab-nav';
import type { OnpremTab } from '../tabs';
import { ONPREM_TABS, ONPREM_TAB_FEATURE } from '../tabs';
import { InstallationForm } from './installation-form';
import type { Flash, Rights } from './onprem-bits';
import { AccessMark, ChannelChip, FlashNote } from './onprem-bits';
import { OnpremLicence } from './onprem-licence';
import { OnpremOverview } from './onprem-overview';
import { OnpremRemote } from './onprem-remote';
import { OnpremServers } from './onprem-servers';
import { OnpremSettings } from './onprem-settings';
import { OnpremUpgrades } from './onprem-upgrades';

const TAB_ICON: Record<OnpremTab, IconName> = { overview: 'overview', licence: 'shield', upgrades: 'rocket', servers: 'server', remote: 'link', settings: 'settings' };

function SetUp({ data, rights, onFlash }: { data: OnpremView; rights: Rights; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const ready = data.products.length > 0;
  return (
    <>
      <div className="panel">
        <Empty
          title={t('onprem.setup.title')}
          body={t(ready ? 'onprem.setup.body' : rights.productSetup ? 'onprem.setup.noProduct' : 'onprem.setup.noProductAsk')}
          action={
            !ready && rights.productSetup ? (
              <ButtonLink href="/products/new" variant="primary" icon="plus">
                {t('onprem.setup.createProduct')}
              </ButtonLink>
            ) : undefined
          }
        />
        <ol className="env-start">
          {(['one', 'two', 'three'] as const).map((step, index) => (
            <li key={step}>
              <span className="env-start-number">{index + 1}</span>
              <div>
                <strong>{t(`onprem.setup.${step}.title`)}</strong>
                <p className="small muted">{t(`onprem.setup.${step}.body`)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      {ready ? (
        <Panel title={t('onprem.setup.form')} icon="server">
          {allowed('onprem.manage') ? <InstallationForm data={data} onSaved={onFlash} /> : <p className="small muted">{t('onprem.setup.ask')}</p>}
        </Panel>
      ) : null}
    </>
  );
}

export function OnpremScreen({ data, remote, tab, rights }: { data: OnpremView; remote: RemoteServerView[]; tab: OnpremTab; rights: Rights }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const now = useNow();
  const [note, setNote] = useState<{ tab: OnpremTab; flash: Flash } | null>(null);
  const { installation } = data;
  const flash = note?.tab === tab ? note.flash : null;
  const onFlash = (next: Flash) => setNote(next ? { tab, flash: next } : null);
  const base = `/p/${data.project.slug}/onprem`;
  const count = (name: OnpremTab) => installation?.attention.filter((item) => item.tab === (name as AttentionTab) && item.tone !== 'info').length ?? 0;
  const live = installation !== null && (installation.open?.state === 'running' || installation.open?.state === 'approved' || installation.servers.some((server) => server.codeExpiresAt !== null && server.codeExpiresAt > now));
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.section.operate')}
        title={t('onprem.title')}
        lede={installation ? t('onprem.ledeFor', { customer: installation.customer, product: installation.product.name }) : t('onprem.lede')}
        actions={
          installation ? (
            <>
              <ChannelChip channel={installation.channel} />
              <AccessMark access={installation.access} />
            </>
          ) : undefined
        }
      />
      <AutoRefresh when={live || (installation !== null && tab === 'remote')} everyMs={5000} />
      {installation ? (
        <TabNav
          label={t('onprem.title')}
          items={ONPREM_TABS.filter((name) => !ONPREM_TAB_FEATURE[name] || allowed(ONPREM_TAB_FEATURE[name])).map((name) => ({
            href: name === 'overview' ? base : `${base}?tab=${name}`,
            label: (
              <>
                {t(`onprem.tab.${name}`)}
                {count(name) ? <span className="tab-count">{count(name)}</span> : null}
              </>
            ),
            icon: TAB_ICON[name],
            on: tab === name,
          }))}
        />
      ) : null}
      <FlashNote flash={flash} onClose={() => setNote(null)} />
      {!installation ? <SetUp data={data} rights={rights} onFlash={onFlash} /> : null}
      {installation && tab === 'overview' ? <OnpremOverview data={data} installation={installation} /> : null}
      {installation && tab === 'licence' ? <OnpremLicence data={data} installation={installation} rights={rights} onFlash={onFlash} /> : null}
      {installation && tab === 'upgrades' ? <OnpremUpgrades data={data} installation={installation} rights={rights} onFlash={onFlash} /> : null}
      {installation && tab === 'servers' ? <OnpremServers data={data} installation={installation} rights={rights} onFlash={onFlash} /> : null}
      {installation && tab === 'remote' ? <OnpremRemote data={data} installation={installation} servers={remote} rights={rights} onFlash={onFlash} /> : null}
      {installation && tab === 'settings' ? <OnpremSettings data={data} installation={installation} onFlash={onFlash} /> : null}
    </div>
  );
}
