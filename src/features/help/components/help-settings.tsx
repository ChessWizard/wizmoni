'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CenterText, HelpLanguage, HelpLink, LanguageTexts } from '@/core/help/model';
import { HELP_LANGUAGES, MAX_LINKS } from '@/core/help/model';
import { LANGUAGE_INFO } from '@/core/languages/model';
import type { HelpCenterView } from '@/services/help/centers';
import type { DomainCheck } from '@/services/status/domains';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { DomainResult } from '@/features/status/components/status-settings';
import { checkHelpDomainAction, deleteHelpCenterAction, saveHelpCenterAction } from '../actions';
import type { HelpScreenData } from './help-screen';

const ACCENT = /^#[0-9a-f]{6}$/;

function emptyText(): CenterText {
  return { title: '', description: '', links: [], contact: '' };
}

function LanguageTextFields({ code, text, links, contact, readOnly, onChange }: { code: HelpLanguage; text: CenterText; links: HelpLink[]; contact: HelpLink; readOnly: boolean; onChange: (text: CenterText) => void }) {
  const t = useTranslator();
  const info = LANGUAGE_INFO[code];
  const dir = info.rtl ? 'rtl' : 'ltr';
  const named = links.map((link, index) => ({ link, index })).filter(({ link }) => link.label.trim() || link.url.trim());
  const filled = Boolean(text.title || text.description);
  return (
    <details className="hc-lang-texts">
      <summary>
        <span lang={code}>{info.native}</span>
        <Chip tone={filled ? 'ok' : 'muted'}>{filled ? t('help.settings.textsFilled') : t('help.settings.textsDefault')}</Chip>
      </summary>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`help-title-${code}`}>{t('help.field.title')}</label>
          <input id={`help-title-${code}`} className="input" lang={code} dir={dir} value={text.title} maxLength={120} disabled={readOnly} onChange={(event) => onChange({ ...text, title: event.target.value })} />
        </div>
        <div className="field full">
          <label htmlFor={`help-description-${code}`}>{t('help.field.description')}</label>
          <textarea id={`help-description-${code}`} className="textarea" rows={2} lang={code} dir={dir} value={text.description} maxLength={400} disabled={readOnly} onChange={(event) => onChange({ ...text, description: event.target.value })} />
        </div>
        {named.map(({ link, index }) => (
          <div key={index} className="field">
            <label htmlFor={`help-link-${code}-${index}`}>{t('help.settings.linkIn', { label: link.label || link.url })}</label>
            <input
              id={`help-link-${code}-${index}`}
              className="input"
              lang={code}
              dir={dir}
              value={text.links[index] ?? ''}
              maxLength={40}
              placeholder={link.label}
              disabled={readOnly}
              onChange={(event) => {
                const labels = links.map((_, at) => text.links[at] ?? '');
                labels[index] = event.target.value;
                onChange({ ...text, links: labels });
              }}
            />
          </div>
        ))}
        {contact.label.trim() || contact.url.trim() ? (
          <div className="field">
            <label htmlFor={`help-contact-${code}`}>{t('help.settings.linkIn', { label: contact.label || contact.url })}</label>
            <input id={`help-contact-${code}`} className="input" lang={code} dir={dir} value={text.contact} maxLength={40} placeholder={contact.label} disabled={readOnly} onChange={(event) => onChange({ ...text, contact: event.target.value })} />
          </div>
        ) : null}
      </div>
      <span className="hint">{t('help.settings.textsHint')}</span>
    </details>
  );
}

export function HelpSettings({ data, center }: { data: HelpScreenData; center: HelpCenterView }) {
  const t = useTranslator();
  const router = useRouter();
  const [enabled, setEnabled] = useState(center.enabled);
  const [title, setTitle] = useState(center.title);
  const [slug, setSlug] = useState(center.slug);
  const [description, setDescription] = useState(center.description ?? '');
  const [language, setLanguage] = useState<HelpLanguage>(center.language);
  const [languages, setLanguages] = useState<HelpLanguage[]>(center.languages);
  const [texts, setTexts] = useState<LanguageTexts<CenterText>>(center.texts);
  const [noindex, setNoindex] = useState(center.noindex);
  const [accent, setAccent] = useState(center.accent ?? '');
  const [domain, setDomain] = useState(center.domain ?? '');
  const [links, setLinks] = useState<HelpLink[]>(center.config.links);
  const [contact, setContact] = useState<HelpLink>(center.config.contact ?? { label: '', url: '' });
  const [result, setResult] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [check, setCheck] = useState<DomainCheck | { error: string } | null>(null);
  const [pending, start] = useTransition();
  const [checking, startCheck] = useTransition();
  const readOnly = !data.canConfigure;
  const previewAccent = ACCENT.test(accent) ? accent : null;

  const save = () =>
    start(async () => {
      const filled = links.filter((link) => link.label.trim() || link.url.trim());
      const saved = await saveHelpCenterAction(data.project.id, {
        title,
        slug,
        description,
        language,
        languages,
        texts,
        enabled,
        noindex,
        domain: domain.trim() || null,
        accent: accent || null,
        links: filled,
        contact: contact.label.trim() || contact.url.trim() ? contact : null,
      });
      setResult('error' in saved ? { tone: 'crit', text: t(saved.error as MessageKey) } : { tone: 'ok', text: t('form.saved') });
      if (!('error' in saved)) router.refresh();
    });

  const setLink = (index: number, patch: Partial<HelpLink>) => setLinks((current) => current.map((link, at) => (at === index ? { ...link, ...patch } : link)));

  const removeLink = (index: number) => {
    setLinks((current) => current.filter((_, at) => at !== index));
    setTexts((current) => Object.fromEntries(Object.entries(current).map(([code, text]) => [code, { ...text, links: text.links.filter((_, at) => at !== index) }])) as LanguageTexts<CenterText>);
  };

  const toggleLanguage = (code: HelpLanguage, on: boolean) => setLanguages((current) => HELP_LANGUAGES.filter((item) => item !== language && (item === code ? on : current.includes(item))));

  const changeDefault = (next: HelpLanguage) => {
    if (next === language) return;
    if (!languages.includes(next)) {
      setLanguage(next);
      return;
    }
    const incoming = texts[next] ?? emptyText();
    const outgoing: CenterText = { title, description, links: links.map((link) => link.label), contact: contact.label };
    setTitle(incoming.title || title);
    setDescription(incoming.description || description);
    setLinks((current) => current.map((link, at) => ({ ...link, label: incoming.links[at] || link.label })));
    setContact((current) => ({ ...current, label: incoming.contact || current.label }));
    setTexts((current) => {
      const copy: LanguageTexts<CenterText> = { ...current, [language]: outgoing };
      delete copy[next];
      return copy;
    });
    setLanguages((current) => HELP_LANGUAGES.filter((item) => item !== next && (item === language || current.includes(item))));
    setLanguage(next);
  };

  const switched = language !== center.language && center.languages.includes(language);

  return (
    <div className="stack">
      <Panel title={t('help.settings.general')} icon="book">
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={enabled} disabled={readOnly} onChange={(event) => setEnabled(event.target.checked)} />
            <b>{t('help.field.enabled')}</b>
            <Chip tone={center.enabled ? 'ok' : 'muted'}>{center.enabled ? t('help.public') : t('help.private')}</Chip>
          </label>
          <span className="hint">{t('help.field.enabledHint')}</span>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="help-title">{t('help.field.title')}</label>
              <input id="help-title" className="input" value={title} maxLength={120} disabled={readOnly} onChange={(event) => setTitle(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="help-slug">{t('help.field.slug')}</label>
              <div className="input-group">
                <span className="input-prefix small faint">/help/</span>
                <input id="help-slug" className="input" value={slug} maxLength={64} disabled={readOnly} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
              </div>
            </div>
            <div className="field full">
              <label htmlFor="help-description">{t('help.field.description')}</label>
              <textarea id="help-description" className="textarea" rows={2} maxLength={400} value={description} disabled={readOnly} onChange={(event) => setDescription(event.target.value)} />
              <span className="hint">{t('help.field.descriptionHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="help-accent">{t('help.field.accent')}</label>
              <div className="row wrap">
                <input type="color" aria-label={t('help.field.accent')} value={previewAccent ?? '#2563eb'} disabled={readOnly} onChange={(event) => setAccent(event.target.value)} />
                <input id="help-accent" className="input mono" style={{ maxWidth: 140 }} value={accent} maxLength={7} placeholder={t('help.field.accentDefault')} disabled={readOnly} onChange={(event) => setAccent(event.target.value.trim().toLowerCase())} />
                {accent ? (
                  <button type="button" className="btn btn-sm btn-ghost" disabled={readOnly} onClick={() => setAccent('')}>
                    {t('help.field.accentReset')}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
          <div className="field">
            <span className="label">{t('help.field.address')}</span>
            {data.siteUrl ? (
              <div className="row wrap">
                <code className="small">{data.siteUrl}</code>
                <CopyButton text={data.siteUrl} />
              </div>
            ) : (
              <span className="hint">{t('help.field.addressHint')}</span>
            )}
          </div>
          <label className="check">
            <input type="checkbox" checked={noindex} disabled={readOnly} onChange={(event) => setNoindex(event.target.checked)} />
            {t('help.field.noindex')}
          </label>
        </div>
      </Panel>

      <Panel title={t('help.settings.languages')} icon="globe">
        <div className="stack">
          <p className="small muted">{t('help.settings.languagesLede')}</p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="help-language">{t('help.field.language')}</label>
              <SelectBox id="help-language" className="select" value={language} disabled={readOnly} onChange={(event) => changeDefault(event.target.value as HelpLanguage)}>
                {HELP_LANGUAGES.map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_INFO[code].native}
                  </option>
                ))}
              </SelectBox>
              <span className="hint">{t('help.field.languageHint')}</span>
            </div>
          </div>
          {switched ? <Notice tone="warn">{t('help.settings.switchNote', { language: t(`language.${language}`), previous: t(`language.${center.language}`) })}</Notice> : null}
          <div className="field">
            <span className="label">{t('help.settings.extraLanguages')}</span>
            <div className="bot-langs">
              {HELP_LANGUAGES.filter((code) => code !== language).map((code) => (
                <label key={code} className="check">
                  <input type="checkbox" checked={languages.includes(code)} disabled={readOnly} onChange={(event) => toggleLanguage(code, event.target.checked)} />
                  <span lang={code}>{LANGUAGE_INFO[code].native}</span>
                </label>
              ))}
            </div>
            <span className="hint">{t('help.settings.extraLanguagesHint')}</span>
          </div>
          {languages.map((code) => (
            <LanguageTextFields key={code} code={code} text={texts[code] ?? emptyText()} links={links} contact={contact} readOnly={readOnly} onChange={(text) => setTexts((current) => ({ ...current, [code]: text }))} />
          ))}
        </div>
      </Panel>

      <Panel title={t('help.settings.header')} icon="link">
        <div className="stack">
          <p className="small muted">{t('help.settings.headerLede')}</p>
          {links.map((link, index) => (
            <div key={index} className="hc-link-row">
              <input className="input" value={link.label} maxLength={40} placeholder={t('help.field.linkLabel')} aria-label={t('help.field.linkLabel')} disabled={readOnly} onChange={(event) => setLink(index, { label: event.target.value })} />
              <input className="input mono" value={link.url} maxLength={500} placeholder="https://" aria-label={t('help.field.linkUrl')} disabled={readOnly} onChange={(event) => setLink(index, { url: event.target.value })} />
              <button type="button" className="btn btn-sm btn-ghost" disabled={readOnly} onClick={() => removeLink(index)} aria-label={t('common.remove')} title={t('common.remove')}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
          {links.length < MAX_LINKS ? (
            <div>
              <button type="button" className="btn btn-sm" disabled={readOnly} onClick={() => setLinks((current) => [...current, { label: '', url: '' }])}>
                <Icon name="plus" size={14} />
                {t('help.field.addLink')}
              </button>
            </div>
          ) : null}
          <div className="field">
            <span className="label">{t('help.field.contact')}</span>
            <div className="hc-link-row">
              <input className="input" value={contact.label} maxLength={40} placeholder={t('help.field.contactLabel')} aria-label={t('help.field.contactLabel')} disabled={readOnly} onChange={(event) => setContact((current) => ({ ...current, label: event.target.value }))} />
              <input className="input mono" value={contact.url} maxLength={500} placeholder="https:// · mailto:" aria-label={t('help.field.linkUrl')} disabled={readOnly} onChange={(event) => setContact((current) => ({ ...current, url: event.target.value }))} />
            </div>
            <span className="hint">{t('help.field.contactHint')}</span>
          </div>
        </div>
      </Panel>

      <Panel title={t('help.domain.title')} icon="globe">
        <div className="stack">
          <div className="small muted">{t('help.domain.lede')}</div>
          <div className="field">
            <label htmlFor="help-domain">{t('statusPage.domain.field')}</label>
            <input id="help-domain" className="input mono" value={domain} maxLength={253} placeholder="help.example.com" disabled={readOnly} onChange={(event) => setDomain(event.target.value)} />
            <span className="hint">{t('help.domain.hint')}</span>
          </div>
          {center.domain ? (
            <>
              <ol className="small">
                <li>{t('statusPage.domain.step1', { domain: center.domain })}</li>
                <li>{t('statusPage.domain.step2', { domain: center.domain, target: data.consoleUrl ? new URL(data.consoleUrl).host : t('statusPage.domain.consoleHost') })}</li>
                <li>{t('help.domain.step3')}</li>
              </ol>
              <div className="row wrap">
                <code className="small">{`https://${center.domain}/`}</code>
                <CopyButton text={`https://${center.domain}/`} />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={checking || domain.trim() !== center.domain || !center.enabled}
                  onClick={() =>
                    startCheck(async () => {
                      setCheck(await checkHelpDomainAction(data.project.id));
                    })
                  }
                >
                  <Icon name={checking ? 'refresh' : 'check'} size={14} className={checking ? 'spin' : undefined} />
                  {t('statusPage.domain.check')}
                </button>
              </div>
              {!center.enabled ? <span className="hint">{t('help.domain.enableFirst')}</span> : null}
              {check ? <DomainResult check={check} /> : null}
            </>
          ) : (
            <span className="hint">{t('statusPage.domain.saveFirst')}</span>
          )}
        </div>
      </Panel>

      {data.canConfigure ? (
        <div className="row wrap">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name={pending ? 'refresh' : 'check'} size={16} className={pending ? 'spin' : undefined} />
            {t('common.save')}
          </button>
          {result ? <Notice tone={result.tone}>{result.text}</Notice> : null}
          <span className="grow" />
          <ConfirmButton
            label={t('help.delete')}
            title={t('help.deleteTitle')}
            body={t('help.deleteBody', { pages: center.pages.length })}
            confirmLabel={t('help.deleteConfirm')}
            variant="danger"
            icon="trash"
            onConfirm={async () => {
              await deleteHelpCenterAction(data.project.id);
              router.push(`/p/${data.project.slug}/help`);
              router.refresh();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
