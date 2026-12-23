'use client';

import { useId } from 'react';
import type { FlowForm, FlowSettings, OffPolicy } from '@/core/botflow/model';
import { FLOW_DESCRIPTION_MAX, FLOW_NAME_MAX, FLOW_WHEN_MAX, MAX_WORDS, OFF_POLICIES, WA } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';
import { stepName } from './bits';
import { AreaField, CheckField, Fold, Labelled, LineField, PickField, WordsField } from './fields';
import { TimeoutInput } from './message-fields';

export function SettingsForm({ form, onForm, onSettings, onStart }: { form: FlowForm; onForm: (patch: Partial<Pick<FlowForm, 'name' | 'description'>>, tag: string) => void; onSettings: (patch: Partial<FlowSettings>, tag?: string) => void; onStart: (id: string) => void }) {
  const t = useTranslator();
  const startId = useId();
  const menuId = useId();
  const { settings, steps, start } = form.definition;
  return (
    <div className="bf-form">
      <section className="bf-block">
        <h4>{t('botflow.settings.startTitle')}</h4>
        <WordsField label={t('botflow.settings.words')} help={t('botflow.settings.wordsHelp')} hint={t('botflow.settings.wordsHint')} placeholder={t('botflow.settings.wordsPlaceholder')} value={settings.words} max={MAX_WORDS} onChange={(words) => onSettings({ words })} />
        <CheckField label={t('botflow.settings.contains')} hint={t('botflow.settings.containsHint')} checked={settings.match === 'contains'} onChange={(on) => onSettings({ match: on ? 'contains' : 'exact' })} />
        <AreaField label={t('botflow.settings.when')} help={t('botflow.settings.whenHelp')} variables={false} rows={2} value={settings.when} max={FLOW_WHEN_MAX} placeholder={t('botflow.settings.whenPlaceholder')} onChange={(when) => onSettings({ when: when.slice(0, FLOW_WHEN_MAX) }, 'when')} />
        <CheckField label={t('botflow.settings.offer')} hint={t('botflow.settings.offerHint')} checked={settings.offer} onChange={(offer) => onSettings({ offer })} />
        {settings.offer ? (
          <div className="bf-pair">
            <LineField label={t('botflow.settings.label')} variables={false} value={settings.label} max={WA.button} placeholder={form.name.slice(0, WA.button)} onChange={(label) => onSettings({ label }, 'label')} />
            <LineField label={t('botflow.settings.hint')} variables={false} value={settings.hint} max={WA.rowText} onChange={(hint) => onSettings({ hint }, 'hint')} />
          </div>
        ) : null}
        <Labelled label={t('botflow.settings.firstStep')} htmlFor={startId}>
          <SelectBox id={startId} className="select" value={start} onChange={(event) => onStart(event.target.value)}>
            {steps.map((step) => (
              <option key={step.id} value={step.id}>
                {stepName(step, t)}
              </option>
            ))}
          </SelectBox>
        </Labelled>
      </section>
      <section className="bf-block">
        <h4>{t('botflow.settings.talkTitle')}</h4>
        <PickField<OffPolicy> label={t('botflow.settings.off')} help={t('botflow.settings.offHelp')} value={settings.off} options={OFF_POLICIES.map((off) => ({ value: off, label: t(`botflow.settings.offs.${off}`) }))} onChange={(off) => onSettings({ off })} />
        <AreaField label={t('botflow.settings.offText')} help={t('botflow.settings.offTextHelp')} rows={2} value={settings.offText} max={1000} placeholder={t('botflow.word.pick')} onChange={(offText) => onSettings({ offText }, 'offText')} />
        <Labelled label={t('botflow.settings.idle')} help={t('botflow.settings.idleHelp')}>
          <TimeoutInput minutes={settings.idleMinutes} onChange={(idleMinutes) => onSettings({ idleMinutes: Math.max(5, idleMinutes) }, 'idle')} />
        </Labelled>
      </section>
      <section className="bf-block">
        <h4>{t('botflow.settings.wordsTitle')}</h4>
        <p className="hint">{t('botflow.settings.wordsNote')}</p>
        <WordsField label={t('botflow.settings.menuWords')} placeholder={t('botflow.starter.words.menu')} value={settings.menuWords} max={MAX_WORDS} onChange={(menuWords) => onSettings({ menuWords })} />
        <Labelled label={t('botflow.settings.menuTo')} help={t('botflow.settings.menuToHelp')} htmlFor={menuId}>
          <SelectBox id={menuId} className="select" value={settings.menuTo} onChange={(event) => onSettings({ menuTo: event.target.value })}>
            <option value="">{t('botflow.settings.menuFirst')}</option>
            {steps.map((step) => (
              <option key={step.id} value={step.id}>
                {stepName(step, t)}
              </option>
            ))}
          </SelectBox>
        </Labelled>
        <WordsField label={t('botflow.settings.backWords')} placeholder={t('botflow.starter.words.back')} value={settings.backWords} max={MAX_WORDS} onChange={(backWords) => onSettings({ backWords })} />
        <WordsField label={t('botflow.settings.stopWords')} placeholder={t('botflow.starter.words.stop')} value={settings.stopWords} max={MAX_WORDS} onChange={(stopWords) => onSettings({ stopWords })} />
        <AreaField label={t('botflow.settings.stopText')} rows={2} value={settings.stopText} max={1000} placeholder={t('botflow.word.stopped')} onChange={(stopText) => onSettings({ stopText }, 'stopText')} />
      </section>
      <Fold title={t('botflow.settings.about')}>
        <LineField label={t('botflow.settings.name')} variables={false} value={form.name} max={FLOW_NAME_MAX} onChange={(name) => onForm({ name: name.slice(0, FLOW_NAME_MAX) }, 'flowName')} />
        <AreaField label={t('botflow.settings.description')} help={t('botflow.settings.descriptionHelp')} variables={false} rows={2} value={form.description} max={FLOW_DESCRIPTION_MAX} onChange={(description) => onForm({ description: description.slice(0, FLOW_DESCRIPTION_MAX) }, 'flowDescription')} />
      </Fold>
    </div>
  );
}
