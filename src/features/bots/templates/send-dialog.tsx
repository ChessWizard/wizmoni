'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { TemplateStep } from '@/core/botflow/compose-template';
import { WA } from '@/core/botflow/model';
import { newTemplateStep, teamTemplate } from '@/core/whatsapp/template-step';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { failureText } from '@/shared/i18n/flow-texts';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { sendTeamTemplateAction } from '../actions';
import { OutBubble } from '../flows/bubble';
import type { StepChange } from '../flows/context';
import { CheckField, LineField, NumberField } from '../flows/fields';
import { MediaFields, ProductItems } from '../flows/message-fields';
import { QualityChip, StatusChip, templateLanguage } from './bits';
import { TemplatePicker } from './picker';
import { useTemplateLists } from './use-templates';
import { TemplateHeaderFields, TemplateValueFields } from './values';

export interface TemplateReceiver {
  conversationId: string;
  name: string;
  stopped: boolean;
  withTeam: boolean;
}

export interface SendingNumber {
  id: string;
  label: string;
}

const PREVIEW_MS = Date.UTC(2027, 0, 1, 9, 0);

function ButtonInputs({ step, change }: { step: TemplateStep; change: StepChange<TemplateStep> }) {
  const t = useTranslator();
  const put = (id: string, value: string) => change({ buttons: step.buttons.map((button) => (button.id === id ? { ...button, value } : button)) });
  return (
    <>
      {step.buttons.map((button) => {
        if (button.type === 'copy') return <LineField key={button.id} label={t('botflow.form.copyCode')} value={button.value} max={WA.copyCode} mono variables={false} onChange={(value) => put(button.id, value)} />;
        if (button.type === 'catalog') return <LineField key={button.id} label={t('botflow.form.thumbnail')} help={t('botflow.form.thumbnailHelp')} mono value={button.value} max={200} variables={false} onChange={(value) => put(button.id, value)} />;
        if (button.type !== 'products') return null;
        return (
          <div key={button.id} className="bf-block">
            <h4>{t('botflow.button.products')}</h4>
            <ProductItems items={step.products} sections onChange={(products) => change({ products })} />
          </div>
        );
      })}
    </>
  );
}

function CardInputs({ step, change }: { step: TemplateStep; change: StepChange<TemplateStep> }) {
  const t = useTranslator();
  if (!step.cards.length) return null;
  return (
    <div className="bf-block">
      <h4>{t('botflow.form.cards')}</h4>
      {step.cards.map((card, index) => (
        <div key={card.id} className="bf-option">
          <span className="row small">
            <span className="bf-num">{index + 1}</span>
            {card.text || t('botflow.form.cardNumber', { number: index + 1 })}
          </span>
          <MediaFields kind={card.video ? 'video' : 'image'} url={card.url} filename="" variables={false} onChange={(patch) => ('url' in patch ? change({ cards: step.cards.map((item) => (item.id === card.id ? { ...item, url: patch.url } : item)) }) : undefined)} />
        </div>
      ))}
    </div>
  );
}

export function TemplateSendDialog({ botId, receiver, numbers = [], onClose }: { botId: string; receiver: TemplateReceiver | null; numbers?: readonly SendingNumber[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const lists = useTemplateLists(botId, true);
  const [definition, setDefinition] = useState<TemplateDefinition | null>(null);
  const [step, setStep] = useState<TemplateStep | null>(null);
  const [channelId, setChannelId] = useState(numbers[0]?.id ?? '');
  const [to, setTo] = useState('');
  const [name, setName] = useState('');
  const [botAnswers, setBotAnswers] = useState(!receiver?.withTeam);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const out = useMemo(() => (step ? teamTemplate(step, PREVIEW_MS) : null), [step]);
  const change: StepChange<TemplateStep> = (patch) => {
    setResult(null);
    setStep((now) => (now ? { ...now, ...patch } : now));
  };

  if (!definition || !step || !out) {
    return (
      <TemplatePicker
        open
        sending
        botId={botId}
        lists={lists}
        onClose={onClose}
        onPick={(picked) => {
          setDefinition(picked);
          setStep(newTemplateStep(picked));
          setResult(null);
        }}
      />
    );
  }

  const [gap] = out.gaps ?? [];
  const login = out.code === null ? undefined : { text: definition.body.text.replace(/\{\{\s*\w+\s*\}\}/, () => out.code || '{{1}}'), button: definition.buttons[0]?.label ?? '' };
  const phone = to.replace(/\D/g, '');
  const ready = !gap && (receiver !== null || phone.length >= 7);
  const send = () =>
    start(async () => {
      const sent = await sendTeamTemplateAction(botId, receiver ? { conversationId: receiver.conversationId, step, botAnswers } : { channelId, to, name, step, botAnswers });
      if (sent && 'ok' in sent) {
        onClose();
        if (receiver) router.refresh();
        else if (sent.id) router.push(`/bots/${botId}/conversations/${sent.id}`);
        return;
      }
      setResult(sent && 'error' in sent && sent.detail ? { ...sent, detail: failureText(t, sent.detail) } : sent);
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={receiver ? t('whatsapp.templates.sendTo', { name: receiver.name }) : t('whatsapp.templates.send')}
      footer={
        <>
          <button type="button" className="btn" disabled={pending} onClick={() => setDefinition(null)}>
            {t('whatsapp.templates.another')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !ready} onClick={send}>
            <Icon name="send" size={14} />
            {t('whatsapp.templates.sendNow')}
          </button>
        </>
      }
    >
      <div className="tp-send">
        <div className="stack">
          <span className="row wrap">
            <b className="mono">{definition.name}</b>
            <Chip>{templateLanguage(definition.language, t.locale)}</Chip>
            <Chip tone="info">{t(`botflow.category.${definition.category}`)}</Chip>
            {definition.status === 'APPROVED' ? null : <StatusChip definition={definition} />}
            <QualityChip quality={definition.quality} />
          </span>
          {receiver?.stopped && definition.category === 'marketing' ? <Notice tone="warn">{t('whatsapp.templates.stopped')}</Notice> : null}
          {receiver ? null : (
            <>
              {numbers.length > 1 ? (
                <div className="field">
                  <label htmlFor="tp-number">{t('whatsapp.templates.from')}</label>
                  <SelectBox id="tp-number" className="select" value={channelId} onChange={(event) => setChannelId(event.target.value)}>
                    {numbers.map((number) => (
                      <option key={number.id} value={number.id}>
                        {number.label}
                      </option>
                    ))}
                  </SelectBox>
                </div>
              ) : null}
              <div className="bf-pair">
                <div className="field">
                  <label htmlFor="tp-to">{t('whatsapp.templates.to')}</label>
                  <input id="tp-to" className="input" type="tel" inputMode="tel" autoComplete="off" value={to} placeholder="+90 555 123 45 67" onChange={(event) => setTo(event.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="tp-name">{t('whatsapp.templates.name')}</label>
                  <input id="tp-name" className="input" autoComplete="off" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
                </div>
              </div>
              <Notice>{t('whatsapp.templates.consent')}</Notice>
            </>
          )}
          {step.category === 'authentication' ? <LineField label={t('botflow.form.loginCode')} value={step.code} max={WA.loginCode} mono variables={false} onChange={(code) => change({ code })} /> : null}
          <TemplateHeaderFields fixed header={step.header} variables={false} onChange={(header) => change({ header })} />
          <TemplateValueFields step={step} change={change} definition={definition} variables={false} />
          <ButtonInputs step={step} change={change} />
          <CardInputs step={step} change={change} />
          {step.offer ? <NumberField label={t('botflow.form.offerMinutes')} value={step.offerMinutes} min={0} max={43_200} suffix={t('botflow.unit.minutesShort')} onChange={(offerMinutes) => change({ offerMinutes })} /> : null}
          <CheckField label={t('whatsapp.templates.botAnswers')} hint={t('whatsapp.templates.botAnswersHint')} checked={botAnswers} onChange={setBotAnswers} />
        </div>
        <section className="bf-preview" aria-label={t('botflow.preview.title')}>
          <h4>{t('botflow.preview.title')}</h4>
          <div className="wa-chat is-static">
            <OutBubble out={out} expand login={login} />
          </div>
          {gap ? <p className="hint">{t(`botflow.gap.${gap.part}`, { name: gap.name })}</p> : null}
        </section>
      </div>
      <FormResultLine result={result} />
    </Modal>
  );
}
