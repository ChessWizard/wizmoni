'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { BotDesign, DesignArea } from '@/core/bots/design';
import { DESIGN_AREAS, MAX_DESIGN_PROMPT, MAX_DESIGN_REFERENCE } from '@/core/bots/design';
import type { BotDetail } from '@/services/bots/views';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Notice, Panel } from '@/shared/ui/primitives';
import { applyBotDesignAction, designBotAction } from '../actions';

const FIELDS = ['description', 'persona', 'tone', 'answerLength', 'addressForm', 'emoji', 'language', 'languages', 'primaryLanguage', 'greeting', 'unknownPolicy', 'handoffMessage', 'avoid'] as const;
type DesignField = (typeof FIELDS)[number];
type Values = Pick<BotDesign, DesignField>;

const LABEL: Record<DesignField, MessageKey> = {
  description: 'bots.field.description',
  persona: 'bots.field.persona',
  tone: 'bots.field.tone',
  answerLength: 'bots.field.length',
  addressForm: 'bots.field.addressForm',
  emoji: 'bots.field.emoji',
  language: 'bots.field.language',
  languages: 'bots.field.languages',
  primaryLanguage: 'bots.field.primaryLanguage',
  greeting: 'bots.field.greeting',
  unknownPolicy: 'bots.field.unknown',
  handoffMessage: 'bots.field.handoffMessage',
  avoid: 'bots.field.avoid',
};

const LONG: ReadonlySet<DesignField> = new Set(['persona', 'greeting', 'handoffMessage', 'avoid', 'description']);

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function BotClaude({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const { bot } = data;
  const [areas, setAreas] = useState<ReadonlySet<DesignArea>>(() => new Set(DESIGN_AREAS));
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState('');
  const [design, setDesign] = useState<BotDesign | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<{ fields: number; knowledge: number } | null>(null);
  const [running, startRun] = useTransition();
  const [applying, startApply] = useTransition();

  const current: Values = {
    description: bot.description,
    persona: bot.config.persona,
    tone: bot.config.tone,
    answerLength: bot.config.answerLength,
    addressForm: bot.config.addressForm,
    emoji: bot.config.emoji,
    language: bot.config.language,
    languages: bot.config.languages,
    primaryLanguage: bot.config.primaryLanguage,
    greeting: bot.config.greeting,
    unknownPolicy: bot.config.unknownPolicy,
    handoffMessage: bot.config.handoffMessage,
    avoid: bot.config.avoid,
  };
  const changed = design ? FIELDS.filter((field) => !same(design[field], current[field])) : [];
  const chosenFields = changed.filter((field) => !skipped.has(field));
  const chosenKnowledge = design ? design.knowledge.filter((entry, index) => !skipped.has(`k${index}`)) : [];
  const count = chosenFields.length + chosenKnowledge.length;

  const shown = <F extends DesignField>(field: F, value: Values[F]): string => {
    if (value === null || value === '') return t('bots.design.empty');
    if (field === 'tone') return t(`bots.tone.${value as Values['tone']}`);
    if (field === 'answerLength') return t(`bots.length.${value as Values['answerLength']}`);
    if (field === 'addressForm') return t(`bots.address.${value as Values['addressForm']}`);
    if (field === 'emoji') return t(`bots.emoji.${value as Values['emoji']}`);
    if (field === 'unknownPolicy') return t(`bots.unknown.${value as Values['unknownPolicy']}`);
    if (field === 'language') {
      const language = value as Values['language'];
      return language === 'auto' ? t('bots.language.auto') : t('bots.language.fixed', { language: t(`language.${language}`) });
    }
    if (field === 'languages') {
      const list = value as Values['languages'];
      return list.length ? list.map((code) => t(`language.${code}`)).join(', ') : t('bots.design.anyLanguage');
    }
    if (field === 'primaryLanguage') return t(`language.${value as NonNullable<Values['primaryLanguage']>}`);
    return String(value);
  };

  const toggleArea = (area: DesignArea, on: boolean) =>
    setAreas((now) => {
      const next = new Set(now);
      if (on) next.add(area);
      else next.delete(area);
      return next;
    });

  const toggle = (key: string) =>
    setSkipped((now) => {
      const next = new Set(now);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const run = () =>
    startRun(async () => {
      setError(null);
      setApplied(null);
      const result = await designBotAction(bot.id, { prompt, reference, areas: DESIGN_AREAS.filter((area) => areas.has(area)) });
      if ('error' in result) {
        setError(result.error);
        setDesign(null);
      } else {
        setDesign(result.design);
        setSkipped(new Set());
      }
    });

  const apply = () =>
    startApply(async () => {
      if (!design) return;
      setError(null);
      const fields = Object.fromEntries(chosenFields.map((field) => [field, design[field]]));
      const result = await applyBotDesignAction(bot.id, { fields, knowledge: chosenKnowledge });
      if (result && 'error' in result) {
        setError(result.error);
        if (result.fields || result.knowledge) router.refresh();
        return;
      }
      setApplied({ fields: result?.fields ?? 0, knowledge: result?.knowledge ?? 0 });
      setDesign(null);
      router.refresh();
    });

  return (
    <div className="stack">
      <Panel title={t('bots.design.title')} icon="assistant">
        <div className="stack">
          <p className="small muted">{t('bots.design.lede')}</p>
          <Notice>{t('bots.design.privacy')}</Notice>
          <fieldset className="field bot-group">
            <legend className="label">{t('bots.design.areas')}</legend>
            <div className="bot-design-areas">
              {DESIGN_AREAS.map((area) => (
                <label key={area} className="check bot-design-area">
                  <input type="checkbox" checked={areas.has(area)} disabled={running} onChange={(event) => toggleArea(area, event.target.checked)} />
                  <span>
                    <b>{t(`bots.design.area.${area}`)}</b>
                    <span className="xs faint">{t(`bots.design.area.${area}Hint`)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label htmlFor="bot-design-prompt">{t('bots.design.prompt')}</label>
            <textarea id="bot-design-prompt" className="textarea" rows={4} maxLength={MAX_DESIGN_PROMPT} value={prompt} disabled={running} placeholder={t('bots.design.promptPlaceholder')} onChange={(event) => setPrompt(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="bot-design-reference">{t('bots.design.reference')}</label>
            <textarea id="bot-design-reference" className="textarea mono" rows={6} maxLength={MAX_DESIGN_REFERENCE} value={reference} disabled={running} placeholder={t('bots.design.referencePlaceholder')} onChange={(event) => setReference(event.target.value)} />
            <span className="hint">
              {t('bots.design.referenceHint')} · {format.number(reference.length)} / {format.number(MAX_DESIGN_REFERENCE)}
            </span>
          </div>
          <div className="row wrap">
            <button type="button" className="btn btn-primary" disabled={running || !areas.size || (!prompt.trim() && !reference.trim())} onClick={run}>
              <Icon name={running ? 'refresh' : 'assistant'} size={16} className={running ? 'spin' : undefined} />
              {running ? t('bots.design.running') : t('bots.design.run')}
            </button>
            <span className="xs faint">{t('bots.design.modelHint')}</span>
          </div>
          {error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : error}</Notice> : null}
          {applied ? (
            <Notice tone="ok">
              {t('bots.design.appliedText', { fields: applied.fields, knowledge: applied.knowledge })} <Link href={`/bots/${bot.id}?tab=identity`}>{t('bots.design.review')}</Link>
            </Notice>
          ) : null}
        </div>
      </Panel>
      {design ? (
        <Panel
          title={t('bots.design.proposal')}
          icon="layers"
          actions={
            <>
              <button type="button" className="btn btn-sm" disabled={applying} onClick={() => setDesign(null)}>
                {t('bots.design.discard')}
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={applying || !count} onClick={apply}>
                <Icon name={applying ? 'refresh' : 'check'} size={14} className={applying ? 'spin' : undefined} />
                {t('bots.design.apply', { count })}
              </button>
            </>
          }
        >
          <div className="stack">
            {design.summary ? <p className="small">{design.summary}</p> : null}
            {changed.length || design.knowledge.length ? <p className="xs faint">{t('bots.design.proposalHint')}</p> : <Notice>{t('bots.design.noChanges')}</Notice>}
            {changed.length ? (
              <ul className="bot-design-list">
                {changed.map((field) => (
                  <li key={field} className="bot-design-row">
                    <label className="check">
                      <input type="checkbox" checked={!skipped.has(field)} onChange={() => toggle(field)} />
                      <b>{t(LABEL[field])}</b>
                    </label>
                    <div className="bot-design-values">
                      <div className="bot-design-value">
                        <span className="xs faint">{t('bots.design.now')}</span>
                        <div className={LONG.has(field) ? 'bot-design-text' : 'small'}>{shown(field, current[field])}</div>
                      </div>
                      <div className="bot-design-value is-new">
                        <span className="xs faint">{t('bots.design.proposed')}</span>
                        <div className={LONG.has(field) ? 'bot-design-text' : 'small'}>{shown(field, design[field])}</div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            {design.knowledge.length ? (
              <div className="stack-xs">
                <b className="small">{t('bots.design.newKnowledge')}</b>
                <ul className="bot-design-list">
                  {design.knowledge.map((entry, index) => (
                    <li key={`${entry.title}-${index}`} className="bot-design-row">
                      <label className="check">
                        <input type="checkbox" checked={!skipped.has(`k${index}`)} onChange={() => toggle(`k${index}`)} />
                        <b>{entry.title}</b>
                      </label>
                      <details className="bot-design-entry">
                        <summary className="xs">{t('bots.design.showEntry', { count: format.number(entry.content.length) })}</summary>
                        <div className="bot-design-text">{entry.content}</div>
                      </details>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
