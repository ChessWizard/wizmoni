'use client';

import type { SdkSubject, SubjectKind } from '@/core/sdk/setup';
import type { SdkChoice, SdkOrigin } from '@/core/sdk/versions';
import { useTranslator } from '@/shared/i18n/provider';
import type { Translator } from '@/shared/i18n/translate';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { SdkVersions } from '../lib/use-sdk';

const ORIGINS: readonly SdkOrigin[] = ['published', 'shipped'];

export function versionName(choice: SdkChoice, t: Translator): string {
  const tags = choice.tags.length ? choice.tags.join(', ') : choice.origin === 'shipped' ? t('sdk.origin.shippedShort') : '';
  return tags ? `${choice.version} · ${tags}` : choice.version;
}

export function VersionPicker({ versions, choice, onPick, id = 'sdk-version' }: { versions: SdkVersions; choice: SdkChoice | null; onPick: (key: string) => void; id?: string }) {
  const t = useTranslator();
  return (
    <div className="sdk-pick">
      <label htmlFor={id}>{t('sdk.version')}</label>
      <SelectBox id={id} className="select select-sm" value={choice?.key ?? ''} disabled={!choice} aria-label={t('sdk.version')} onChange={(event) => onPick(event.target.value)}>
        {choice ? null : <option value="">{t('sdk.version.reading')}</option>}
        {ORIGINS.map((origin) => {
          const rows = versions.choices.filter((item) => item.origin === origin);
          return rows.length ? (
            <optgroup key={origin} label={t(`sdk.origin.${origin}`)}>
              {rows.map((item) => (
                <option key={item.key} value={item.key}>
                  {versionName(item, t)}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </SelectBox>
    </div>
  );
}

const ORIGIN_TONE: Record<SdkOrigin, Tone> = { published: 'ok', shipped: 'info' };

export function OriginChip({ origin }: { origin: SdkOrigin }) {
  const t = useTranslator();
  return (
    <Chip tone={ORIGIN_TONE[origin]} title={t(`sdk.origin.${origin}Hint`)}>
      {t(`sdk.origin.${origin}`)}
    </Chip>
  );
}

/** Whose chat is shown: one of the bots here, or the made-up shop. */
export function BotPicker({ bots, value, onPick, id = 'sdk-bot' }: { bots: readonly SdkSubject[]; value: string | null; onPick: (id: string | null) => void; id?: string }) {
  const t = useTranslator();
  return (
    <div className="sdk-pick">
      <label htmlFor={id}>{t('sdk.bot')}</label>
      <SelectBox id={id} className="select select-sm" value={value ?? ''} aria-label={t('sdk.bot')} onChange={(event) => onPick(event.target.value || null)}>
        <option value="">{t('sdk.bot.sample')}</option>
        {bots.map((bot) => (
          <option key={bot.id} value={bot.id}>
            {bot.isWebOn && bot.isOn ? bot.name : t('sdk.bot.off', { name: bot.name })}
          </option>
        ))}
      </SelectBox>
    </div>
  );
}

type Picker = typeof BotPicker;
const SUBJECT_PICKERS: Partial<Record<SubjectKind, Picker>> = { bot: BotPicker };

export function SubjectPicker({ kind, subjects, value, onPick }: { kind: SubjectKind | null; subjects: readonly SdkSubject[]; value: string | null; onPick: (id: string | null) => void }) {
  const Chosen = kind ? SUBJECT_PICKERS[kind] : undefined;
  return Chosen ? <Chosen bots={subjects.filter((item) => item.kind === kind)} value={value} onPick={onPick} /> : null;
}
