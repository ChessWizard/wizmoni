'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pageTechnology, serverTechnology } from '@/core/sdk/design';
import { SDK_ADDRESSES } from '@/core/sdk/versions';
import { sdkHref, sectionHref, studioHref } from '@/core/sdk/links';
import { partOf, productOf, said } from '@/core/sdk/manifest';
import type { SdkSetupRow, SdkSetupView, SdkSubject, SetupContent } from '@/core/sdk/setup';
import { EMPTY_CONTENT } from '@/core/sdk/setup';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { Icon } from '@/shared/ui/icons';
import { Notice, PageHead, Trail } from '@/shared/ui/primitives';
import { TabNav } from '@/shared/ui/tab-nav';
import type { Bench } from '../lib/bench';
import { handedOn } from '../lib/handed-on';
import { useChosenSdk, useSdkVersions } from '../lib/use-sdk';
import { forgetWork, useWork } from '../lib/use-work';
import { OpeningNotice } from './opening';
import { OwnStudio } from './own-studio';
import { partIcon } from './part-icon';
import { SubjectPicker, VersionPicker } from './pickers';
import { ServerStudio } from './server-studio';
import { SetupsButton } from './setups';
import { WidgetStudio } from './widget-studio';

/** Who is signed in is mostly answered by an address of the own site, so that is what this part opens with. */
const STARTS: Record<string, SetupContent> = { sessions: { ...EMPTY_CONTENT, target: { ...EMPTY_CONTENT.target, session: 'next' } } };

const PHONE_WIDTH = 640;

/** On a phone the page begins as a phone as well; a whole desktop could not be read there. */
function startOf(partId: string): SetupContent {
  const start = STARTS[partId] ?? EMPTY_CONTENT;
  return typeof window !== 'undefined' && window.innerWidth < PHONE_WIDTH ? { ...start, stage: { ...start.stage, device: 'phone' } } : start;
}

export interface StudioProps {
  productId: string;
  partId: string;
  subjects: readonly SdkSubject[];
  setups: readonly SdkSetupRow[];
  setup: SdkSetupView | null;
  version: string | null;
  botId: string | null;
  /** What the code is taken for, when somebody came with that in mind. */
  technology: string | null;
}

/** One part of the SDK. A setup that was just saved stays open as it is; one that was opened through a link starts afresh. */
export function Studio(props: StudioProps) {
  const given = props.setup?.id ?? null;
  const [open, setOpen] = useState({ given, own: given, round: 0 });
  if (given !== open.given) setOpen({ given, own: given, round: given === open.own ? open.round : open.round + 1 });
  const onOwn = useCallback((own: string | null) => setOpen((before) => ({ ...before, own })), []);
  return <OpenStudio key={open.round} {...props} onOwn={onOwn} />;
}

function OpenStudio({ productId, partId, subjects, setups, setup: opened, version, botId, technology, onOwn }: StudioProps & { onOwn: (id: string | null) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const versions = useSdkVersions();
  const [wanted, setWanted] = useState<string | null>(opened?.version ?? version);
  const [chosenBot, setChosenBot] = useState<string | null>(opened?.subject?.kind === 'bot' ? opened.subject.id : botId);
  const [setup, setSetup] = useState(opened);
  const [asked] = useState(() => handedOn(`${productId}/${partId}`));
  const opening = useChosenSdk(versions, wanted);
  const { choice, again, isWanted } = opening;
  const bots = useMemo(() => subjects.filter((item) => item.kind === 'bot'), [subjects]);
  const bot = bots.find((item) => item.id === chosenBot) ?? null;
  const place = `${productId}/${partId}${setup ? `/${setup.id}` : ''}`;
  const [start] = useState(() => startOf(partId));
  const work = useWork(place, setup?.content ?? start, (content) => (technology ? { ...content, target: { ...content.target, page: pageTechnology(technology, content.target.page), server: serverTechnology(technology, content.target.server) } } : content));
  const subject = useMemo(() => (bot ? { kind: 'bot' as const, id: bot.id } : null), [bot]);
  const kept = wanted && choice && isWanted ? choice.version : null;
  const isElse = setup !== null && ((setup.subject?.id ?? null) !== (subject?.id ?? null) || setup.version !== kept);

  useEffect(() => {
    showAddress(studioHref(productId, partId, { version: wanted, subject, setup: setup?.id }));
  }, [productId, partId, wanted, subject, setup?.id]);

  const sdk = opening.state === 'open' ? opening.sdk : null;
  const product = sdk ? productOf(sdk.manifest, productId) : null;
  const part = sdk ? partOf(sdk.manifest, productId, partId) : null;
  const open = (next: SdkSetupView | null) => {
    setSetup(next);
    onOwn(next?.id ?? null);
  };

  const pickers = (
    <>
      <VersionPicker versions={versions} choice={choice} onPick={setWanted} />
      <SubjectPicker kind={product?.subject ?? null} subjects={subjects} value={bot?.id ?? null} onPick={setChosenBot} />
    </>
  );
  const saved = (
    <SetupsButton
      product={productId}
      part={partId}
      version={kept}
      subject={subject}
      content={work.content}
      setup={setup}
      rows={setups.filter((row) => row.product === productId && row.part === partId)}
      isChanged={work.isChanged || isElse}
      onSaved={(next) => {
        forgetWork(place);
        open(next);
      }}
      onGone={() => open(null)}
      onRevert={() => {
        work.revert();
        setWanted(setup?.version ?? null);
        setChosenBot(setup?.subject?.kind === 'bot' ? setup.subject.id : null);
      }}
    />
  );
  const bench: Bench | null = sdk && product ? { sdk, product, work, bots, bot, onBot: setChosenBot, pickers, setups: saved, asked } : null;

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('sdk.title'), href: sdkHref('', { version: wanted, subject }) }, ...(product ? [{ label: said(product.name, locale), href: sectionHref(productId, { version: wanted, subject }) }] : [])]} />}
        title={part ? said(part.name, locale) : t('sdk.title')}
        lede={part ? said(part.about, locale) : undefined}
        actions={
          part?.guide ? (
            <a className="btn" href={SDK_ADDRESSES.guide(part.guide, locale === 'tr' ? 'tr' : 'en')} target="_blank" rel="noopener noreferrer">
              <Icon name="book" size={15} />
              {t('sdk.guide')}
            </a>
          ) : null
        }
      />
      {product ? (
        <TabNav label={t('sdk.parts')} look="pills" skeleton="detail" items={product.parts.map((item) => ({ href: studioHref(productId, item.id, { version: wanted, subject }), label: said(item.name, locale), icon: partIcon(item), on: item.id === partId }))} />
      ) : null}
      {versions.isOffline ? <Notice tone="warn">{t('sdk.versions.offline')}</Notice> : null}
      {!isWanted && choice ? <Notice tone="warn">{t('sdk.version.gone', { wanted: wanted ?? '', version: choice.version })}</Notice> : null}
      {bench && part ? (
        part.kind === 'widget' ? (
          <WidgetStudio bench={bench} part={part} />
        ) : part.kind === 'headless' ? (
          <OwnStudio bench={bench} part={part} />
        ) : (
          <ServerStudio bench={bench} part={part} />
        )
      ) : sdk ? (
        <>
          <div className="sdk-bar">
            <div className="sdk-bar-group">{pickers}</div>
          </div>
          <Notice tone="warn">{t('sdk.part.missing', { version: sdk.choice.version })}</Notice>
        </>
      ) : (
        <OpeningNotice opening={opening} version={choice?.version ?? ''} pickers={pickers} onAgain={again} />
      )}
    </div>
  );
}
