'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { sharedSizes } from '@/core/bots/limits';
import type { Audience, BotConfig, BotPurpose } from '@/core/bots/model';
import { AUDIENCES, BOT_DESCRIPTION_MAX, BOT_MESSAGE_MAX, BOT_NAME_MAX, BOT_PURPOSES, PURPOSE_SHAPES } from '@/core/bots/model';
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
import { ClaudeTextarea } from '@/shared/ui/claude-text';
import { saveBotAction } from '../actions';
import { presetPersona } from './bot-bits';
import { BotBehaviourFields } from './bot-fields';
import { BotLimitFields, SentWithEveryMessage } from './bot-limits';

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
            <ClaudeTextarea id="bot-persona" className="input" rows={7} value={config.persona} onChange={(event) => set('persona', event.target.value)} placeholder={t('bots.field.personaPlaceholder')} />
            <span className="hint">
              {t('bots.field.personaHint')}
              <SentWithEveryMessage characters={config.persona.length} />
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
          <BotBehaviourFields config={config} external={external} onChange={(change) => setConfig((current) => ({ ...current, ...change }))} />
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
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={config.files} onChange={(event) => set('files', event.target.checked)} />
              {t('bots.field.files')}
            </label>
            <span className="hint">{t('bots.field.filesHint', sharedSizes(config.limits))}</span>
          </div>
          <BotLimitFields limits={config.limits} files={config.files} onChange={(limits) => set('limits', limits)} />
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
