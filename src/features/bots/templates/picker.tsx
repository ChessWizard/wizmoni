'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import type { TemplateCategory } from '@/core/botflow/model';
import { TEMPLATE_CATEGORIES } from '@/core/botflow/model';
import { oneLine } from '@/core/botflow/text';
import type { ListedTemplate, TemplateFilter } from '@/core/whatsapp/accounts';
import { choosable, filterTemplates, knownFrom, listedTemplates } from '@/core/whatsapp/accounts';
import { measuredLink } from '@/core/whatsapp/template-step';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { pastedTemplates } from '@/core/whatsapp/templates';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { AccountNotes, QualityChip, StatusChip, templateLanguage } from './bits';
import type { TemplateLists } from './use-templates';

const STEP = 40;

function TemplateRow({ item, total, sending, onPick }: { item: ListedTemplate; total: number; sending: boolean; onPick: (definition: TemplateDefinition) => void }) {
  const t = useTranslator();
  const { definition, numbers } = item;
  const text = oneLine([definition.header?.text ?? '', definition.body.text].filter(Boolean).join(' '));
  const kinds = [...(definition.header && definition.header.kind !== 'text' && definition.header.kind !== 'other' ? [t(`botflow.header.${definition.header.kind}`)] : []), ...(definition.cards.length ? [t('whatsapp.templates.cards', { count: definition.cards.length })] : []), ...definition.buttons.flatMap((button) => (button.label ? [button.label] : []))];
  const measured = sending && measuredLink(definition);
  return (
    <li>
      <button type="button" className="tp-item" disabled={measured || !choosable(definition, sending)} onClick={() => onPick(definition)}>
        <span className="tp-head">
          <b className="mono">{definition.name}</b>
          <span className="tp-chips">
            <Chip>{templateLanguage(definition.language, t.locale)}</Chip>
            <Chip tone="info">{t(`botflow.category.${definition.category}`)}</Chip>
            {definition.status === 'APPROVED' || definition.status === 'UNKNOWN' ? null : <StatusChip definition={definition} />}
            <QualityChip quality={definition.quality} />
            {total > 1 && numbers.length < total ? <Chip tone="warn">{numbers.join(', ')}</Chip> : null}
          </span>
        </span>
        {text ? <span className="tp-text">{text}</span> : null}
        {kinds.length ? <span className="tp-kinds">{kinds.join(' · ')}</span> : null}
        {definition.reason ? <span className="tp-kinds">{definition.reason}</span> : null}
        {measured ? <span className="tp-kinds">{t('whatsapp.templates.measured')}</span> : null}
      </button>
    </li>
  );
}

export function TemplatePicker({ open, onClose, botId, lists, sending = false, category = '', onPick }: { open: boolean; onClose: () => void; botId: string; lists: TemplateLists; sending?: boolean; category?: TemplateCategory | ''; onPick: (definition: TemplateDefinition) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [filter, setFilter] = useState<TemplateFilter>({ text: '', language: '', category, sendable: true });
  const [shown, setShown] = useState(STEP);
  const [paste, setPaste] = useState('');
  const wanted = useDeferredValue(filter);
  const accounts = useMemo(() => lists.accounts ?? [], [lists.accounts]);
  const known = useMemo(() => knownFrom(accounts), [accounts]);
  const listed = useMemo(() => {
    const own = listedTemplates(known);
    const names = new Set(own.map(({ definition }) => `${definition.name}:${definition.language}`));
    return sending ? [...own, ...listedTemplates([{ number: '', templates: lists.flows }]).filter(({ definition }) => !names.has(`${definition.name}:${definition.language}`))] : own;
  }, [known, lists.flows, sending]);
  const found = useMemo(() => filterTemplates(listed, wanted), [listed, wanted]);
  const pasted = useMemo(() => (paste.trim() ? listedTemplates([{ number: '', templates: pastedTemplates(paste) }]) : []), [paste]);
  const languages = useMemo(() => [...new Set(listed.map(({ definition }) => definition.language))].sort(), [listed]);
  const oldest = known.length ? Math.min(...accounts.flatMap((account) => (account.at === null ? [] : [account.at]))) : null;
  const change = (patch: Partial<TemplateFilter>) => {
    setFilter((now) => ({ ...now, ...patch }));
    setShown(STEP);
  };
  const row = (item: ListedTemplate) => <TemplateRow key={`${item.definition.name}:${item.definition.language}`} item={item} total={item.numbers[0] ? known.length : 0} sending={sending} onPick={onPick} />;
  return (
    <Modal open={open} onClose={onClose} title={t('whatsapp.templates.title')} size="lg">
      <div className="stack">
        <p className="small muted">{t(sending ? 'whatsapp.templates.ledeSend' : 'whatsapp.templates.lede')}</p>
        {lists.failed ? <Notice tone="crit">{t('whatsapp.templates.problem.failed')}</Notice> : null}
        <AccountNotes accounts={accounts} botId={botId} />
        {listed.length ? (
          <>
            <div className="tp-tools">
              <input className="input" type="search" autoFocus value={filter.text} placeholder={t('whatsapp.templates.search')} aria-label={t('whatsapp.templates.search')} onChange={(event) => change({ text: event.target.value })} />
              {languages.length > 1 ? (
                <SelectBox className="select" value={filter.language} aria-label={t('botflow.form.language')} onChange={(event) => change({ language: event.target.value })}>
                  <option value="">{t('whatsapp.templates.allLanguages')}</option>
                  {languages.map((code) => (
                    <option key={code} value={code}>
                      {templateLanguage(code, t.locale)}
                    </option>
                  ))}
                </SelectBox>
              ) : null}
              <SelectBox className="select" value={filter.category} aria-label={t('botflow.form.category')} onChange={(event) => change({ category: event.target.value as TemplateCategory | '' })}>
                <option value="">{t('whatsapp.templates.allCategories')}</option>
                {TEMPLATE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {t(`botflow.category.${category}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="spread wrap">
              <label className="check">
                <input type="checkbox" checked={filter.sendable} onChange={(event) => change({ sendable: event.target.checked })} />
                <span>{t('whatsapp.templates.onlyApproved')}</span>
              </label>
              {known.length ? (
                <span className="row small muted">
                  {oldest !== null && Number.isFinite(oldest) ? t('whatsapp.templates.readAt', { ago: format.ago(oldest) }) : null}
                  <button type="button" className="btn btn-sm btn-ghost" disabled={lists.busy} onClick={lists.refresh}>
                    <Icon name="refresh" size={13} className={lists.busy ? 'spin' : undefined} />
                    {t('whatsapp.templates.refresh')}
                  </button>
                </span>
              ) : null}
            </div>
            {known.some((list) => list.partial) ? <Notice>{t('whatsapp.templates.partial')}</Notice> : null}
            {found.length ? <ul className="tp-list">{found.slice(0, shown).map(row)}</ul> : <p className="small muted">{t('whatsapp.templates.none')}</p>}
            {found.length > shown ? (
              <button type="button" className="btn btn-sm" onClick={() => setShown((count) => count + STEP)}>
                {t('whatsapp.templates.more', { count: found.length - shown })}
              </button>
            ) : null}
          </>
        ) : lists.busy ? (
          <p className="row small muted" role="status">
            <Icon name="refresh" size={14} className="spin" />
            {t('whatsapp.templates.reading')}
          </p>
        ) : accounts.length && accounts.some((account) => account.problem === null) ? (
          <p className="small muted">{t('whatsapp.templates.empty')}</p>
        ) : accounts.length || lists.failed ? null : (
          <p className="small muted">{t('whatsapp.templates.noNumber')}</p>
        )}
        <details className="bf-fold" open={!lists.busy && !listed.length}>
          <summary>
            <Icon name="chevron" size={13} />
            <span>{t('whatsapp.templates.paste')}</span>
          </summary>
          <div className="bf-fold-body">
            <p className="hint">{t('whatsapp.templates.pasteHint')}</p>
            <textarea className="textarea mono" rows={5} value={paste} spellCheck={false} aria-label={t('whatsapp.templates.paste')} placeholder={'{ "name": "order_update", "language": "en", "components": [ … ] }'} onChange={(event) => setPaste(event.target.value)} />
            {pasted.length ? <ul className="tp-list">{pasted.map(row)}</ul> : paste.trim() ? <p className="error-text small">{t('whatsapp.templates.pasteNone')}</p> : null}
          </div>
        </details>
      </div>
    </Modal>
  );
}
