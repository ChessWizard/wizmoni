'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { AddressForm, AnswerLength, Audience, BotActions, BotConfig, BotLanguage, BotPurpose, EmojiUse, Tone, UnknownPolicy } from '@/core/bots/model';
import { ADDRESS_FORMS, ANSWER_LENGTHS, AUDIENCES, BOT_ACTIONS, BOT_AVOID_MAX, BOT_DESCRIPTION_MAX, BOT_LANGUAGES, BOT_MESSAGE_MAX, BOT_NAME_MAX, BOT_PERSONA_MAX, BOT_PURPOSES, EMOJI_USES, PURPOSE_SHAPES, TONES, UNKNOWN_POLICIES } from '@/core/bots/model';
import type { Language } from '@/core/languages/model';
import { LANGUAGES, LANGUAGE_INFO, orderedLanguages } from '@/core/languages/model';
import type { Effort } from '@/core/claude/prompts';
import { EFFORTS } from '@/core/claude/prompts';
import type { BotRecord } from '@/services/bots/repo';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Segmented } from '@/shared/ui/interactive';
import { Icon } from '@/shared/ui/icons';
import { Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { useModelChoice } from '@/features/assistant/components/ask-claude';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { saveBotAction } from '../actions';
import { presetPersona } from './bot-bits';

export function BotIdentity({ bot }: { bot: BotRecord }) {
  const t = useTranslator();
  const choice = useModelChoice();
  const [name, setName] = useState(bot.name);
  const [description, setDescription] = useState(bot.description);
  const [purpose, setPurpose] = useState<BotPurpose>(bot.purpose);
  const [audience, setAudience] = useState<Audience>(bot.audience);
  const [config, setConfig] = useState<BotConfig>(bot.config);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof BotConfig>(key: K, value: BotConfig[K]) => setConfig((current) => ({ ...current, [key]: value }));
  const external = audience === 'external';
  const toggleLanguage = (code: Language, on: boolean) =>
    setConfig((current) => {
      const languages = orderedLanguages(on ? [...current.languages, code] : current.languages.filter((value) => value !== code));
      const primaryLanguage = languages.length && (!current.primaryLanguage || !languages.includes(current.primaryLanguage)) ? languages[0] : current.primaryLanguage;
      return { ...current, languages, primaryLanguage };
    });
  const primaryChoices = config.languages.length ? config.languages : LANGUAGES;

  const applyPurpose = (value: BotPurpose) => {
    const shape = PURPOSE_SHAPES[value];
    const previousPersona = presetPersona(t, purpose);
    setPurpose(value);
    setAudience(shape.audience);
    setConfig((current) => ({
      ...current,
      tone: shape.tone,
      answerLength: shape.answerLength,
      unknownPolicy: shape.unknownPolicy,
      handoffMessage: shape.unknownPolicy === 'handoff' && !current.handoffMessage ? t('bots.defaults.handoff') : current.handoffMessage,
      actions: shape.audience === 'external' ? 'none' : shape.actions,
      persona: !current.persona.trim() || current.persona === previousPersona ? presetPersona(t, value) : current.persona,
    }));
  };

  const save = () =>
    start(async () => {
      const next = { ...config, actions: external ? ('none' as const) : config.actions, model: config.model || null, effort: config.effort || null };
      setResult(await saveBotAction(bot.id, { name, description, purpose, audience, enabled: bot.enabled, config: next }));
    });

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Notice>
        <span className="row wrap bot-claude-callout">
          <Icon name="assistant" size={16} />
          <span>{t('bots.design.callout')}</span>
          <Link href={`/bots/${bot.id}?tab=claude`}>{t('bots.design.calloutLink')}</Link>
        </span>
      </Notice>
      <Panel title={t('bots.identity.title')} icon="bot">
        <div className="form">
          <p className="small muted">{t('bots.identity.lede', { name: name.trim() || bot.name })}</p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="bot-name">{t('bots.field.name')}</label>
              <input id="bot-name" className="input" value={name} maxLength={BOT_NAME_MAX} onChange={(event) => setName(event.target.value)} required />
              <span className="hint">{t('bots.field.nameHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="bot-description">{t('bots.field.description')}</label>
              <input id="bot-description" className="input" value={description} maxLength={BOT_DESCRIPTION_MAX} onChange={(event) => setDescription(event.target.value)} placeholder={t('bots.field.descriptionPlaceholder')} />
              <span className="hint">{t('bots.field.descriptionHint')}</span>
            </div>
          </div>
          <fieldset className="bot-group stack-xs">
            <legend className="label">{t('bots.field.purpose')}</legend>
            <span className="hint">{t('bots.field.purposeApply')}</span>
            <div className="bot-presets">
              {BOT_PURPOSES.map((value) => (
                <button key={value} type="button" className={`bot-preset${purpose === value ? ' is-on' : ''}`} aria-pressed={purpose === value} onClick={() => applyPurpose(value)}>
                  <strong className="small">{t(`bots.purpose.${value}`)}</strong>
                  <span className="xs muted">{t(`bots.purpose.${value}Hint`)}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <span className="label">{t('bots.field.audience')}</span>
            <Segmented<Audience> value={audience} onChange={setAudience} options={AUDIENCES.map((value) => ({ value, label: t(`bots.audience.${value}`) }))} />
            <span className="hint">{t(`bots.audience.${audience}Hint`)}</span>
          </div>
          <div className="field">
            <label htmlFor="bot-persona">{t('bots.field.persona')}</label>
            <textarea id="bot-persona" className="input" rows={7} maxLength={BOT_PERSONA_MAX} value={config.persona} onChange={(event) => set('persona', event.target.value)} placeholder={t('bots.field.personaPlaceholder')} />
            <span className="hint">
              {t('bots.field.personaHint')} · {config.persona.length}/{BOT_PERSONA_MAX}
            </span>
          </div>
          <div className="field">
            <label htmlFor="bot-greeting">{t('bots.field.greeting')}</label>
            <input id="bot-greeting" className="input" value={config.greeting} maxLength={BOT_MESSAGE_MAX} onChange={(event) => set('greeting', event.target.value)} placeholder={t('bots.field.greetingPlaceholder', { name: name.trim() || bot.name })} />
            <span className="hint">{t('bots.field.greetingHint')}</span>
          </div>
        </div>
      </Panel>

      <Panel title={t('bots.behaviour.title')} icon="settings">
        <div className="form">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="bot-language">{t('bots.field.language')}</label>
              <SelectBox id="bot-language" className="select" value={config.language} onChange={(event) => set('language', event.target.value as BotLanguage)}>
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
                <SelectBox id="bot-primary" className="select" value={config.primaryLanguage ?? ''} onChange={(event) => set('primaryLanguage', (event.target.value || null) as Language | null)}>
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
              <Segmented<Tone> value={config.tone} onChange={(value) => set('tone', value)} options={TONES.map((value) => ({ value, label: t(`bots.tone.${value}`) }))} />
            </div>
            <div className="field">
              <span className="label">{t('bots.field.addressForm')}</span>
              <Segmented<AddressForm> value={config.addressForm} onChange={(value) => set('addressForm', value)} options={ADDRESS_FORMS.map((value) => ({ value, label: t(`bots.address.${value}`) }))} />
              <span className="hint">{t(`bots.address.${config.addressForm}Hint`)}</span>
            </div>
            <div className="field">
              <span className="label">{t('bots.field.emoji')}</span>
              <Segmented<EmojiUse> value={config.emoji} onChange={(value) => set('emoji', value)} options={EMOJI_USES.map((value) => ({ value, label: t(`bots.emoji.${value}`) }))} />
            </div>
            <div className="field">
              <span className="label">{t('bots.field.length')}</span>
              <Segmented<AnswerLength> value={config.answerLength} onChange={(value) => set('answerLength', value)} options={ANSWER_LENGTHS.map((value) => ({ value, label: t(`bots.length.${value}`) }))} />
            </div>
            <div className="field">
              <span className="label">{t('bots.field.unknown')}</span>
              <Segmented<UnknownPolicy> value={config.unknownPolicy} onChange={(value) => set('unknownPolicy', value)} options={UNKNOWN_POLICIES.map((value) => ({ value, label: t(`bots.unknown.${value}`) }))} />
              <span className="hint">{t(`bots.unknown.${config.unknownPolicy}Hint`)}</span>
            </div>
            {config.unknownPolicy === 'handoff' ? (
              <div className="field full">
                <label htmlFor="bot-handoff">{t('bots.field.handoffMessage')}</label>
                <input id="bot-handoff" className="input" value={config.handoffMessage} maxLength={BOT_MESSAGE_MAX} onChange={(event) => set('handoffMessage', event.target.value)} placeholder={t('bots.defaults.handoff')} required />
                <span className="hint">{t('bots.field.handoffHint')}</span>
              </div>
            ) : null}
            <div className="field full">
              <label htmlFor="bot-avoid">{t('bots.field.avoid')}</label>
              <textarea id="bot-avoid" className="input" rows={3} maxLength={BOT_AVOID_MAX} value={config.avoid} onChange={(event) => set('avoid', event.target.value)} placeholder={t('bots.field.avoidPlaceholder')} />
              <span className="hint">
                {t('bots.field.avoidHint')} · {config.avoid.length}/{BOT_AVOID_MAX}
              </span>
            </div>
            <div className="field full">
              <span className="label">{t('bots.field.actions')}</span>
              {external ? (
                <span className="hint">{t('bots.actions.externalHint')}</span>
              ) : (
                <>
                  <Segmented<BotActions> value={config.actions} onChange={(value) => set('actions', value)} options={BOT_ACTIONS.map((value) => ({ value, label: t(`bots.actions.${value}`) }))} />
                  <span className="hint">{t(`bots.actions.${config.actions}Hint`)}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </Panel>

      <Panel title={t('bots.engine.title')} icon="assistant">
        <div className="form">
          <p className="small muted">{t('bots.engine.lede')}</p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="bot-model">{t('bots.field.model')}</label>
              <SelectBox id="bot-model" className="select" value={config.model ?? ''} onChange={(event) => set('model', event.target.value || null)}>
                <option value="">{t('bots.field.modelDefault')}</option>
                {config.model && !choice.options.some((option) => option.id === config.model) ? <option value={config.model}>{config.model}</option> : null}
                {choice.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="bot-effort">{t('bots.field.effort')}</label>
              <SelectBox id="bot-effort" className="select" value={config.effort ?? ''} onChange={(event) => set('effort', (event.target.value || null) as Effort | null)}>
                <option value="">{t('bots.field.modelDefault')}</option>
                {EFFORTS.map((value) => (
                  <option key={value} value={value}>
                    {t(`settings.effort.${value}` as MessageKey)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="bot-daily">{t('bots.field.daily')}</label>
              <input id="bot-daily" className="input" type="number" min={1} max={100000} value={config.dailyMessages} onChange={(event) => set('dailyMessages', Math.max(1, Math.min(100_000, Number(event.target.value) || 1)))} />
              <span className="hint">{t('bots.field.dailyHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="bot-contact-daily">{t('bots.field.contactDaily')}</label>
              <input id="bot-contact-daily" className="input" type="number" min={1} max={10000} value={config.contactDailyMessages} onChange={(event) => set('contactDailyMessages', Math.max(1, Math.min(10_000, Number(event.target.value) || 1)))} />
              <span className="hint">{t('bots.field.contactDailyHint')}</span>
            </div>
          </div>
        </div>
      </Panel>

      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || !name.trim()}>
          {t('common.save')}
        </button>
        <FormResultLine result={result} />
      </div>
    </form>
  );
}
