'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { StudioPlace } from '@/core/sdk/links';
import { sdkHref, sectionHref, studioHref } from '@/core/sdk/links';
import type { SdkProduct } from '@/core/sdk/manifest';
import { groupsOf, said } from '@/core/sdk/manifest';
import type { SdkSetupRow, SdkSubject } from '@/core/sdk/setup';
import { SDK_ADDRESSES } from '@/core/sdk/versions';
import { useAllowed } from '@/features/access/components/access-provider';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { useChosenSdk, useSdkVersions } from '../lib/use-sdk';
import { OpeningNotice } from './opening';
import { partIcon, sectionIcon } from './part-icon';
import { OriginChip, VersionPicker } from './pickers';
import { SdkTabs } from './sdk-tabs';
import { SetupRows } from './setups';
import { StartBox } from './start-box';

const WAY: readonly { id: 'choose' | 'try' | 'take'; icon: IconName }[] = [
  { id: 'choose', icon: 'grid' },
  { id: 'try', icon: 'eye' },
  { id: 'take', icon: 'code' },
];

function Way() {
  const t = useTranslator();
  return (
    <ol className="sdk-way">
      {WAY.map(({ id, icon }, index) => (
        <li key={id}>
          <span className="sdk-card-icon">
            <Icon name={icon} size={18} />
          </span>
          <span className="stack-xs">
            <strong>{`${index + 1}. ${t(`sdk.way.${id}`)}`}</strong>
            <span className="small muted">{t(`sdk.way.${id}Hint`)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function SectionCard({ product, place }: { product: SdkProduct; place: StudioPlace }) {
  const t = useTranslator();
  const locale = useLocale();
  return (
    <section className="panel sdk-section">
      <header>
        <span className="sdk-card-icon is-large">
          <Icon name={sectionIcon(product)} size={22} />
        </span>
        <span className="stack-xs grow">
          <h3>
            <Link href={sectionHref(product.id, place)}>{said(product.name, locale)}</Link>
          </h3>
          <p className="small muted">{said(product.about, locale)}</p>
        </span>
        <Chip>{t('sdk.home.parts', { count: product.parts.length })}</Chip>
        <Link className="btn btn-primary" href={sectionHref(product.id, place)}>
          {t('sdk.home.openSection')}
        </Link>
      </header>
      <div className="sdk-section-groups">
        {groupsOf(product).map((group) => (
          <div key={group.id}>
            {group.name ? <h4 className="hs-section-title">{said(group.name, locale)}</h4> : null}
            {group.parts.map((part) => (
              <Link key={part.id} href={studioHref(product.id, part.id, place)}>
                <Icon name={partIcon(part)} size={15} />
                <span className="trunc">{said(part.name, locale)}</span>
              </Link>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function SdkHome({ subjects, setups, version, subjectId }: { subjects: readonly SdkSubject[]; setups: readonly SdkSetupRow[]; version: string | null; subjectId: string | null }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const locale = useLocale();
  const versions = useSdkVersions();
  const [wanted, setWanted] = useState(version);
  const opening = useChosenSdk(versions, wanted);
  const subject = subjects.find((item) => item.id === subjectId) ?? null;
  const place: StudioPlace = { version: wanted, subject: subject ? { kind: subject.kind, id: subject.id } : null };
  const address = sdkHref('', place);
  const { choice, again } = opening;
  const manifest = opening.state === 'open' ? opening.sdk.manifest : null;
  useEffect(() => showAddress(address), [address]);
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.console')}
        title={t('sdk.title')}
        lede={t('sdk.home.lede')}
        actions={
          <a className="btn" href={SDK_ADDRESSES.guide('README', locale === 'tr' ? 'tr' : 'en')} target="_blank" rel="noopener noreferrer">
            <Icon name="book" size={15} />
            {t('sdk.guide')}
          </a>
        }
      />
      <SdkTabs open="" sections={manifest?.products} place={place} />
      {versions.isOffline ? <Notice tone="warn">{t('sdk.versions.offline')}</Notice> : null}
      {!versions.isLoading && !versions.isOffline && !versions.isPublished ? <Notice>{t('sdk.versions.none')}</Notice> : null}
      <Way />
      <div className="sdk-bar">
        <div className="sdk-bar-group">
          <VersionPicker versions={versions} choice={choice} onPick={setWanted} />
          {choice ? <OriginChip origin={choice.origin} /> : null}
        </div>
      </div>
      {opening.state === 'open' ? (
        <>
          {allowed('sdk.claude') ? <StartBox products={opening.sdk.manifest.products} place={place} /> : null}
          <section className="stack">
            <header className="stack-xs">
              <h2 className="sdk-product">{t('sdk.home.sections')}</h2>
              <p className="small muted">{t('sdk.home.sectionsHint')}</p>
            </header>
            {opening.sdk.manifest.products.map((product) => (
              <SectionCard key={product.id} product={product} place={place} />
            ))}
            {opening.sdk.unknown ? <Notice>{t('sdk.home.unknown', { count: opening.sdk.unknown })}</Notice> : null}
          </section>
        </>
      ) : (
        <OpeningNotice opening={opening} version={choice?.version ?? ''} onAgain={again} />
      )}
      <Panel title={t('sdk.setup.title')} icon="bookmark" bodyClassName="stack">
        {setups.length ? <SetupRows rows={setups} /> : <p className="small muted">{t('sdk.home.noSetups')}</p>}
      </Panel>
    </div>
  );
}
