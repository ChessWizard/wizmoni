'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { OWN_DESIGNS, PAGE_TECHNOLOGIES, SERVER_TECHNOLOGIES } from '@/core/sdk/integrate';
import type { StudioPlace } from '@/core/sdk/links';
import { sdkHref, sectionHref, studioHref } from '@/core/sdk/links';
import type { SdkPart, SdkPartGroup, SdkProduct } from '@/core/sdk/manifest';
import { groupsOf, productOf, said } from '@/core/sdk/manifest';
import { NO_KEYS } from '@/core/sdk/ready';
import type { SdkSetupRow, SdkSubject } from '@/core/sdk/setup';
import { SDK_ADDRESSES } from '@/core/sdk/versions';
import { useAllowed } from '@/features/access/components/access-provider';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { useReady } from '../lib/use-ready';
import { useChosenSdk, useSdkVersions } from '../lib/use-sdk';
import { OpeningNotice } from './opening';
import { partIcon } from './part-icon';
import { OriginChip, SubjectPicker, VersionPicker } from './pickers';
import { ReadyList } from './ready-list';
import { SdkTabs } from './sdk-tabs';
import { SetupRows } from './setups';
import { StartBox } from './start-box';
import { TechMark } from './tech-mark';

function PartFacts({ part }: { part: SdkPart }) {
  const t = useTranslator();
  if (part.kind === 'widget')
    return (
      <>
        <Chip>{t('sdk.home.settings', { count: part.options.length + part.theme.tokens.length })}</Chip>
        <Chip>{t('sdk.home.looks', { count: part.theme.presets.length })}</Chip>
        <Chip>{t('sdk.home.languages', { count: part.texts.languages.length })}</Chip>
      </>
    );
  if (part.kind === 'headless')
    return (
      <>
        <Chip>{t('sdk.home.designs', { count: part.faces.length })}</Chip>
        <Chip>{t('sdk.home.languages', { count: part.languages.length })}</Chip>
      </>
    );
  return <Chip>{t('sdk.home.calls', { count: part.operations.length })}</Chip>;
}

function PartCards({ product, group, place }: { product: SdkProduct; group: SdkPartGroup; place: StudioPlace }) {
  const locale = useLocale();
  return (
    <section className="stack">
      {group.name ? (
        <header className="stack-xs">
          <h2 className="sdk-product">{said(group.name, locale)}</h2>
          <p className="small muted">{said(group.about, locale)}</p>
        </header>
      ) : null}
      <div className="sdk-cards">
        {group.parts.map((part) => (
          <Link key={part.id} href={studioHref(product.id, part.id, place)} className="panel sdk-card">
            <span className="sdk-card-icon">
              <Icon name={partIcon(part)} size={18} />
            </span>
            <strong>{said(part.name, locale)}</strong>
            <span className="small muted grow">{said(part.about, locale)}</span>
            <span className="row wrap">
              <PartFacts part={part} />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Technologies({ product, place }: { product: SdkProduct; place: StudioPlace }) {
  const t = useTranslator();
  const page = product.parts.find((part) => part.kind === 'widget');
  const server = product.parts.find((part) => part.kind === 'server' && part.channel !== 'web');
  const row = (technologies: readonly ((typeof PAGE_TECHNOLOGIES)[number] | (typeof SERVER_TECHNOLOGIES)[number])[], to: SdkPart) => (
    <div className="sdk-tech-row">
      {technologies.map((technology) => (
        <Link key={technology} href={studioHref(product.id, to.id, { ...place, technology })} className="sdk-tech">
          <TechMark technology={technology} size={22} />
          <span className="trunc">{t(`sdk.tech.${technology}`)}</span>
        </Link>
      ))}
    </div>
  );
  if (!page && !server) return null;
  return (
    <Panel title={t('sdk.home.technology')} icon="code" bodyClassName="stack">
      <p className="small muted">{t('sdk.home.technologyHint', { count: OWN_DESIGNS.length })}</p>
      {page ? (
        <>
          <h4 className="hs-section-title">{t('sdk.home.onPage')}</h4>
          {row(PAGE_TECHNOLOGIES, page)}
        </>
      ) : null}
      {server ? (
        <>
          <h4 className="hs-section-title">{t('sdk.home.onServer')}</h4>
          {row(SERVER_TECHNOLOGIES, server)}
        </>
      ) : null}
    </Panel>
  );
}

function RealThing({ botId }: { botId: string | null }) {
  const t = useTranslator();
  const [keys, setKeys] = useState(NO_KEYS);
  const { ready, refresh } = useReady(botId);
  return (
    <Panel title={t('sdk.home.ready')} icon="check" bodyClassName="stack">
      <p className="small muted">{t('sdk.home.readyHint')}</p>
      {ready ? <ReadyList ready={ready} needs={{ page: true, scopes: null }} keys={keys} onKeys={setKeys} onChanged={refresh} /> : <span className="small muted">{t('sdk.ready.reading')}</span>}
    </Panel>
  );
}

export function SdkSectionScreen({ productId, subjects, setups, version, subjectId }: { productId: string; subjects: readonly SdkSubject[]; setups: readonly SdkSetupRow[]; version: string | null; subjectId: string | null }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const locale = useLocale();
  const versions = useSdkVersions();
  const [wanted, setWanted] = useState(version);
  const [chosen, setChosen] = useState(subjectId);
  const opening = useChosenSdk(versions, wanted);
  const { choice, again, isWanted } = opening;
  const manifest = opening.state === 'open' ? opening.sdk.manifest : null;
  const product = manifest ? productOf(manifest, productId) : null;
  const subject = subjects.find((item) => item.id === chosen) ?? null;
  const place: StudioPlace = { version: wanted, subject: subject ? { kind: subject.kind, id: subject.id } : null };
  const address = sectionHref(productId, place);
  const own = setups.filter((row) => row.product === productId);
  useEffect(() => showAddress(address), [address]);
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('sdk.title'), href: sdkHref('', place) }]} />}
        title={product ? said(product.name, locale) : t('sdk.title')}
        lede={product ? said(product.about, locale) : undefined}
        actions={
          product?.guide ? (
            <a className="btn" href={SDK_ADDRESSES.guide(product.guide, locale === 'tr' ? 'tr' : 'en')} target="_blank" rel="noopener noreferrer">
              <Icon name="book" size={15} />
              {t('sdk.guide')}
            </a>
          ) : null
        }
      />
      <SdkTabs open={{ section: productId }} sections={manifest?.products} place={place} />
      {versions.isOffline ? <Notice tone="warn">{t('sdk.versions.offline')}</Notice> : null}
      {!isWanted && choice ? <Notice tone="warn">{t('sdk.version.gone', { wanted: wanted ?? '', version: choice.version })}</Notice> : null}
      <div className="sdk-bar">
        <div className="sdk-bar-group">
          <VersionPicker versions={versions} choice={choice} onPick={setWanted} />
          {choice ? <OriginChip origin={choice.origin} /> : null}
          <SubjectPicker kind={product?.subject ?? null} subjects={subjects} value={subject?.id ?? null} onPick={setChosen} />
        </div>
      </div>
      {opening.state !== 'open' ? (
        <OpeningNotice opening={opening} version={choice?.version ?? ''} onAgain={again} />
      ) : product ? (
        <>
          {groupsOf(product).map((group) => (
            <PartCards key={group.id} product={product} group={group} place={place} />
          ))}
          {allowed('sdk.claude') ? <StartBox products={[product]} place={place} /> : null}
          <Technologies product={product} place={place} />
          <div className="grid cols-2 align-start">
            <Panel title={t('sdk.setup.title')} icon="bookmark" bodyClassName="stack">
              {own.length ? <SetupRows rows={own} /> : <p className="small muted">{t('sdk.home.noSetups')}</p>}
            </Panel>
            <RealThing botId={subject?.kind === 'bot' ? subject.id : null} />
          </div>
        </>
      ) : (
        <Notice tone="warn">{t('sdk.section.missing', { version: opening.sdk.choice.version })}</Notice>
      )}
    </div>
  );
}
