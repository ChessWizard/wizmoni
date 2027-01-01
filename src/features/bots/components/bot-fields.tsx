'use client';

import type { AddressForm, AnswerLength, BotActions, BotConfig, BotLanguage, EmojiUse, Tone, UnknownPolicy } from '@/core/bots/model';
import { ADDRESS_FORMS, ANSWER_LENGTHS, BOT_ACTIONS, BOT_LANGUAGES, BOT_MESSAGE_MAX, EMOJI_USES, TONES, UNKNOWN_POLICIES } from '@/core/bots/model';
import type { Language } from '@/core/languages/model';
import { LANGUAGES, LANGUAGE_INFO, orderedLanguages } from '@/core/languages/model';
import { useTranslator } from '@/shared/i18n/provider';
import { ClaudeTextarea } from '@/shared/ui/claude-text';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { SentWithEveryMessage } from './bot-limits';

export type BehaviourConfig = Pick<BotConfig, 'language' | 'languages' | 'primaryLanguage' | 'tone' | 'addressForm' | 'emoji' | 'answerLength' | 'unknownPolicy' | 'handoffMessage' | 'avoid' | 'actions'>;

export function BotBehaviourFields({ config, external, actions = BOT_ACTIONS, onChange }: { config: BehaviourConfig; external: boolean; actions?: readonly BotActions[]; onChange: (change: Partial<BehaviourConfig>) => void }) {
  const t = useTranslator();
  const primaryChoices = config.languages.length ? config.languages : LANGUAGES;
  const toggleLanguage = (code: Language, on: boolean) => {
    const languages = orderedLanguages(on ? [...config.languages, code] : config.languages.filter((value) => value !== code));
    onChange({ languages, primaryLanguage: languages.length && (!config.primaryLanguage || !languages.includes(config.primaryLanguage)) ? languages[0] : config.primaryLanguage });
  };
  return (
    <div className="form-grid">
      <div className="field">
        <label htmlFor="bot-language">{t('bots.field.language')}</label>
        <SelectBox id="bot-language" className="select" value={config.language} onChange={(event) => onChange({ language: event.target.value as BotLanguage })}>
          {BOT_LANGUAGES.map((value) => (
            <option key={value} value={value}>
              {value === 'auto' ? t('bots.language.auto') : t('bots.language.fixed', { language: t(`language.${value}`) })}
            </option>
          ))}
        </SelectBox>
        <span className="hint">{t(config.language === 'auto' ? 'bots.language.autoHint' : 'bots.language.fixedHint')}</span>
      </div>
      {config.language === 'auto' ? (
        <div className="field">
          <label htmlFor="bot-primary">{t('bots.field.primaryLanguage')}</label>
          <SelectBox id="bot-primary" className="select" value={config.primaryLanguage ?? ''} onChange={(event) => onChange({ primaryLanguage: (event.target.value || null) as Language | null })}>
            {config.languages.length ? null : <option value="">{t('bots.language.noPrimary')}</option>}
            {primaryChoices.map((code) => (
              <option key={code} value={code}>
                {LANGUAGE_INFO[code].native}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('bots.field.primaryLanguageHint')}</span>
        </div>
      ) : null}
      {config.language === 'auto' ? (
        <fieldset className="field full bot-group">
          <legend className="label">{t('bots.field.languages')}</legend>
          <div className="bot-langs">
            {LANGUAGES.map((code) => (
              <label key={code} className="check">
                <input type="checkbox" checked={config.languages.includes(code)} onChange={(event) => toggleLanguage(code, event.target.checked)} />
                <bdi lang={code}>{LANGUAGE_INFO[code].native}</bdi>
              </label>
            ))}
          </div>
          <span className="hint">{t(config.languages.length ? 'bots.field.languagesSome' : 'bots.field.languagesAll')}</span>
        </fieldset>
      ) : null}
      <div className="field">
        <span className="label">{t('bots.field.tone')}</span>
        <Segmented<Tone> value={config.tone} onChange={(tone) => onChange({ tone })} options={TONES.map((value) => ({ value, label: t(`bots.tone.${value}`) }))} />
      </div>
      <div className="field">
        <span className="label">{t('bots.field.addressForm')}</span>
        <Segmented<AddressForm> value={config.addressForm} onChange={(addressForm) => onChange({ addressForm })} options={ADDRESS_FORMS.map((value) => ({ value, label: t(`bots.address.${value}`) }))} />
        <span className="hint">{t(`bots.address.${config.addressForm}Hint`)}</span>
      </div>
      <div className="field">
        <span className="label">{t('bots.field.emoji')}</span>
        <Segmented<EmojiUse> value={config.emoji} onChange={(emoji) => onChange({ emoji })} options={EMOJI_USES.map((value) => ({ value, label: t(`bots.emoji.${value}`) }))} />
      </div>
      <div className="field">
        <span className="label">{t('bots.field.length')}</span>
        <Segmented<AnswerLength> value={config.answerLength} onChange={(answerLength) => onChange({ answerLength })} options={ANSWER_LENGTHS.map((value) => ({ value, label: t(`bots.length.${value}`) }))} />
      </div>
      <div className="field">
        <span className="label">{t('bots.field.unknown')}</span>
        <Segmented<UnknownPolicy> value={config.unknownPolicy} onChange={(unknownPolicy) => onChange({ unknownPolicy })} options={UNKNOWN_POLICIES.map((value) => ({ value, label: t(`bots.unknown.${value}`) }))} />
        <span className="hint">{t(`bots.unknown.${config.unknownPolicy}Hint`)}</span>
      </div>
      {config.unknownPolicy === 'handoff' ? (
        <div className="field full">
          <label htmlFor="bot-handoff">{t('bots.field.handoffMessage')}</label>
          <input id="bot-handoff" className="input" value={config.handoffMessage} maxLength={BOT_MESSAGE_MAX} onChange={(event) => onChange({ handoffMessage: event.target.value })} placeholder={t('bots.defaults.handoff')} required />
          <span className="hint">{t('bots.field.handoffHint')}</span>
        </div>
      ) : null}
      <div className="field full">
        <label htmlFor="bot-avoid">{t('bots.field.avoid')}</label>
        <ClaudeTextarea id="bot-avoid" className="input" rows={3} value={config.avoid} onChange={(event) => onChange({ avoid: event.target.value })} placeholder={t('bots.field.avoidPlaceholder')} />
        <span className="hint">
          {t('bots.field.avoidHint')}
          <SentWithEveryMessage characters={config.avoid.length} />
        </span>
      </div>
      <div className="field full">
        <span className="label">{t('bots.field.actions')}</span>
        {external ? (
          <span className="hint">{t('bots.actions.externalHint')}</span>
        ) : (
          <>
            <Segmented<BotActions> value={config.actions} onChange={(value) => onChange({ actions: value })} options={actions.map((value) => ({ value, label: t(`bots.actions.${value}`) }))} />
            <span className="hint">{t(`bots.actions.${config.actions}Hint`)}</span>
          </>
        )}
      </div>
    </div>
  );
}
