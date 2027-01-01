'use client';

import { useId, useState } from 'react';
import type { FlowAction, FlowCard, FlowHeader, FlowOption, FlowProduct, FlowStep, HeaderKind, StepOf, TemplateButton, TemplateButtonType } from '@/core/botflow/model';
import { ACTION_TYPES, HEADER_KINDS, TEMPLATE_BUTTONS, TIMEOUT_MAX_MINUTES, WA, freeId, optionsOf } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import { HEADER_ICON } from './bits';
import type { StepChange } from './context';
import { AddRow, CheckField, Count, Fold, Labelled, LineField, PickField, RowTools, TargetField, moved, replaced, without } from './fields';

export function Picker<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string; icon: IconName }[]; onChange: (value: T) => void }) {
  return (
    <div className="field bf-field">
      <div className="bf-label">
        <span className="label">{label}</span>
      </div>
      <div className="bf-picks" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button key={option.value} type="button" role="radio" aria-checked={option.value === value} className={cn('bf-pick', option.value === value && 'is-on')} onClick={() => onChange(option.value)}>
            <Icon name={option.icon} size={15} />
            <span>{option.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function MediaFields({ kind, url, filename, variables = true, onChange }: { kind: 'image' | 'video' | 'document' | 'audio'; url: string; filename: string; variables?: boolean; onChange: (patch: { url: string } | { filename: string }) => void }) {
  const t = useTranslator();
  return (
    <>
      <LineField label={t('botflow.form.mediaUrl')} help={t(`botflow.form.mediaHelp.${kind}`)} type="url" mono variables={variables} value={url} max={2000} placeholder="https://" onChange={(next) => onChange({ url: next })} />
      {kind === 'document' ? <LineField label={t('botflow.form.filename')} variables={variables} value={filename} max={240} placeholder="guide.pdf" onChange={(next) => onChange({ filename: next })} /> : null}
    </>
  );
}

export function HeaderFields({ header, onChange, kinds = HEADER_KINDS }: { header: FlowHeader; onChange: (header: FlowHeader) => void; kinds?: readonly HeaderKind[] }) {
  const t = useTranslator();
  return (
    <>
      <Picker label={t('botflow.form.header')} value={header.kind} onChange={(kind) => onChange({ ...header, kind })} options={kinds.map((kind) => ({ value: kind, label: t(`botflow.header.${kind}`), icon: HEADER_ICON[kind] }))} />
      {header.kind === 'text' ? <LineField label={t('botflow.form.headerText')} value={header.text} max={WA.header} onChange={(text) => onChange({ ...header, text })} /> : null}
      {header.kind !== 'none' && header.kind !== 'text' ? <MediaFields kind={header.kind} url={header.url} filename={header.filename} onChange={(patch) => onChange({ ...header, ...patch })} /> : null}
    </>
  );
}

export function OptionList({ step, options, onChange, max, labelMax, texts = false, values = false, addLabel, label, taken }: { step: string; options: FlowOption[]; onChange: (options: FlowOption[], tag?: string) => void; max: number; labelMax: number; texts?: boolean; values?: boolean; addLabel: string; label?: string; taken: readonly string[] }) {
  const t = useTranslator();
  const set = (index: number, patch: Partial<FlowOption>, tag?: string) => onChange(replaced(options, index, { ...options[index], ...patch }), tag);
  return (
    <div className="bf-options">
      {label ? <span className="label">{label}</span> : null}
      {options.map((option, index) => (
        <div key={option.id} className="bf-option">
          <div className="bf-option-head">
            <span className="bf-num">{index + 1}</span>
            <span className="bf-inline">
              <input className="input" value={option.label} aria-label={t('botflow.form.optionLabel', { number: index + 1 })} placeholder={t('botflow.form.optionPlaceholder')} onChange={(event) => set(index, { label: event.target.value }, `label:${option.id}`)} />
              <Count value={option.label} max={labelMax} />
            </span>
            <RowTools index={index} count={options.length} label={option.label || String(index + 1)} onMove={(to) => onChange(moved(options, index, to))} onRemove={() => onChange(without(options, index))} />
          </div>
          {texts ? (
            <span className="bf-inline">
              <input className="input input-sm" value={option.text} aria-label={t('botflow.form.optionText')} placeholder={t('botflow.form.optionText')} onChange={(event) => set(index, { text: event.target.value }, `text:${option.id}`)} />
              <Count value={option.text} max={WA.rowText} />
            </span>
          ) : null}
          {values ? <input className="input input-sm" value={option.value} aria-label={t('botflow.form.optionValue')} placeholder={t('botflow.form.optionValueHint', { label: option.label || '…' })} onChange={(event) => set(index, { value: event.target.value }, `value:${option.id}`)} /> : null}
          <div className="bf-option-to">
            <Icon name="chevron" size={12} />
            <TargetField compact label={t('botflow.form.optionTo', { label: option.label || String(index + 1) })} step={step} exit={`option:${option.id}`} value={option.to} onChange={(to) => set(index, { to })} />
          </div>
        </div>
      ))}
      <AddRow disabled={options.length >= max} onClick={() => onChange([...options, { id: freeId([...taken, ...options.map((option) => option.id)], 'option'), label: '', text: '', value: '', to: '' }])}>
        {addLabel}
      </AddRow>
    </div>
  );
}

const cardMax = WA.cardsMax;

export function CardList({ step, cards, links, template, values, onChange }: { step: string; cards: FlowCard[]; links: boolean; template: boolean; values: boolean; onChange: (cards: FlowCard[], tag?: string) => void }) {
  const t = useTranslator();
  const set = (index: number, patch: Partial<FlowCard>, tag?: string) => onChange(replaced(cards, index, { ...cards[index], ...patch }), tag);
  const optionIds = cards.flatMap((card) => card.options.map((option) => option.id));
  const add = () => {
    const last = cards.at(-1);
    const taken = [...optionIds];
    const options = (last?.options.length ? last.options : [{ label: t('botflow.form.cardButtonDefault'), to: '' }]).map((option) => {
      const id = freeId(taken, 'option');
      taken.push(id);
      return { id, label: option.label, text: '', value: '', to: option.to };
    });
    onChange([...cards, { id: freeId(cards.map((card) => card.id), 'card'), title: '', video: last?.video ?? false, url: '', text: '', options: links ? [] : options, linkLabel: links ? (last?.linkLabel ?? '') : '', linkUrl: '' }]);
  };
  return (
    <div className="bf-options">
      {cards.map((card, index) => (
        <details key={card.id} className="bf-card" open={cards.length <= 3 || !card.url}>
          <summary>
            <Icon name="chevron" size={13} />
            <span className="trunc">{card.title.trim() || t('botflow.form.cardNumber', { number: index + 1 })}</span>
            <RowTools index={index} count={cards.length} label={card.title || String(index + 1)} onMove={(to) => onChange(moved(cards, index, to))} onRemove={() => onChange(without(cards, index))} />
          </summary>
          <div className="bf-card-body">
            <LineField label={t('botflow.form.cardTitle')} help={t('botflow.form.cardTitleHelp')} value={card.title} max={120} variables={false} onChange={(title) => set(index, { title }, `card:${card.id}:title`)} />
            <LineField label={card.video ? t('botflow.form.cardVideo') : t('botflow.form.cardImage')} type="url" mono value={card.url} max={2000} placeholder="https://" onChange={(url) => set(index, { url }, `card:${card.id}:url`)} />
            <CheckField label={t('botflow.form.cardIsVideo')} checked={card.video} onChange={(video) => onChange(cards.map((item) => ({ ...item, video })))} />
            <LineField label={t('botflow.form.cardText')} value={card.text} max={WA.cardText} onChange={(text) => set(index, { text }, `card:${card.id}:text`)} />
            {links ? null : <OptionList step={step} options={card.options} max={WA.cardButtons} labelMax={template ? WA.cardButton : WA.button} values={values} taken={optionIds} addLabel={t('botflow.form.addButton')} label={t('botflow.form.cardButtons')} onChange={(options, tag) => set(index, { options }, tag)} />}
            {links || template ? (
              <div className="bf-pair">
                <LineField label={t('botflow.form.linkLabel')} value={card.linkLabel} max={template ? WA.cardButton : WA.button} variables={false} onChange={(linkLabel) => set(index, { linkLabel }, `card:${card.id}:linkLabel`)} />
                <LineField label={t('botflow.form.linkUrl')} type="url" mono value={card.linkUrl} max={2000} placeholder="https://" onChange={(linkUrl) => set(index, { linkUrl }, `card:${card.id}:linkUrl`)} />
              </div>
            ) : null}
          </div>
        </details>
      ))}
      <AddRow disabled={cards.length >= cardMax} onClick={add}>
        {t('botflow.form.addCard')}
      </AddRow>
    </div>
  );
}

const ACTION_ICON: Record<FlowAction['type'], IconName> = { none: 'x', buttons: 'reply', list: 'list', link: 'external', cards: 'columns', products: 'bag' };

export function actionOf(type: FlowAction['type'], before: FlowAction, words: { choose: string; yes: string; no: string }): FlowAction {
  const options = before.type === 'buttons' ? before.options : before.type === 'list' ? before.sections.flatMap((section) => section.options) : [];
  const blank = (id: string, label: string): FlowOption => ({ id, label, text: '', value: '', to: '' });
  switch (type) {
    case 'buttons':
      return { type, options: options.length ? options.slice(0, WA.buttons) : [blank('option', words.yes), blank('option-2', words.no)] };
    case 'list':
      return { type, button: words.choose, sections: [{ title: '', options: options.length ? options : [blank('option', ''), blank('option-2', '')] }] };
    case 'link':
      return { type, label: '', url: '', track: false };
    case 'cards': {
      const card = (id: string, option: string): FlowCard => ({ id, title: '', video: false, url: '', text: '', options: [blank(option, words.choose)], linkLabel: '', linkUrl: '' });
      return { type, links: false, cards: [card('card', 'option'), card('card-2', 'option-2')] };
    }
    case 'products':
      return { type, view: 'list', catalog: '', items: [{ section: '', id: '', name: '' }] };
    default:
      return { type: 'none' };
  }
}

export function ActionFields({ step, change }: { step: StepOf<'message'>; change: StepChange<StepOf<'message'>> }) {
  const t = useTranslator();
  const { action } = step;
  const taken = optionsOf(step).map((option) => option.id);
  const values = Boolean(step.saveAs);
  return (
    <>
      <Picker
        label={t('botflow.form.action')}
        value={action.type}
        options={ACTION_TYPES.map((type) => ({ value: type, label: t(`botflow.action.${type}`), icon: ACTION_ICON[type] }))}
        onChange={(type) => type !== action.type && change({ action: actionOf(type, action, { choose: t('botflow.word.choose'), yes: t('botflow.word.accept'), no: t('botflow.word.decline') }) })}
      />
      {action.type === 'buttons' ? <OptionList step={step.id} options={action.options} max={WA.buttons} labelMax={WA.button} values={values} taken={taken} addLabel={t('botflow.form.addButton')} onChange={(options, tag) => change({ action: { ...action, options } }, tag)} /> : null}
      {action.type === 'list' ? (
        <>
          <LineField label={t('botflow.form.listButton')} value={action.button} max={WA.button} variables={false} onChange={(button) => change({ action: { ...action, button } }, 'listButton')} />
          {action.sections.map((section, index) => (
            <div key={index} className="bf-section">
              {action.sections.length > 1 || section.title ? (
                <div className="bf-option-head">
                  <span className="bf-inline">
                    <input className="input" value={section.title} aria-label={t('botflow.form.sectionTitle')} placeholder={t('botflow.form.sectionTitle')} onChange={(event) => change({ action: { ...action, sections: replaced(action.sections, index, { ...section, title: event.target.value }) } }, `section:${index}`)} />
                    <Count value={section.title} max={WA.sectionTitle} />
                  </span>
                  <RowTools index={index} count={action.sections.length} label={section.title || String(index + 1)} onMove={(to) => change({ action: { ...action, sections: moved(action.sections, index, to) } })} onRemove={() => change({ action: { ...action, sections: without(action.sections, index) } })} />
                </div>
              ) : null}
              <OptionList step={step.id} options={section.options} max={WA.rows} labelMax={WA.rowTitle} texts values={values} taken={taken} addLabel={t('botflow.form.addRow')} onChange={(options, tag) => change({ action: { ...action, sections: replaced(action.sections, index, { ...section, options }) } }, tag)} />
            </div>
          ))}
          <AddRow disabled={action.sections.length >= 10} onClick={() => change({ action: { ...action, sections: [...action.sections, { title: '', options: [{ id: freeId(taken, 'option'), label: '', text: '', value: '', to: '' }] }] } })}>
            {t('botflow.form.addSection')}
          </AddRow>
        </>
      ) : null}
      {action.type === 'link' ? (
        <>
          <LineField label={t('botflow.form.linkLabel')} value={action.label} max={WA.button} variables={false} onChange={(label) => change({ action: { ...action, label } }, 'linkLabel')} />
          <LineField label={t('botflow.form.linkUrl')} type="url" mono value={action.url} max={2000} placeholder="https://" onChange={(url) => change({ action: { ...action, url } }, 'linkUrl')} />
          <CheckField label={t('botflow.form.track')} hint={t('botflow.form.trackHint')} checked={action.track} onChange={(track) => change({ action: { ...action, track } })} />
        </>
      ) : null}
      {action.type === 'cards' ? (
        <>
          <PickField
            label={t('botflow.form.cardsKind')}
            value={action.links ? 'links' : 'buttons'}
            options={[
              { value: 'buttons', label: t('botflow.form.cardsButtons') },
              { value: 'links', label: t('botflow.form.cardsLinks') },
            ]}
            onChange={(kind) => change({ action: { ...action, links: kind === 'links' } })}
          />
          <CardList step={step.id} cards={action.cards} links={action.links} template={false} values={values} onChange={(cards, tag) => change({ action: { ...action, cards } }, tag)} />
        </>
      ) : null}
      {action.type === 'products' ? <ProductFields action={action} onChange={(next, tag) => change({ action: next }, tag)} /> : null}
    </>
  );
}

export function ProductItems({ items, sections, onChange }: { items: FlowProduct[]; sections: boolean; onChange: (items: FlowProduct[], tag?: string) => void }) {
  const t = useTranslator();
  return (
    <div className="bf-options">
      {items.map((item, index) => (
        <div key={index} className="bf-option">
          <div className="bf-option-head">
            <span className="bf-num">{index + 1}</span>
            <input className="input mono" value={item.id} aria-label={t('botflow.form.productId')} placeholder={t('botflow.form.productId')} onChange={(event) => onChange(replaced(items, index, { ...item, id: event.target.value }), `product:${index}:id`)} />
            <RowTools index={index} count={items.length} label={item.name || item.id || String(index + 1)} onMove={(to) => onChange(moved(items, index, to))} onRemove={() => onChange(without(items, index))} />
          </div>
          <div className="bf-pair">
            <input className="input input-sm" value={item.name} aria-label={t('botflow.form.productName')} placeholder={t('botflow.form.productName')} onChange={(event) => onChange(replaced(items, index, { ...item, name: event.target.value }), `product:${index}:name`)} />
            {sections ? <input className="input input-sm" value={item.section} aria-label={t('botflow.form.sectionTitle')} placeholder={t('botflow.form.sectionTitle')} onChange={(event) => onChange(replaced(items, index, { ...item, section: event.target.value }), `product:${index}:section`)} /> : null}
          </div>
        </div>
      ))}
      <AddRow disabled={items.length >= WA.products} onClick={() => onChange([...items, { section: items.at(-1)?.section ?? '', id: '', name: '' }])}>
        {t('botflow.form.addProduct')}
      </AddRow>
    </div>
  );
}

function ProductFields({ action, onChange }: { action: Extract<FlowAction, { type: 'products' }>; onChange: (action: FlowAction, tag?: string) => void }) {
  const t = useTranslator();
  return (
    <>
      <PickField label={t('botflow.form.productView')} value={action.view} options={(['one', 'list', 'catalog'] as const).map((view) => ({ value: view, label: t(`botflow.form.productViews.${view}`) }))} onChange={(view) => onChange({ ...action, view })} />
      <LineField label={t('botflow.form.catalog')} help={t('botflow.form.catalogHelp')} mono variables={false} value={action.catalog} max={64} onChange={(catalog) => onChange({ ...action, catalog }, 'catalog')} />
      <ProductItems items={action.items} sections={action.view === 'list'} onChange={(items, tag) => onChange({ ...action, items }, tag)} />
    </>
  );
}

const BUTTON_ICON: Record<TemplateButtonType, IconName> = { reply: 'reply', link: 'external', copy: 'copy', phone: 'phone', form: 'form', contact: 'users', call: 'audio', catalog: 'bag', products: 'list', other: 'more' };
const FIXED_LABEL: ReadonlySet<TemplateButtonType> = new Set(['copy', 'contact', 'catalog', 'products', 'other']);

export function TemplateButtons({ step, change }: { step: StepOf<'template'>; change: StepChange<StepOf<'template'>> }) {
  const t = useTranslator();
  const typeId = useId();
  const { buttons } = step;
  const set = (index: number, patch: Partial<TemplateButton>, tag?: string) => change({ buttons: replaced(buttons, index, { ...buttons[index], ...patch }) }, tag);
  const taken = [...buttons.map((button) => button.id), ...step.cards.flatMap((card) => card.options.map((option) => option.id))];
  return (
    <div className="bf-options">
      <span className="label">{t('botflow.form.templateButtons')}</span>
      {buttons.map((button, index) => (
        <div key={button.id} className="bf-option">
          <div className="bf-option-head">
            <span className="bf-num">
              <Icon name={BUTTON_ICON[button.type]} size={12} />
            </span>
            <span className="bf-inline">
              <input className="input" value={button.label} id={`${typeId}-${button.id}`} aria-label={t('botflow.form.optionLabel', { number: index + 1 })} placeholder={t(`botflow.button.${button.type}`)} disabled={FIXED_LABEL.has(button.type)} onChange={(event) => set(index, { label: event.target.value }, `button:${button.id}`)} />
              <Count value={button.label} max={button.type === 'form' ? WA.formTrigger : WA.templateButton} />
            </span>
            <RowTools index={index} count={buttons.length} label={button.label || String(index + 1)} onMove={(to) => change({ buttons: moved(buttons, index, to) })} onRemove={() => change({ buttons: without(buttons, index) })} />
          </div>
          {button.type === 'reply' ? (
            <>
              {step.saveAs ? <input className="input input-sm" value={button.value} aria-label={t('botflow.form.optionValue')} placeholder={t('botflow.form.optionValueHint', { label: button.label || '…' })} onChange={(event) => set(index, { value: event.target.value }, `value:${button.id}`)} /> : null}
              <div className="bf-option-to">
                <Icon name="chevron" size={12} />
                <TargetField compact label={t('botflow.form.optionTo', { label: button.label || String(index + 1) })} step={step.id} exit={`option:${button.id}`} value={button.to} onChange={(to) => set(index, { to })} />
              </div>
            </>
          ) : null}
          {button.type === 'link' ? (
            <>
              <LineField label={t('botflow.form.linkUrl')} type="url" mono value={button.url} max={2000} placeholder="https://" onChange={(url) => set(index, { url }, `url:${button.id}`)} />
              <CheckField label={t('botflow.form.track')} hint={t('botflow.form.trackTemplateHint')} checked={button.track} onChange={(track) => set(index, { track })} />
            </>
          ) : null}
          {button.type === 'copy' ? <LineField label={t('botflow.form.copyCode')} mono value={button.value} max={WA.copyCode} onChange={(value) => set(index, { value }, `value:${button.id}`)} /> : null}
          {button.type === 'phone' ? <LineField label={t('botflow.form.phone')} mono variables={false} value={button.phone} max={40} placeholder="+90 212 000 00 00" onChange={(phone) => set(index, { phone }, `phone:${button.id}`)} /> : null}
          {button.type === 'form' ? (
            <>
              <div className="bf-pair">
                <LineField label={t('botflow.form.formId')} mono variables={false} value={button.formId} max={64} onChange={(formId) => set(index, { formId }, `form:${button.id}`)} />
                <LineField label={t('botflow.form.formScreen')} mono variables={false} value={button.screen} max={120} placeholder="SCREEN_A" onChange={(screen) => set(index, { screen }, `screen:${button.id}`)} />
              </div>
              <p className="hint">{t('botflow.form.formSame')}</p>
            </>
          ) : null}
          {button.type === 'contact' || button.type === 'call' || button.type === 'catalog' || button.type === 'other' ? <p className="hint">{t(`botflow.form.${button.type}Hint`)}</p> : null}
          {button.type === 'catalog' || button.type === 'products' ? <LineField label={t('botflow.form.thumbnail')} help={t('botflow.form.thumbnailHelp')} mono value={button.value} max={200} onChange={(value) => set(index, { value }, `value:${button.id}`)} /> : null}
          {button.type === 'products' ? <ProductItems items={step.products} sections onChange={(products, tag) => change({ products }, tag)} /> : null}
        </div>
      ))}
      <div className="bf-add-grid">
        {TEMPLATE_BUTTONS.filter((type) => type !== 'other').map((type) => (
          <button key={type} type="button" className="chip-btn" disabled={buttons.length >= WA.templateButtons || (type !== 'reply' && type !== 'link' && buttons.some((button) => button.type === type))} onClick={() => change({ buttons: [...buttons, { id: freeId(taken, 'button'), type, label: '', value: '', to: '', url: '', track: false, phone: '', formId: '', screen: '' }] })}>
            <Icon name="plus" size={11} />
            {t(`botflow.button.${type}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FailFields({ step, change }: { step: Extract<FlowStep, { onFail: string }>; change: StepChange<never> }) {
  const t = useTranslator();
  const put = change as unknown as StepChange<FlowStep>;
  const timed = 'timeout' in step ? step : null;
  const set = (step.onFail ? 1 : 0) + (timed?.timeout ? 1 : 0);
  return (
    <Fold title={t('botflow.form.otherwise')} badge={set || undefined}>
        <TargetField label={t(`botflow.form.failLabel.${step.kind === 'ask' ? 'ask' : step.kind === 'verify' ? 'verify' : step.kind === 'request' || step.kind === 'claude' ? 'call' : 'send'}`)} end={step.kind === 'request' || step.kind === 'claude' ? 'botflow.form.failSame' : 'botflow.form.failNone'} step={step.id} exit="fail" value={step.onFail} onChange={(to) => put({ onFail: to } as Partial<FlowStep>)} />
        {timed ? (
          <>
            <CheckField label={t('botflow.form.timeout')} hint={t('botflow.form.timeoutHint')} checked={Boolean(timed.timeout)} onChange={(on) => put({ timeout: on ? { minutes: 30, to: '' } : null } as Partial<FlowStep>)} />
            {timed.timeout ? (
              <div className="bf-pair">
                <Labelled label={t('botflow.form.timeoutAfter')}>
                  <TimeoutInput minutes={timed.timeout.minutes} onChange={(minutes) => put({ timeout: { minutes, to: timed.timeout?.to ?? '' } } as Partial<FlowStep>, 'timeout')} />
                </Labelled>
                <TargetField label={t('botflow.form.timeoutTo')} step={step.id} exit="late" value={timed.timeout.to} onChange={(to) => put({ timeout: { minutes: timed.timeout?.minutes ?? 30, to } } as Partial<FlowStep>)} />
              </div>
            ) : null}
          </>
        ) : null}
    </Fold>
  );
}

export function TimeoutInput({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) {
  const t = useTranslator();
  const [chosen, setChosen] = useState(() => (minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1));
  const unit = minutes % chosen === 0 ? chosen : 1;
  const put = (count: number, size: number) => onChange(Math.min(TIMEOUT_MAX_MINUTES, Math.max(1, Math.round(count)) * size));
  return (
    <span className="bf-duration">
      <input className="input" type="number" inputMode="numeric" min={1} value={minutes / unit} aria-label={t('botflow.form.timeoutAfter')} onChange={(event) => Number(event.target.value) >= 1 && put(Number(event.target.value), unit)} />
      <SelectBox
        className="select"
        value={String(unit)}
        aria-label={t('botflow.form.unit')}
        onChange={(event) => {
          const size = Number(event.target.value);
          setChosen(size);
          put(minutes / unit, size);
        }}
      >
        <option value="1">{t('botflow.unit.minutes')}</option>
        <option value="60">{t('botflow.unit.hours')}</option>
        <option value="1440">{t('botflow.unit.days')}</option>
      </SelectBox>
    </span>
  );
}
