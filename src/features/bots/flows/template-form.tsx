'use client';

import { useMemo, useState } from 'react';
import type { TemplateStep } from '@/core/botflow/compose-template';
import { plainTemplate } from '@/core/botflow/compose-template';
import type { TemplateCategory } from '@/core/botflow/model';
import { TEMPLATE_CATEGORIES, WA, takesOrders, templateHeaderSchema, waitsForAnswer, waitsForChoice } from '@/core/botflow/model';
import { knownFrom } from '@/core/whatsapp/accounts';
import { fitTemplate } from '@/core/whatsapp/template-fit';
import { stepFromTemplate } from '@/core/whatsapp/template-step';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';
import { QualityChip, StatusChip, TemplateLanguageField } from '../templates/bits';
import { TemplatePicker } from '../templates/picker';
import { TemplateHeaderFields, TemplateValueFields } from '../templates/values';
import type { StepChange } from './context';
import { useEditing } from './context';
import { AreaField, CheckField, Fold, LineField, NameInput, NumberField, PickField, TargetField } from './fields';
import { CardList, FailFields, TemplateButtons } from './message-fields';

export function PickTemplate({ category = '', onPick }: { category?: TemplateCategory | ''; onPick: (definition: TemplateDefinition) => void }) {
  const t = useTranslator();
  const { botId, templates, askTemplates } = useEditing();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn btn-sm bf-add-row"
        onClick={() => {
          askTemplates();
          setOpen(true);
        }}
      >
        <Icon name="template" size={14} />
        {t('whatsapp.templates.pick')}
      </button>
      {open ? (
        <TemplatePicker
          open
          category={category}
          botId={botId}
          lists={templates}
          onClose={() => setOpen(false)}
          onPick={(definition) => {
            setOpen(false);
            onPick(definition);
          }}
        />
      ) : null}
    </>
  );
}

function approvedParts(step: TemplateStep): string {
  const link = (button: TemplateStep['buttons'][number]) => (button.type === 'link' ? [button.url, button.track] : []);
  return JSON.stringify([step.template, step.language, step.category, step.named, step.header.kind, step.header.kind === 'text' ? step.header.text : '', step.text, step.footer, step.buttons.map((button) => [button.type, button.label, ...link(button)]), step.cards.map((card) => [card.video, card.text, card.options.map((option) => option.label), card.linkLabel, card.linkUrl]), step.offer, step.offerMinutes > 0]);
}

function ApprovedLine({ step, definition, change }: { step: TemplateStep; definition: TemplateDefinition; change: StepChange<TemplateStep> }) {
  const t = useTranslator();
  const { changes, problems } = fitTemplate([definition], plainTemplate(step));
  const written = stepFromTemplate(definition, step);
  const differs = (changes.length > 0 || problems.some((problem) => problem.key !== 'status')) && approvedParts(written) !== approvedParts(step);
  return (
    <div className="tp-approved">
      <span className="row wrap">
        <StatusChip definition={definition} />
        <QualityChip quality={definition.quality} />
        {definition.category === step.category ? null : <Chip tone="info">{t(`botflow.category.${definition.category}`)}</Chip>}
        <span className="small">{t(differs ? 'whatsapp.templates.differs' : 'whatsapp.templates.same')}</span>
      </span>
      {definition.reason ? <span className="small muted">{definition.reason}</span> : null}
      {differs ? (
        <button type="button" className="btn btn-sm bf-add-row" onClick={() => change(written)}>
          <Icon name="refresh" size={13} />
          {t('whatsapp.templates.rewrite')}
        </button>
      ) : null}
    </div>
  );
}

export function TemplateForm({ step, change, onSheet }: { step: TemplateStep; change: StepChange<TemplateStep>; onSheet: () => void }) {
  const t = useTranslator();
  const { templates } = useEditing();
  const known = useMemo(() => knownFrom(templates.accounts ?? []).flatMap((list) => list.templates), [templates.accounts]);
  const definition = step.template ? fitTemplate(known, plainTemplate(step)).definition : null;
  const login = step.category === 'authentication';
  const chooses = waitsForChoice(step);
  const cards = step.cards.length > 0;
  const offer = Boolean(step.offer || step.offerMinutes);
  const showsNext = !chooses || waitsForAnswer(step);
  return (
    <>
      <p className="bf-note">
        {t('botflow.form.templateNote')}{' '}
        <button type="button" className="link-button" onClick={onSheet}>
          {t('botflow.form.templateSheet')}
        </button>
      </p>
      <PickTemplate onPick={(picked) => change(stepFromTemplate(picked, step))} />
      {definition ? <ApprovedLine step={step} definition={definition} change={change} /> : null}
      <LineField label={t('botflow.form.templateName')} mono variables={false} value={step.template} max={512} placeholder="order_update" onChange={(template) => change({ template: template.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '') }, 'template')} />
      <div className="bf-pair">
        <TemplateLanguageField value={step.language} onChange={(language) => change({ language })} />
        <PickField label={t('botflow.form.category')} value={step.category} options={TEMPLATE_CATEGORIES.map((category) => ({ value: category, label: t(`botflow.category.${category}`) }))} onChange={(category) => change({ category })} />
      </div>
      {login ? (
        <LineField label={t('botflow.form.loginCode')} help={t('botflow.form.loginCodeHelp')} value={step.code} max={WA.loginCode} onChange={(code) => change({ code }, 'code')} />
      ) : (
        <>
          <AreaField rich label={t('botflow.form.templateText')} help={t('botflow.form.templateTextHelp')} rows={4} value={step.text} max={offer ? WA.offerBody : WA.body} onChange={(text) => change({ text }, 'text')} />
          <TemplateValueFields step={step} change={change} definition={definition} />
          <Fold title={t('botflow.form.extras')} open={!cards && (step.header.kind !== 'none' || Boolean(step.footer))}>
            <TemplateHeaderFields header={step.header} onChange={(header, tag) => change({ header }, tag ?? 'header')} />
            <LineField label={t('botflow.form.footer')} value={step.footer} max={WA.footer} variables={false} onChange={(footer) => change({ footer }, 'footer')} />
          </Fold>
          {cards ? null : <TemplateButtons step={step} change={change} />}
          <Fold title={t('botflow.form.cards')} badge={step.cards.length || undefined} open={cards}>
            <p className="hint">{t('botflow.form.cardsHint')}</p>
            <CardList step={step.id} cards={step.cards} links={false} template values={Boolean(step.saveAs)} onChange={(next, tag) => change({ cards: next, ...(next.length && !step.cards.length ? { category: 'marketing' as const, buttons: [], footer: '', header: templateHeaderSchema.parse({}) } : {}) }, tag)} />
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
      {showsNext ? <TargetField label={t(chooses ? 'botflow.form.nextForm' : takesOrders(step) ? 'botflow.form.nextOrder' : 'botflow.form.next')} step={step.id} exit="next" value={step.next} onChange={(next) => change({ next })} /> : null}
      <FailFields step={step} change={change as unknown as StepChange<never>} />
    </>
  );
}
