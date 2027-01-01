'use client';

import type { ReactNode } from 'react';
import type { SdkLanguage } from '@/core/sdk/manifest';
import type { Showing } from '@/core/sdk/protocol';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';
import type { OpenedSdk } from '../lib/load';
import type { LabSession, StageView } from '../lib/session';
import { LabFrame } from './frame';
import { LabLog } from './log';
import { StateLine } from './shell';
import type { StageSettings } from './stage-bar';
import { StageBar } from './stage-bar';

export function LanguagePicker({ languages, value, onPick }: { languages: readonly SdkLanguage[]; value: string; onPick: (code: string) => void }) {
  const t = useTranslator();
  return (
    <SelectBox className="select select-sm" value={value} aria-label={t('sdk.stage.language')} onChange={(event) => onPick(event.target.value)}>
      {languages.map((language) => (
        <option key={language.code} value={language.code}>
          {language.name}
        </option>
      ))}
    </SelectBox>
  );
}

/** The page with the running version, everything around it, and what it does. */
export function Stage({ sdk, session, view, showing, stage, onStage, onPicture, withPage = true, isHidden = false, tools, language, look, notice, under, label }: { sdk: OpenedSdk; session: LabSession; view: StageView; showing: Showing | null; stage: StageSettings; onStage: (stage: StageSettings) => void; onPicture?: (picture: string) => void; withPage?: boolean; /** The version keeps running, but nothing on its page is worth a look. */ isHidden?: boolean; tools?: ReactNode; language?: ReactNode; look?: ReactNode; notice?: ReactNode; under?: ReactNode; label: string }) {
  const isAway = isHidden && view.phase === 'ready';
  return (
    <>
      {notice}
      <div className="sdk-stage-all" hidden={isAway}>
        <StageBar stage={stage} onChange={onStage} pages={view.pages} onPicture={onPicture} withPage={withPage} lead={language} look={look}>
          {tools ? <div className="sdk-stage-acts">{tools}</div> : null}
        </StageBar>
        <LabFrame sdk={sdk} session={session} view={view} showing={showing} device={withPage ? stage.device : look ? 'hand' : 'desk'} label={label} />
        {withPage ? <StateLine state={view.state} /> : null}
      </div>
      {under}
      {isAway ? null : <LabLog log={view.log} onClear={() => session.clear()} />}
    </>
  );
}
