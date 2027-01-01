'use client';

import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { paintsOf, usualTokens } from '@/core/sdk/colors';
import type { SdkOption, WidgetPart } from '@/core/sdk/manifest';
import { said, sampleOf } from '@/core/sdk/manifest';
import type { Settings } from '@/core/sdk/settings';
import { cleanValue, counts, launcherOf, withPresets } from '@/core/sdk/settings';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { hasKey, saidText } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox, foldText } from '@/shared/ui/select-box';
import { CodeEditor } from '@/shared/ui/code-editor';
import { Frame, OptionField, TokenField } from './option-field';
import type { Placing } from './place-field';

const GROUP_ICON: Record<string, IconName> = { place: 'fit', logo: 'image', look: 'palette', words: 'message', shown: 'eye', behaviour: 'settings', people: 'identity', code: 'code' };
const MOST_FOUND = 40;

type Texts = Record<string, string>;
type Change = (settings: Settings, mark?: string | null) => void;

const textsIn = (settings: Settings, name: string): Texts => (settings[name] ?? {}) as Texts;
const without = <T,>(record: Record<string, T>, name: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => key !== name));

function withText(settings: Settings, group: string, name: string, value: string | undefined): Settings {
  const others = without(textsIn(settings, group), name);
  const next = value === undefined ? others : { ...others, [name]: value };
  return Object.keys(next).length ? { ...settings, [group]: next } : without(settings, group);
}

function withOption(settings: Settings, option: SdkOption, value: unknown): Settings {
  const rest = without(settings, option.name);
  const clean = value === undefined ? undefined : typeof value === 'string' && value !== '' ? value : cleanValue(option, value);
  return clean === undefined ? rest : { ...rest, [option.name]: clean };
}

export interface EditorProps {
  part: WidgetPart;
  settings: Settings;
  /** What the bot keeps in the console. */
  base: Settings;
  isDark: boolean;
  /** The language the texts are shown in. */
  language: string;
  placing?: Placing | null;
  onChange: Change;
}

function useFields({ part, settings, base, isDark, language, placing, onChange }: EditorProps) {
  const all = useMemo(() => ({ ...base, ...settings }), [base, settings]);
  const paints = useMemo(() => paintsOf(part, all, isDark), [part, all, isDark]);
  const usual = useMemo(() => usualTokens(part, all, isDark), [part, all, isDark]);
  const theme = textsIn(settings, part.theme.option);
  const texts = textsIn(settings, part.texts.option);
  const slots = textsIn(settings, 'slots');
  const spoken = part.texts.languages.find((item) => item.code === language) ?? part.texts.languages[0];

  const option = (item: SdkOption) => {
    const full = withPresets(part, item);
    return <OptionField key={item.name} option={full} value={settings[item.name]} usual={base[item.name] ?? (item.name === 'launcher' ? launcherOf(part, all) : item.fallback)} presets={part.theme.presets} paints={paints} corner={typeof all.corner === 'string' ? all.corner : undefined} placing={placing} onChange={(value, mark) => onChange(withOption(settings, full, value), mark ?? null)} />;
  };
  const token = (item: WidgetPart['theme']['tokens'][number]) => <TokenField key={item.name} token={item} value={theme[item.name]} usual={usual[item.name]} paints={paints} onChange={(value) => onChange(withText(settings, part.theme.option, item.name, value), `theme.${item.name}`)} />;
  const text = (name: string) => (
    <Frame key={name} name={name} label={spoken?.texts[name] ?? name} isChanged={texts[name] !== undefined} onReset={() => onChange(withText(settings, part.texts.option, name, undefined))} htmlFor={`sdk-text-${name}`}>
      <input id={`sdk-text-${name}`} className="input" value={texts[name] ?? ''} placeholder={spoken?.texts[name]} onChange={(event) => onChange(withText(settings, part.texts.option, name, event.target.value || undefined), `texts.${name}`)} />
    </Frame>
  );
  return { all, option, token, text, theme, texts, slots, spoken };
}

function Group({ icon, title, count, open = false, children }: { icon?: IconName; title: ReactNode; count: number; open?: boolean; children: ReactNode }) {
  const t = useTranslator();
  const [isOpen, setOpen] = useState(open);
  return (
    <details className="sdk-group" open={isOpen} onToggle={(event) => (event.target === event.currentTarget ? setOpen(event.currentTarget.open) : undefined)}>
      <summary>
        {icon ? <Icon name={icon} size={15} /> : null}
        <span className="grow">{title}</span>
        {count ? <span className="sdk-count" title={t('sdk.edit.changedCount', { count })}>{count}</span> : null}
        <Icon name="chevron" size={13} className="sdk-group-arrow" />
      </summary>
      {isOpen ? <div className="sdk-group-body">{children}</div> : null}
    </details>
  );
}

function Slots({ part, settings, onChange }: Pick<EditorProps, 'part' | 'settings' | 'onChange'>) {
  const t = useTranslator();
  const locale = useLocale();
  const slots = textsIn(settings, 'slots');
  return (
    <>
      <span className="hint">{t('sdk.edit.slotsHint')}</span>
      {part.slots.map(({ name, about, ...rest }) => {
        const sample = sampleOf(rest, locale);
        return (
          <Frame key={name} name={`slot="${name}"`} label={hasKey(`sdk.slot.${name}`) ? saidText(t, `sdk.slot.${name}`) : name} hint={said(about, locale)} isChanged={slots[name] !== undefined} onReset={() => onChange(withText(settings, 'slots', name, undefined))}>
            <CodeEditor value={slots[name] ?? ''} label={name} minLines={3} maxLines={10} onChange={(next) => onChange(withText(settings, 'slots', name, next || undefined), `slots.${name}`)} />
            {slots[name] || !sample ? null : (
              <button type="button" className="btn btn-sm btn-ghost sdk-sample" onClick={() => onChange(withText(settings, 'slots', name, sample.replace(/\sslot="[^"]*"/, '')))}>
                <Icon name="plus" size={13} />
                {t('sdk.edit.example')}
              </button>
            )}
          </Frame>
        );
      })}
    </>
  );
}

/** Everything that can be changed about the chat, in the groups its version names. Nothing here knows an option by itself, so a newer version brings its own. */
export function WidgetEditor(props: EditorProps & { onLanguage: (language: string) => void }) {
  const { part, settings, language, onChange, onLanguage } = props;
  const t = useTranslator();
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const { all, option, token, text, theme, texts, slots, spoken } = useFields(props);
  const needle = foldText(query.trim());
  const isFound = (...words: (string | undefined)[]) => foldText(words.filter(Boolean).join(' ')).includes(needle);
  const options = part.options.filter((item) => !part.connection.includes(item.name));
  const visible = options.filter((item) => counts(part, item, { ...all, launcher: all.launcher ?? launcherOf(part, all) }));
  const changed = (names: readonly string[], values: Settings | Texts) => names.filter((name) => values[name] !== undefined).length;
  const named = new Set(part.options.map((item) => item.name));
  const tokens = part.theme.tokens.filter((item) => !named.has(item.name) || theme[item.name] !== undefined);
  const groupOf = (id: string) => part.theme.groups.find((item) => item.id === id)?.name;
  const total = changed(options.map((item) => item.name), settings) + Object.keys(theme).length + Object.keys(texts).length + Object.keys(slots).length;

  if (needle) {
    const found = [
      ...visible.filter((item) => isFound(item.name, item.label.en, said(item.label, locale), said(item.hint, locale))).map(option),
      ...tokens.filter((item) => isFound(item.name, item.variable, item.label.en, said(item.label, locale), groupOf(item.group)?.en, said(groupOf(item.group), locale))).map(token),
      ...Object.entries(spoken?.texts ?? {}).filter(([name, value]) => isFound(name, value, texts[name])).map(([name]) => text(name)),
    ];
    return (
      <div className="sdk-editor">
        <Search query={query} onQuery={setQuery} />
        <div className="sdk-found">{found.length ? found.slice(0, MOST_FOUND) : <p className="small muted">{t('sdk.edit.nothingFound')}</p>}</div>
      </div>
    );
  }

  return (
    <div className="sdk-editor">
      <Search query={query} onQuery={setQuery} />
      {part.groups.map((group, index) => {
        const own = options.filter((item) => item.group === group.id);
        const shown = visible.filter((item) => item.group === group.id);
        const isLook = group.id === 'look';
        const isWords = group.id === 'words';
        const count = changed(own.map((item) => item.name), settings) + (isLook ? Object.keys(theme).length : 0) + (isWords ? Object.keys(texts).length : 0) + (group.id === 'code' ? Object.keys(slots).length : 0);
        return (
          <Group key={group.id} icon={GROUP_ICON[group.id] ?? 'settings'} title={said(group.name, locale)} count={count} open={index < 2}>
            {shown.map(option)}
            {isLook
              ? part.theme.groups.map((item) => {
                  const rows = tokens.filter((row) => row.group === item.id);
                  return (
                    <Group key={item.id} title={said(item.name, locale)} count={changed(rows.map((row) => row.name), theme)}>
                      {rows.map(token)}
                    </Group>
                  );
                })
              : null}
            {isWords ? (
              <Group title={t('sdk.edit.allTexts')} count={Object.keys(texts).length}>
                <div className="field">
                  <label htmlFor="sdk-text-language">{t('sdk.edit.textLanguage')}</label>
                  <SelectBox id="sdk-text-language" className="select" value={spoken?.code ?? ''} aria-label={t('sdk.edit.textLanguage')} onChange={(event) => onLanguage(event.target.value)}>
                    {part.texts.languages.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.name}
                      </option>
                    ))}
                  </SelectBox>
                  <span className="hint">{t('sdk.edit.textsHint')}</span>
                </div>
                {Object.keys(spoken?.texts ?? {}).map(text)}
              </Group>
            ) : null}
            {group.id === 'code' && part.slots.length ? (
              <Group title={t('sdk.edit.slots')} count={Object.keys(slots).length}>
                <Slots part={part} settings={settings} onChange={onChange} />
              </Group>
            ) : null}
            {group.id === 'code' && part.cssParts.length ? (
              <Group title={t('sdk.edit.cssParts')} count={0}>
                <span className="hint">{t('sdk.edit.cssPartsHint')}</span>
                {part.cssParts.map((item) => (
                  <div key={item.group.en} className="sdk-css-parts">
                    <span className="xs muted">{said(item.group, locale)}</span>
                    <span className="row wrap">
                      {item.names.map((name) => (
                        <button key={name} type="button" className="sdk-css-part" title={t('sdk.edit.cssPartAdd')} onClick={() => onChange({ ...settings, css: `${typeof settings.css === 'string' ? `${settings.css.trimEnd()}\n\n` : ''}[part~="${name}"] {\n  \n}\n` })}>
                          {name}
                        </button>
                      ))}
                    </span>
                  </div>
                ))}
              </Group>
            ) : null}
            {shown.length < own.length ? <span className="hint">{t('sdk.edit.more', { count: own.length - shown.length })}</span> : null}
          </Group>
        );
      })}
      {total ? null : <Notice>{t('sdk.edit.start', { language })}</Notice>}
    </div>
  );
}

function Search({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  const t = useTranslator();
  return (
    <label className="sdk-search">
      <Icon name="search" size={14} />
      <input className="input" type="search" value={query} placeholder={t('sdk.edit.search')} aria-label={t('sdk.edit.search')} onChange={(event) => onQuery(event.target.value)} />
    </label>
  );
}
