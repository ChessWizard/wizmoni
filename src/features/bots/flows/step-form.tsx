'use client';

import { useId, useState, useTransition } from 'react';
import type { AskType, ClaudeUse, FieldType, FlowAssign, FlowRule, FlowStep, FormField, RuleOp, StepOf, WaitFor } from '@/core/botflow/model';
import { ASK_TYPES, CLAUDE_USES, FIELD_TYPES, MARK_MAX, REQUEST_METHODS, RULE_OPS, STEP_NAME_MAX, SYSTEM_VARS, TEMPLATE_CATEGORIES, VALUE_TYPES, VAR_NAME, WA, WAIT_FOR, WAIT_UNITS, freeId, optionsOf, varFrom, waitsForChoice } from '@/core/botflow/model';
import { plainValue } from '@/core/botflow/text';
import { sampleValues } from '@/core/botflow/templates';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { TriedRequest } from '../flow-actions';
import { tryFlowRequestAction } from '../flow-actions';
import { errorText } from './bits';
import type { StepChange } from './context';
import { useEditing } from './context';
import { AddRow, AreaField, CheckField, Fold, Labelled, LimitField, LineField, NumberField, PickField, RowTools, TargetField, moved, replaced, without } from './fields';
import { ActionFields, CardList, FailFields, HeaderFields, OptionList, Picker, TemplateButtons } from './message-fields';

type Props<K extends FlowStep['kind']> = { step: StepOf<K>; change: StepChange<StepOf<K>> };

const LANGUAGE_CODES = ['tr', 'en', 'en_US', 'en_GB', 'de', 'fr', 'es', 'it', 'nl', 'ru', 'ar', 'az', 'pt_BR'];

export function NameInput({ value, onChange, label, help, required = false }: { value: string; onChange: (value: string) => void; label: string; help?: string; required?: boolean }) {
  const id = useId();
  const t = useTranslator();
  const wrong = value !== '' && !VAR_NAME.test(value);
  return (
    <Labelled label={label} help={help} htmlFor={id}>
      <input id={id} className="input mono" value={value} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-invalid={wrong} placeholder={required ? '' : t('botflow.form.notSaved')} onChange={(event) => onChange(event.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 40))} />
      {wrong ? <span className="error-text xs">{t('botflow.error.variable')}</span> : null}
    </Labelled>
  );
}

function MessageForm({ step, change }: Props<'message'>) {
  const t = useTranslator();
  const chooses = waitsForChoice(step);
  return (
    <>
      <AreaField rich label={t('botflow.form.text')} value={step.text} rows={4} max={step.action.type === 'none' || step.action.type === 'list' ? WA.text : WA.body} placeholder={t('botflow.form.textPlaceholder')} onChange={(text) => change({ text }, 'text')} />
      <ActionFields step={step} change={change} />
      <Fold title={t('botflow.form.extras')} open={step.header.kind !== 'none' || Boolean(step.footer)}>
        <HeaderFields header={step.header} onChange={(header) => change({ header }, 'header')} />
        <LineField label={t('botflow.form.footer')} value={step.footer} max={WA.footer} onChange={(footer) => change({ footer }, 'footer')} />
      </Fold>
      {chooses ? <NameInput label={t('botflow.form.saveChoice')} help={t('botflow.form.saveHelp')} value={step.saveAs} onChange={(saveAs) => change({ saveAs }, 'saveAs')} /> : <TargetField label={t(step.action.type === 'products' ? 'botflow.form.nextOrder' : 'botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />}
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

const ASK_ICON: Record<AskType, IconName> = { text: 'edit', number: 'code', email: 'message', phone: 'phone', date: 'calendar', link: 'link', photo: 'image', location: 'location', contact: 'users' };

function AskForm({ step, change }: Props<'ask'>) {
  const t = useTranslator();
  return (
    <>
      <AreaField rich label={t('botflow.form.question')} value={step.text} max={step.type === 'location' ? WA.body : WA.text} onChange={(text) => change({ text }, 'text')} />
      <Picker label={t('botflow.form.answerType')} value={step.type} options={ASK_TYPES.map((type) => ({ value: type, label: t(`botflow.ask.${type}`), icon: ASK_ICON[type] }))} onChange={(type) => change({ type, min: null, max: null })} />
      <NameInput label={t('botflow.form.saveAnswer')} help={t('botflow.form.saveHelp')} value={step.saveAs} onChange={(saveAs) => change({ saveAs }, 'saveAs')} />
      {step.type === 'text' || step.type === 'number' ? (
        <div className="bf-pair">
          <LimitField label={t(step.type === 'text' ? 'botflow.form.minLength' : 'botflow.form.min')} value={step.min} onChange={(min) => change({ min }, 'min')} />
          <LimitField label={t(step.type === 'text' ? 'botflow.form.maxLength' : 'botflow.form.max')} value={step.max} onChange={(max) => change({ max }, 'max')} />
        </div>
      ) : null}
      <AreaField label={t('botflow.form.retry')} rows={2} value={step.retry} max={1000} placeholder={t(`botflow.word.${({ text: 'retryText', number: 'retryNumber', email: 'retryEmail', phone: 'retryPhone', date: 'retryDate', link: 'retryLink', photo: 'retryPhoto', location: 'retryLocation', contact: 'retryContact' } as const)[step.type]}`)} onChange={(retry) => change({ retry }, 'retry')} />
      <TargetField label={t('botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
      {step.onFail ? <NumberField label={t('botflow.form.tries')} value={step.tries} min={1} max={10} onChange={(tries) => change({ tries }, 'tries')} /> : null}
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

function FieldEditor({ field, index, count, taken, onChange, onMove, onRemove }: { field: FormField; index: number; count: number; taken: readonly string[]; onChange: (field: FormField, tag?: string) => void; onMove: (to: number) => void; onRemove: () => void }) {
  const t = useTranslator();
  const choices = field.type === 'choice' || field.type === 'choices';
  return (
    <div className="bf-option">
      <div className="bf-option-head">
        <span className="bf-num">{index + 1}</span>
        <input className="input" value={field.label} aria-label={t('botflow.form.fieldLabel')} placeholder={t('botflow.form.fieldLabel')} onChange={(event) => onChange({ ...field, label: event.target.value }, 'label')} />
        <RowTools index={index} count={count} label={field.label || field.id} onMove={onMove} onRemove={onRemove} />
      </div>
      <div className="bf-pair">
        <SelectBox className="select" value={field.type} aria-label={t('botflow.form.fieldType')} onChange={(event) => onChange({ ...field, type: event.target.value as FieldType, options: ['choice', 'choices'].includes(event.target.value) && !field.options.length ? [{ id: 'a', label: '' }, { id: 'b', label: '' }] : field.options })}>
          {FIELD_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`botflow.field.type.${type}`)}
            </option>
          ))}
        </SelectBox>
        <input className="input mono" value={field.id} aria-label={t('botflow.form.fieldName')} title={t('botflow.form.fieldName')} aria-invalid={!VAR_NAME.test(field.id) || taken.includes(field.id)} onChange={(event) => onChange({ ...field, id: event.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 40) }, 'id')} />
      </div>
      {choices ? (
        <div className="bf-choices">
          {field.options.map((option, at) => (
            <span key={option.id} className="bf-choice">
              <input className="input input-sm" value={option.label} aria-label={t('botflow.form.optionLabel', { number: at + 1 })} placeholder={t('botflow.form.optionPlaceholder')} onChange={(event) => onChange({ ...field, options: replaced(field.options, at, { ...option, label: event.target.value }) }, `option:${option.id}`)} />
              <button type="button" className="icon-btn" aria-label={t('botflow.field.remove', { name: option.label || String(at + 1) })} onClick={() => onChange({ ...field, options: without(field.options, at) })}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
          <AddRow disabled={field.options.length >= 20} onClick={() => onChange({ ...field, options: [...field.options, { id: freeId(field.options.map((option) => option.id), 'option'), label: '' }] })}>
            {t('botflow.form.addChoice')}
          </AddRow>
        </div>
      ) : null}
      <CheckField label={t('botflow.form.required')} checked={field.required} onChange={(required) => onChange({ ...field, required })} />
    </div>
  );
}

function FormForm({ step, change, onSheet }: Props<'form'> & { onSheet: () => void }) {
  const t = useTranslator();
  const native = step.mode === 'native';
  const names = step.screens.flatMap((screen) => screen.fields.map((field) => field.id));
  const screens = step.screens.length ? step.screens : [{ title: '', text: '', button: '', fields: [] }];
  const setScreen = (index: number, patch: Partial<(typeof screens)[number]>, tag?: string) => change({ screens: replaced(screens, index, { ...screens[index], ...patch }) }, tag);
  return (
    <>
      <div className="field">
        <span className="label">{t('botflow.form.formMode')}</span>
        <Segmented
          value={step.mode}
          options={[
            { value: 'chat', label: t('botflow.form.formChat') },
            { value: 'native', label: t('botflow.form.formNative') },
          ]}
          onChange={(mode) => change({ mode })}
        />
        <span className="hint">{t(native ? 'botflow.form.formNativeHint' : 'botflow.form.formChatHint')}</span>
      </div>
      <AreaField rich label={t(native ? 'botflow.form.text' : 'botflow.form.formIntro')} value={step.text} max={native ? WA.body : WA.text} onChange={(text) => change({ text }, 'text')} />
      {native ? (
        <>
          <div className="bf-pair">
            <LineField label={t('botflow.form.formButton')} value={step.button} max={WA.formButton} variables={false} onChange={(button) => change({ button }, 'button')} />
            <LineField label={t('botflow.form.formId')} help={t('botflow.form.formIdHelp')} mono variables={false} value={step.formId} max={64} onChange={(formId) => change({ formId }, 'formId')} />
          </div>
          <CheckField label={t('botflow.form.draft')} hint={t('botflow.form.draftHint')} checked={step.draft} onChange={(draft) => change({ draft })} />
          <Fold title={t('botflow.form.extras')} open={step.header.kind !== 'none' || Boolean(step.footer)}>
            <HeaderFields header={step.header} kinds={['none', 'text', 'image', 'video', 'document']} onChange={(header) => change({ header }, 'header')} />
            <LineField label={t('botflow.form.footer')} value={step.footer} max={WA.footer} onChange={(footer) => change({ footer }, 'footer')} />
          </Fold>
        </>
      ) : null}
      <div className="bf-options">
        <span className="label">{t('botflow.form.fields')}</span>
        {screens.map((screen, index) => (
          <div key={index} className={native ? 'bf-screen' : 'bf-section'}>
            {native ? (
              <>
                <div className="bf-option-head">
                  <span className="bf-num">{index + 1}</span>
                  <input className="input" value={screen.title} aria-label={t('botflow.form.screenTitle')} placeholder={t('botflow.form.screenTitle')} onChange={(event) => setScreen(index, { title: event.target.value }, `screen:${index}:title`)} />
                  <RowTools index={index} count={screens.length} label={screen.title || String(index + 1)} onMove={(to) => change({ screens: moved(screens, index, to) })} onRemove={screens.length > 1 ? () => change({ screens: without(screens, index) }) : undefined} />
                </div>
                <div className="bf-pair">
                  <input className="input input-sm" value={screen.text} aria-label={t('botflow.form.screenText')} placeholder={t('botflow.form.screenText')} onChange={(event) => setScreen(index, { text: event.target.value }, `screen:${index}:text`)} />
                  <input className="input input-sm" value={screen.button} aria-label={t('botflow.form.screenButton')} placeholder={t('botflow.form.screenButton')} onChange={(event) => setScreen(index, { button: event.target.value }, `screen:${index}:button`)} />
                </div>
              </>
            ) : null}
            {screen.fields.map((field, at) => (
              <FieldEditor key={at} field={field} index={at} count={screen.fields.length} taken={names.filter((name, position) => name === field.id && names.indexOf(name) !== position)} onChange={(next, tag) => setScreen(index, { fields: replaced(screen.fields, at, next) }, tag && `field:${index}:${at}:${tag}`)} onMove={(to) => setScreen(index, { fields: moved(screen.fields, at, to) })} onRemove={() => setScreen(index, { fields: without(screen.fields, at) })} />
            ))}
            <AddRow disabled={screen.fields.length >= 12} onClick={() => setScreen(index, { fields: [...screen.fields, { id: varFrom(freeId(names.map((name) => name.replace(/_/g, '-')), 'field'), `field_${names.length + 1}`), label: '', type: 'text', required: true, options: [] }] })}>
              {t('botflow.form.addField')}
            </AddRow>
          </div>
        ))}
        {native ? (
          <span className="row wrap">
            <AddRow disabled={screens.length >= 8} onClick={() => change({ screens: [...screens, { title: '', text: '', button: '', fields: [] }] })}>
              {t('botflow.form.addScreen')}
            </AddRow>
            <AddRow icon="code" onClick={onSheet}>
              {t('botflow.form.flowJson')}
            </AddRow>
          </span>
        ) : null}
      </div>
      <TargetField label={t('botflow.form.nextForm')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

function LanguageField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslator();
  const options = LANGUAGE_CODES.includes(value) ? LANGUAGE_CODES : [value, ...LANGUAGE_CODES];
  return <PickField label={t('botflow.form.language')} value={value} options={options.map((code) => ({ value: code, label: code }))} onChange={onChange} />;
}

function TemplateForm({ step, change, onSheet }: Props<'template'> & { onSheet: () => void }) {
  const t = useTranslator();
  const login = step.category === 'authentication';
  const chooses = waitsForChoice(step);
  const cards = step.cards.length > 0;
  const offer = Boolean(step.offer || step.offerMinutes);
  const showsNext = !chooses || step.buttons.some((button) => button.type === 'form' || button.type === 'contact');
  return (
    <>
      <p className="bf-note">
        {t('botflow.form.templateNote')}{' '}
        <button type="button" className="link-button" onClick={onSheet}>
          {t('botflow.form.templateSheet')}
        </button>
      </p>
      <LineField label={t('botflow.form.templateName')} mono variables={false} value={step.template} max={512} placeholder="order_update" onChange={(template) => change({ template: template.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '') }, 'template')} />
      <div className="bf-pair">
        <LanguageField value={step.language} onChange={(language) => change({ language })} />
        <PickField label={t('botflow.form.category')} value={step.category} options={TEMPLATE_CATEGORIES.map((category) => ({ value: category, label: t(`botflow.category.${category}`) }))} onChange={(category) => change({ category })} />
      </div>
      {login ? (
        <LineField label={t('botflow.form.loginCode')} help={t('botflow.form.loginCodeHelp')} value={step.code} max={WA.loginCode} onChange={(code) => change({ code }, 'code')} />
      ) : (
        <>
          <AreaField rich label={t('botflow.form.templateText')} help={t('botflow.form.templateTextHelp')} rows={4} value={step.text} max={offer ? WA.offerBody : WA.body} onChange={(text) => change({ text }, 'text')} />
          <Fold title={t('botflow.form.extras')} open={!cards && (step.header.kind !== 'none' || Boolean(step.footer))}>
            <HeaderFields header={step.header} kinds={['none', 'text', 'image', 'video', 'document']} onChange={(header) => change({ header }, 'header')} />
            <LineField label={t('botflow.form.footer')} value={step.footer} max={WA.footer} variables={false} onChange={(footer) => change({ footer }, 'footer')} />
          </Fold>
          {cards ? null : <TemplateButtons step={step} change={change} />}
          <Fold title={t('botflow.form.cards')} badge={step.cards.length || undefined} open={cards}>
            <p className="hint">{t('botflow.form.cardsHint')}</p>
            <CardList step={step.id} cards={step.cards} links={false} template values={Boolean(step.saveAs)} onChange={(next, tag) => change({ cards: next, ...(next.length && !step.cards.length ? { category: 'marketing', buttons: [], footer: '', header: { kind: 'none', text: '', url: '', filename: '' } } : {}) }, tag)} />
          </Fold>
          {cards ? null : (
            <Fold title={t('botflow.form.offer')} badge={offer ? t('botflow.form.on') : undefined} open={offer}>
              <p className="hint">{t('botflow.form.offerHint')}</p>
              <div className="bf-pair">
                <LineField label={t('botflow.form.offerText')} value={step.offer} max={WA.offerText} variables={false} onChange={(text) => change({ offer: text, ...(text && !step.offerMinutes ? { offerMinutes: 60, category: 'marketing' as const } : {}) }, 'offer')} />
                <NumberField label={t('botflow.form.offerMinutes')} value={step.offerMinutes} min={0} max={43_200} suffix={t('botflow.unit.minutesShort')} onChange={(offerMinutes) => change({ offerMinutes }, 'offerMinutes')} />
              </div>
            </Fold>
          )}
          <CheckField label={t('botflow.form.named')} hint={t('botflow.form.namedHint')} checked={step.named} onChange={(named) => change({ named })} />
        </>
      )}
      {chooses ? <NameInput label={t('botflow.form.saveChoice')} help={t('botflow.form.saveHelp')} value={step.saveAs} onChange={(saveAs) => change({ saveAs }, 'saveAs')} /> : null}
      {showsNext ? <TargetField label={t(chooses ? 'botflow.form.nextForm' : 'botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} /> : null}
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

function VariableSelect({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const t = useTranslator();
  const { variables } = useEditing();
  const known = !value || variables.includes(value) || (SYSTEM_VARS as readonly string[]).includes(value);
  return (
    <SelectBox className="select" value={value} aria-label={label} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('botflow.form.pickValue')}</option>
      {known ? null : <option value={value}>{value}</option>}
      {variables.length ? (
        <optgroup label={t('botflow.field.saved')}>
          {variables.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </optgroup>
      ) : null}
      <optgroup label={t('botflow.field.system')}>
        {SYSTEM_VARS.filter((name) => name !== 'event_link').map((name) => (
          <option key={name} value={name}>
            {t(`botflow.var.${name}`)}
          </option>
        ))}
      </optgroup>
    </SelectBox>
  );
}

function BranchForm({ step, change }: Props<'branch'>) {
  const t = useTranslator();
  const set = (index: number, patch: Partial<FlowRule>, tag?: string) => change({ rules: replaced(step.rules, index, { ...step.rules[index], ...patch }) }, tag);
  return (
    <>
      <p className="hint">{t('botflow.form.branchHint')}</p>
      <div className="bf-options">
        {step.rules.map((rule, index) => (
          <div key={rule.id} className="bf-option">
            <div className="bf-option-head">
              <span className="bf-num">{index + 1}</span>
              <input className="input" value={rule.label} aria-label={t('botflow.form.ruleLabel')} placeholder={t('botflow.form.ruleLabel')} onChange={(event) => set(index, { label: event.target.value }, `rule:${rule.id}`)} />
              <RowTools index={index} count={step.rules.length} label={rule.label || String(index + 1)} onMove={(to) => change({ rules: moved(step.rules, index, to) })} onRemove={() => change({ rules: without(step.rules, index) })} />
            </div>
            {rule.when.map((condition, at) => {
              const put = (patch: Partial<typeof condition>, tag?: string) => set(index, { when: replaced(rule.when, at, { ...condition, ...patch }) }, tag);
              const plain = condition.op === 'filled' || condition.op === 'empty';
              return (
                <div key={at} className="bf-condition">
                  {at ? (
                    <button type="button" className="chip-btn" title={t('botflow.form.allAny')} onClick={() => set(index, { all: !rule.all })}>
                      {t(rule.all ? 'botflow.form.and' : 'botflow.form.or')}
                    </button>
                  ) : null}
                  <VariableSelect label={t('botflow.form.conditionValue')} value={condition.name} onChange={(name) => put({ name })} />
                  <SelectBox className="select" value={condition.op} aria-label={t('botflow.form.conditionOp')} onChange={(event) => put({ op: event.target.value as RuleOp })}>
                    {RULE_OPS.map((op) => (
                      <option key={op} value={op}>
                        {t(`botflow.op.${op}`)}
                      </option>
                    ))}
                  </SelectBox>
                  {plain ? null : <input className="input" value={condition.value} aria-label={t('botflow.form.conditionWith')} placeholder={t(condition.op === 'oneof' ? 'botflow.form.conditionList' : 'botflow.form.conditionWith')} onChange={(event) => put({ value: event.target.value }, `when:${rule.id}:${at}`)} />}
                  {rule.when.length > 1 ? (
                    <button type="button" className="icon-btn" aria-label={t('botflow.form.removeCondition')} onClick={() => set(index, { when: without(rule.when, at) })}>
                      <Icon name="x" size={12} />
                    </button>
                  ) : null}
                </div>
              );
            })}
            <AddRow disabled={rule.when.length >= 10} onClick={() => set(index, { when: [...rule.when, { name: rule.when.at(-1)?.name ?? '', op: 'is', value: '' }] })}>
              {t('botflow.form.addCondition')}
            </AddRow>
            <div className="bf-option-to">
              <Icon name="chevron" size={12} />
              <TargetField compact label={t('botflow.form.optionTo', { label: rule.label || String(index + 1) })} step={step.id} exit={`rule:${rule.id}`} value={rule.to} onChange={(to) => set(index, { to })} />
            </div>
          </div>
        ))}
        <AddRow disabled={step.rules.length >= 20} onClick={() => change({ rules: [...step.rules, { id: freeId(step.rules.map((rule) => rule.id), 'rule'), label: '', all: true, when: [{ name: '', op: 'is', value: '' }], to: '' }] })}>
          {t('botflow.form.addRule')}
        </AddRow>
      </div>
      <TargetField label={t('botflow.form.otherwiseTo')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
    </>
  );
}

function SetForm({ step, change }: Props<'set'>) {
  const t = useTranslator();
  const set = (index: number, patch: Partial<FlowAssign>, tag?: string) => change({ values: replaced(step.values, index, { ...step.values[index], ...patch }) }, tag);
  return (
    <>
      <div className="bf-options">
        {step.values.map((value, index) => (
          <div key={index} className="bf-option">
            <div className="bf-option-head">
              <input className="input mono" value={value.name} aria-label={t('botflow.form.valueName')} placeholder={t('botflow.form.valueName')} aria-invalid={value.name !== '' && !VAR_NAME.test(value.name)} onChange={(event) => set(index, { name: event.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 40) }, `name:${index}`)} />
              <SelectBox className="select" value={value.type} aria-label={t('botflow.form.valueType')} onChange={(event) => set(index, { type: event.target.value as FlowAssign['type'] })}>
                {VALUE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`botflow.value.${type}`)}
                  </option>
                ))}
              </SelectBox>
              <RowTools index={index} count={step.values.length} label={value.name || String(index + 1)} onMove={(to) => change({ values: moved(step.values, index, to) })} onRemove={() => change({ values: without(step.values, index) })} />
            </div>
            {value.type === 'clear' ? null : <LineField label={t(`botflow.value.label.${value.type}`)} help={value.type === 'code' ? t('botflow.value.codeHelp') : undefined} value={value.value} max={2000} placeholder={value.type === 'code' ? 'DEMO-####' : value.type === 'time' ? '30' : value.type === 'add' ? '1' : ''} onChange={(text) => set(index, { value: text }, `value:${index}`)} />}
            {value.type === 'code' || value.type === 'text' ? <CheckField label={t('botflow.form.secret')} hint={t('botflow.form.secretHint')} checked={value.secret} onChange={(secret) => set(index, { secret })} /> : null}
          </div>
        ))}
        <AddRow disabled={step.values.length >= 20} onClick={() => change({ values: [...step.values, { name: '', type: 'text', value: '', secret: false }] })}>
          {t('botflow.form.addValue')}
        </AddRow>
      </div>
      <TargetField label={t('botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
    </>
  );
}

export function pathsOf(data: unknown, limit = 60): { path: string; value: string }[] {
  const out: { path: string; value: string }[] = [];
  const walk = (value: unknown, path: string, depth: number) => {
    if (out.length >= limit || depth > 6) return;
    if (value && typeof value === 'object') {
      const entries = Array.isArray(value) ? value.slice(0, 3).map((item, index) => [String(index), item] as const) : Object.entries(value);
      for (const [key, item] of entries) walk(item, path ? `${path}.${key}` : key, depth + 1);
    } else if (path) out.push({ path, value: plainValue(value) });
  };
  walk(data, '', 0);
  return out;
}

function RequestForm({ step, change }: Props<'request'>) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { botId, flowId, definition } = useEditing();
  const [tried, setTried] = useState<TriedRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const sends = step.method !== 'GET' && step.method !== 'DELETE';
  const found = tried?.ok ? pathsOf(tried.data) : [];
  const attempt = () =>
    start(async () => {
      setError(null);
      const result = await tryFlowRequestAction(botId, flowId, { definition, step: step.id, vars: sampleValues(definition) });
      if ('error' in result && !('ms' in result)) {
        setTried(null);
        setError(result.error);
      } else setTried(result as TriedRequest);
    });
  const keep = (path: string) => {
    if (step.save.some((item) => item.path === path)) return;
    const name = varFrom(path.split('.').filter((part) => !/^\d+$/.test(part)).join('-'), 'value');
    const taken = step.save.map((item) => item.name);
    change({ save: [...step.save, { path, name: taken.includes(name) ? `${name.slice(0, 36)}_${taken.length + 1}` : name }] });
  };
  return (
    <>
      <div className="bf-request">
        <SelectBox className="select" value={step.method} aria-label={t('botflow.form.method')} onChange={(event) => change({ method: event.target.value as (typeof step)['method'] })}>
          {REQUEST_METHODS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </SelectBox>
        <LineField label={t('botflow.form.requestUrl')} type="url" mono secrets value={step.url} max={2000} placeholder="https://api.example.com/…" onChange={(url) => change({ url }, 'url')} />
      </div>
      <Fold title={t('botflow.form.headers')} badge={step.headers.length || undefined} open={step.headers.length > 0}>
        {step.headers.map((header, index) => (
          <div key={index} className="bf-option">
            <div className="bf-option-head">
              <input className="input mono" value={header.name} aria-label={t('botflow.form.headerName')} placeholder="Authorization" onChange={(event) => change({ headers: replaced(step.headers, index, { ...header, name: event.target.value }) }, `header:${index}`)} />
              <RowTools index={index} count={step.headers.length} label={header.name || String(index + 1)} onRemove={() => change({ headers: without(step.headers, index) })} />
            </div>
            <LineField label={t('botflow.form.headerValue')} mono secrets value={header.value} max={2000} placeholder="Bearer {{secret.api_token}}" onChange={(value) => change({ headers: replaced(step.headers, index, { ...header, value }) }, `headerValue:${index}`)} />
          </div>
        ))}
        <AddRow disabled={step.headers.length >= 20} onClick={() => change({ headers: [...step.headers, { name: '', value: '' }] })}>
          {t('botflow.form.addHeader')}
        </AddRow>
      </Fold>
      {sends ? <AreaField label={t('botflow.form.body')} help={t('botflow.form.bodyHelp')} mono secrets rows={5} value={step.body} max={20_000} placeholder={'{"name": "{{name}}"}'} onChange={(body) => change({ body }, 'body')} /> : null}
      <div className="bf-options">
        <span className="label">{t('botflow.form.save')}</span>
        {step.save.map((item, index) => (
          <div key={index} className="bf-save">
            <input className="input mono" value={item.path} aria-label={t('botflow.form.savePath')} placeholder="data.status" onChange={(event) => change({ save: replaced(step.save, index, { ...item, path: event.target.value }) }, `path:${index}`)} />
            <Icon name="chevron" size={12} />
            <input className="input mono" value={item.name} aria-label={t('botflow.form.saveName')} placeholder="status" aria-invalid={item.name !== '' && !VAR_NAME.test(item.name)} onChange={(event) => change({ save: replaced(step.save, index, { ...item, name: event.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 40) }) }, `saveName:${index}`)} />
            <RowTools index={index} count={step.save.length} label={item.name || String(index + 1)} onRemove={() => change({ save: without(step.save, index) })} />
          </div>
        ))}
        <AddRow disabled={step.save.length >= 40} onClick={() => change({ save: [...step.save, { path: '', name: '' }] })}>
          {t('botflow.form.addSave')}
        </AddRow>
      </div>
      <div className="bf-try">
        <span className="row wrap">
          <button type="button" className="btn btn-sm" disabled={pending || !allowed('bots.try.live')} onClick={attempt}>
            <Icon name={pending ? 'refresh' : 'play'} size={13} className={pending ? 'spin' : undefined} />
            {t('botflow.form.tryRequest')}
          </button>
          {tried ? <Chip tone={tried.ok ? 'ok' : 'crit'}>{tried.status ? `HTTP ${tried.status}` : t('botflow.form.noAnswer')}</Chip> : null}
          {tried ? <span className="faint xs">{t('botflow.form.took', { ms: format.number(tried.ms) })}</span> : null}
        </span>
        <span className="hint">{t('botflow.form.tryHint')}</span>
        {error ? <p className="error-text small">{errorText(t, error)}</p> : null}
        {tried && !tried.ok && tried.error ? <p className="error-text small">{tried.error}</p> : null}
        {found.length ? (
          <ul className="bf-paths">
            {found.map((item) => (
              <li key={item.path}>
                <code title={item.path}>{item.path}</code>
                <span title={item.value}>{item.value || '—'}</span>
                <button type="button" className="chip-btn" disabled={step.save.some((saved) => saved.path === item.path)} onClick={() => keep(item.path)}>
                  <Icon name={step.save.some((saved) => saved.path === item.path) ? 'check' : 'plus'} size={11} />
                  {t('botflow.form.keep')}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {tried?.text ? (
          <Fold title={t('botflow.form.rawAnswer')}>
            <pre className="code bf-raw">{tried.text}</pre>
            <AddRow icon="download" onClick={() => change({ sample: tried.text.slice(0, 20_000) })}>
              {t('botflow.form.useSample')}
            </AddRow>
          </Fold>
        ) : null}
      </div>
      <AreaField label={t('botflow.form.sample')} help={t('botflow.form.sampleHelp')} mono variables={false} rows={3} value={step.sample} max={20_000} placeholder={'{"status": "shipped"}'} onChange={(sample) => change({ sample }, 'sample')} />
      <TargetField label={t('botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

const USE_ICON: Record<ClaudeUse, IconName> = { answer: 'message', write: 'edit', pick: 'split' };

function ClaudeForm({ step, change }: Props<'claude'>) {
  const t = useTranslator();
  return (
    <>
      <Picker label={t('botflow.form.claudeUse')} value={step.use} options={CLAUDE_USES.map((use) => ({ value: use, label: t(`botflow.claude.use.${use}`), icon: USE_ICON[use] }))} onChange={(use) => change({ use })} />
      <p className="hint">{t(`botflow.claude.hint.${step.use}`)}</p>
      <AreaField label={t('botflow.form.instruction')} rows={4} value={step.instruction} max={4000} placeholder={t(`botflow.claude.example.${step.use}`)} onChange={(instruction) => change({ instruction }, 'instruction')} />
      {step.use === 'pick' ? <OptionList step={step.id} options={step.options} max={20} labelMax={200} texts values={Boolean(step.saveAs)} taken={optionsOf(step).map((option) => option.id)} addLabel={t('botflow.form.addPick')} label={t('botflow.form.picks')} onChange={(options, tag) => change({ options }, tag)} /> : null}
      <NameInput label={t(step.use === 'pick' ? 'botflow.form.saveChoice' : 'botflow.form.saveText')} help={t(step.use === 'write' ? 'botflow.form.saveWriteHelp' : 'botflow.form.saveHelp')} value={step.saveAs} onChange={(saveAs) => change({ saveAs }, 'saveAs')} />
      <AreaField label={t('botflow.form.claudeSample')} help={t('botflow.form.claudeSampleHelp')} variables={false} rows={2} value={step.sample} max={2000} onChange={(sample) => change({ sample }, 'sample')} />
      {step.use === 'pick' ? null : <TargetField label={t('botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />}
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

const WAIT_ICON: Record<WaitFor, IconName> = { time: 'clock', open: 'external', delivered: 'check', read: 'eye', event: 'signal' };

function WaitForm({ step, change }: Props<'wait'>) {
  const t = useTranslator();
  return (
    <>
      <Picker label={t('botflow.form.waitFor')} value={step.until} options={WAIT_FOR.map((until) => ({ value: until, label: t(`botflow.wait.until.${until}`), icon: WAIT_ICON[until] }))} onChange={(until) => change({ until, ...(until === 'time' ? {} : { amount: Math.max(step.amount, 1), unit: step.unit === 'seconds' ? 'minutes' : step.unit }) })} />
      <p className="hint">{t(`botflow.wait.hint.${step.until}`)}</p>
      <div className="bf-pair">
        <NumberField label={t(step.until === 'time' ? 'botflow.form.waitTime' : 'botflow.form.waitMost')} value={step.amount} min={1} max={100_000} onChange={(amount) => change({ amount }, 'amount')} />
        <PickField label={t('botflow.form.unit')} value={step.unit} options={WAIT_UNITS.map((unit) => ({ value: unit, label: t(`botflow.unit.${unit}`) }))} onChange={(unit) => change({ unit })} />
      </div>
      <TargetField label={t(step.until === 'time' ? 'botflow.form.next' : `botflow.wait.then.${step.until}`)} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
      {step.until === 'time' ? null : <TargetField label={t('botflow.form.waitLate')} step={step.id} exit="late" value={step.late} onChange={(late) => change({ late })} />}
    </>
  );
}

function VerifyForm({ step, change }: Props<'verify'>) {
  const t = useTranslator();
  return (
    <>
      <p className="hint">{t('botflow.form.verifyHint')}</p>
      <div className="bf-triple">
        <NumberField label={t('botflow.form.codeLength')} value={step.length} min={4} max={8} onChange={(length) => change({ length }, 'length')} />
        <NumberField label={t('botflow.form.codeMinutes')} value={step.minutes} min={1} max={60} onChange={(minutes) => change({ minutes }, 'minutes')} />
        <NumberField label={t('botflow.form.codeTries')} value={step.tries} min={1} max={10} onChange={(tries) => change({ tries }, 'tries')} />
      </div>
      <AreaField rich label={t('botflow.form.verifyText')} rows={2} value={step.text} max={WA.body} placeholder={t('botflow.word.verifyText')} onChange={(text) => change({ text }, 'text')} />
      <LineField label={t('botflow.form.verifyButton')} value={step.button} max={WA.button} variables={false} placeholder={t('botflow.word.verifyButton')} onChange={(button) => change({ button }, 'button')} />
      <Fold title={t('botflow.form.verifyPage')} open={Boolean(step.pageTitle || step.pageText)}>
        <LineField label={t('botflow.form.pageTitle')} value={step.pageTitle} max={120} variables={false} placeholder={t('botflow.verify.title')} onChange={(pageTitle) => change({ pageTitle }, 'pageTitle')} />
        <AreaField label={t('botflow.form.pageText')} rows={2} value={step.pageText} max={600} variables={false} onChange={(pageText) => change({ pageText }, 'pageText')} />
      </Fold>
      <Fold title={t('botflow.form.verifyTemplate')} open={Boolean(step.template)}>
        <p className="hint">{t('botflow.form.verifyTemplateHint')}</p>
        <div className="bf-pair">
          <LineField label={t('botflow.form.templateName')} mono variables={false} value={step.template} max={512} placeholder="login_code" onChange={(template) => change({ template: template.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '') }, 'template')} />
          <LanguageField value={step.language} onChange={(language) => change({ language })} />
        </div>
      </Fold>
      <TargetField label={t('botflow.form.verified')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}

function NotifyForm({ step, change }: Props<'notify'>) {
  const t = useTranslator();
  return (
    <>
      <p className="hint">{t('botflow.form.notifyHint')}</p>
      <AreaField label={t('botflow.form.notifyText')} value={step.text} max={WA.body} onChange={(text) => change({ text }, 'text')} />
      <TargetField label={t('botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} />
    </>
  );
}

function HandoffForm({ step, change }: Props<'handoff'>) {
  const t = useTranslator();
  return (
    <>
      <p className="hint">{t('botflow.form.handoffHint')}</p>
      <AreaField rich label={t('botflow.form.handoffText')} value={step.text} max={2000} onChange={(text) => change({ text }, 'text')} />
      <AreaField label={t('botflow.form.handoffReason')} rows={2} value={step.reason} max={1000} onChange={(reason) => change({ reason }, 'reason')} />
    </>
  );
}

function FlowForm({ step, change }: Props<'flow'>) {
  const t = useTranslator();
  const { flows } = useEditing();
  const known = !step.flow || flows.some((flow) => flow.id === step.flow);
  const id = useId();
  return (
    <>
      <Labelled label={t('botflow.form.flow')} htmlFor={id}>
        <SelectBox id={id} className="select" value={step.flow} onChange={(event) => change({ flow: event.target.value })}>
          <option value="">{t('botflow.form.pickFlow')}</option>
          {known ? null : <option value={step.flow}>{t('botflow.target.missing')}</option>}
          {flows.map((flow) => (
            <option key={flow.id} value={flow.id}>
              {flow.enabled ? flow.name : t('botflow.form.flowOff', { name: flow.name })}
            </option>
          ))}
        </SelectBox>
        {flows.length ? null : <span className="hint">{t('botflow.form.noFlows')}</span>}
      </Labelled>
      <CheckField label={t('botflow.form.returns')} hint={t('botflow.form.returnsHint')} checked={step.returns} onChange={(returns) => change({ returns })} />
      {step.returns ? <TargetField label={t('botflow.form.nextReturn')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} /> : null}
    </>
  );
}

function EndForm({ step, change }: Props<'end'>) {
  const t = useTranslator();
  return (
    <>
      <p className="hint">{t('botflow.form.endHint')}</p>
      <AreaField rich label={t('botflow.form.endText')} value={step.text} max={WA.text} onChange={(text) => change({ text }, 'text')} />
    </>
  );
}

export function StepForm({ step, change, onSheet }: { step: FlowStep; change: StepChange; onSheet: () => void }) {
  const t = useTranslator();
  const put = change as never;
  const body = () => {
    switch (step.kind) {
      case 'message':
        return <MessageForm step={step} change={put} />;
      case 'ask':
        return <AskForm step={step} change={put} />;
      case 'form':
        return <FormForm step={step} change={put} onSheet={onSheet} />;
      case 'template':
        return <TemplateForm step={step} change={put} onSheet={onSheet} />;
      case 'branch':
        return <BranchForm step={step} change={put} />;
      case 'set':
        return <SetForm step={step} change={put} />;
      case 'request':
        return <RequestForm step={step} change={put} />;
      case 'claude':
        return <ClaudeForm step={step} change={put} />;
      case 'wait':
        return <WaitForm step={step} change={put} />;
      case 'verify':
        return <VerifyForm step={step} change={put} />;
      case 'notify':
        return <NotifyForm step={step} change={put} />;
      case 'handoff':
        return <HandoffForm step={step} change={put} />;
      case 'flow':
        return <FlowForm step={step} change={put} />;
      default:
        return <EndForm step={step} change={put} />;
    }
  };
  return (
    <div className="bf-form">
      <LineField label={t('botflow.form.name')} value={step.name} max={STEP_NAME_MAX} variables={false} placeholder={t(`botflow.kind.${step.kind}`)} onChange={(name) => change({ name: name.slice(0, STEP_NAME_MAX) }, 'name')} />
      {body()}
      <Fold title={t('botflow.form.mark')} badge={step.mark || undefined}>
        <LineField label={t('botflow.form.markLabel')} help={t('botflow.form.markHelp')} value={step.mark} max={MARK_MAX} onChange={(mark) => change({ mark: mark.slice(0, MARK_MAX) }, 'mark')} />
      </Fold>
    </div>
  );
}
