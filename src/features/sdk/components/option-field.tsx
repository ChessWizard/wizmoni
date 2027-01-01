'use client';

import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import type { Paints } from '@/core/sdk/colors';
import { joinModes, splitModes } from '@/core/sdk/colors';
import type { SdkField, SdkOption, SdkPreset, SdkToken } from '@/core/sdk/manifest';
import { said, sampleOf } from '@/core/sdk/manifest';
import { readJson } from '@/core/sdk/settings';
import { PictureField } from '@/features/pictures/picture-field';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { CodeEditor } from '@/shared/ui/code-editor';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import type { Placing } from './place-field';
import { PlaceInput } from './place-field';

const BUTTONS_WIDTH = 344;
const fitsAsButtons = (labels: readonly string[]): boolean => labels.reduce((width, label) => width + label.length * 5.7 + 26, 6) <= BUTTONS_WIDTH;
const HEX = /^#[0-9a-f]{6}$/i;
const SHORT_HEX = /^#[0-9a-f]{3}$/i;

/** What a color well can show; it knows nothing but six digits. */
const wellColor = (value: string): string => (HEX.test(value) ? value.toLowerCase() : SHORT_HEX.test(value) ? `#${[...value.slice(1)].map((digit) => digit + digit).join('')}`.toLowerCase() : '#888888');

function OneColor({ id, value, placeholder, paints, label, onChange }: { id?: string; value: string; placeholder: string; paints?: Paints; label: string; onChange: (value: string | undefined) => void }) {
  return (
    <span className="sdk-color">
      <span className="sdk-well" style={{ ...paints, background: value || placeholder }}>
        <input type="color" value={wellColor(value || placeholder)} aria-label={label} onChange={(event) => onChange(event.target.value)} />
      </span>
      <input id={id} className="input mono" value={value} placeholder={placeholder} spellCheck={false} aria-label={id ? undefined : label} onChange={(event) => onChange(event.target.value || undefined)} />
    </span>
  );
}

/** A color, or two of them: one for the light mode and one for the dark. */
export function ColorInput({ id, value, placeholder, paints, label, onChange }: { id?: string; value: string; placeholder: string; paints?: Paints; label: string; onChange: (value: string | undefined) => void }) {
  const t = useTranslator();
  const both = splitModes(value);
  const [light, dark] = both ?? [value, value];
  const isDouble = both !== null;
  const start = value || (HEX.test(placeholder) ? placeholder : '');
  return (
    <span className="sdk-colors">
      <OneColor id={id} value={light} placeholder={placeholder} paints={paints} label={isDouble ? t('sdk.edit.lightOf', { name: label }) : label} onChange={(next) => onChange(isDouble ? joinModes(next ?? dark, dark) : next)} />
      {isDouble ? <OneColor value={dark} placeholder={placeholder} paints={paints} label={t('sdk.edit.darkOf', { name: label })} onChange={(next) => onChange(joinModes(light, next ?? light))} /> : null}
      <button type="button" className={cn('sdk-both', isDouble && 'is-on')} aria-pressed={isDouble} disabled={!isDouble && !start} title={t(isDouble ? 'sdk.edit.oneColor' : 'sdk.edit.twoColors')} aria-label={t(isDouble ? 'sdk.edit.oneColor' : 'sdk.edit.twoColors')} onClick={() => onChange(isDouble ? light : `light-dark(${start}, ${start})`)}>
        <Icon name="moon" size={13} />
      </button>
    </span>
  );
}

function PresetCards({ presets, value, onChange }: { presets: readonly SdkPreset[]; value: string; onChange: (value: string) => void }) {
  const locale = useLocale();
  return (
    <div className="sdk-presets" role="radiogroup">
      {presets.map(({ value: id, label, light, dark, shape }) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} className={cn('sdk-preset', id === value && 'is-on')} onClick={() => onChange(id)}>
          <span className="sdk-preset-face" aria-hidden style={{ background: light.background, borderColor: light.border, borderRadius: `min(${shape.radius ?? '8px'}, 10px)` }}>
            <i style={{ background: light.header ?? light.accent }} />
            <b style={{ background: light.botBubble ?? light.surface }} />
            <em style={{ background: light.userBubble ?? light.accent }} />
            <u style={{ background: dark.background, borderColor: dark.border }}>
              <s style={{ background: dark.accent }} />
            </u>
          </span>
          <span className="trunc">{said(label, locale)}</span>
        </button>
      ))}
    </div>
  );
}

export interface FieldFrame {
  /** The name developers know it by. */
  name: string;
  label: string;
  hint?: string;
  isChanged: boolean;
  onReset?: () => void;
  htmlFor?: string;
  isWide?: boolean;
  children: ReactNode;
}

export function Frame({ name, label, hint, isChanged, onReset, htmlFor, children }: FieldFrame) {
  const t = useTranslator();
  return (
    <div className={cn('field sdk-field', isChanged && 'is-changed')}>
      <span className="sdk-field-head">
        <label htmlFor={htmlFor} title={name}>
          {label}
        </label>
        {isChanged && onReset ? (
          <button type="button" className="sdk-reset" title={t('sdk.edit.reset')} aria-label={t('sdk.edit.resetOne', { name: label })} onClick={onReset}>
            <Icon name="undo" size={12} />
          </button>
        ) : null}
      </span>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

/** One option of the chat. `usual` is what the chat does while it says nothing: what the bot keeps in the console, or what the SDK does. */
export function OptionField({ option, value, usual, presets = [], paints, corner = 'bottom-right', placing, onChange }: { option: SdkOption; value: unknown; usual: unknown; presets?: readonly SdkPreset[]; paints?: Paints; corner?: string; placing?: Placing | null; onChange: (value: unknown, mark?: string) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const id = useId();
  const { name, kind, choices, unit } = option;
  const sample = sampleOf(option, locale);
  const label = said(option.label, locale);
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const around = { name, label, hint: said(option.hint, locale) || undefined, isChanged: value !== undefined, onReset: () => onChange(undefined) };
  const placeholder = typeof usual === 'string' || typeof usual === 'number' ? String(usual) : (sample ?? '');

  if (name === 'preset' && presets.length)
    return (
      <Frame {...around}>
        <PresetCards presets={presets} value={String(value ?? usual ?? '')} onChange={onChange} />
      </Frame>
    );
  if (kind === 'choice' && choices) {
    const chosen = choices.find((choice) => choice.value === (value ?? usual));
    const hint = said(chosen?.hint, locale) || around.hint;
    return fitsAsButtons(choices.map((choice) => said(choice.label, locale))) && (usual !== undefined || value !== undefined) ? (
      <Frame {...around} hint={hint}>
        <Segmented value={String(value ?? usual ?? '')} onChange={onChange} options={choices.map((choice) => ({ value: choice.value, label: said(choice.label, locale) }))} />
      </Frame>
    ) : (
      <Frame {...around} hint={hint} htmlFor={id}>
        <SelectBox id={id} className="select" value={String(value ?? usual ?? '')} aria-label={label} onChange={(event) => onChange(event.target.value || undefined)}>
          {usual === undefined ? <option value="">{t('sdk.edit.asLook')}</option> : null}
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {said(choice.label, locale)}
            </option>
          ))}
        </SelectBox>
      </Frame>
    );
  }
  switch (kind) {
    case 'flag':
      return (
        <Frame {...around} label={label}>
          <label className="check small">
            <input type="checkbox" checked={Boolean(value ?? usual)} onChange={(event) => onChange(event.target.checked)} />
            {t(value ?? usual ? 'sdk.edit.on' : 'sdk.edit.off')}
          </label>
        </Frame>
      );
    case 'number':
      return (
        <Frame {...around} htmlFor={id}>
          <span className="sdk-number">
            <input id={id} className="input" type="number" min={0} value={text} placeholder={placeholder} onChange={(event) => onChange(event.target.value === '' ? undefined : Number(event.target.value), name)} />
            {unit ? <span className="small muted">{unit === 'ms' ? t('sdk.unit.ms') : unit === 'hours' ? t('sdk.unit.hours') : unit}</span> : null}
          </span>
        </Frame>
      );
    case 'color':
      return (
        <Frame {...around} htmlFor={id}>
          <ColorInput id={id} value={text} placeholder={placeholder || (paints?.['--accent'] ?? '')} paints={paints} label={label} onChange={(next) => onChange(next, name)} />
        </Frame>
      );
    case 'list':
      return (
        <Frame {...around} htmlFor={id}>
          <ListInput id={id} value={Array.isArray(value) ? (value as string[]) : []} placeholder={Array.isArray(usual) ? (usual as string[]).join('\n') : (sample ?? '')} onChange={(next) => onChange(next, name)} />
        </Frame>
      );
    case 'teaser':
      return (
        <Frame {...around} htmlFor={id}>
          <input id={id} className="input" value={text} placeholder={value === false ? t('sdk.edit.noTeaser') : placeholder} disabled={value === false} onChange={(event) => onChange(event.target.value || undefined, name)} />
          <label className="check small">
            <input type="checkbox" checked={value === false} onChange={(event) => onChange(event.target.checked ? false : undefined)} />
            {t('sdk.edit.noTeaser')}
          </label>
        </Frame>
      );
    case 'place':
      return (
        <Frame {...around} htmlFor={id}>
          <PlaceInput id={id} label={label} value={text} usual={typeof usual === 'string' ? usual : undefined} corner={corner} placing={placing} onChange={(next) => onChange(next, name)} />
        </Frame>
      );
    case 'picture':
      return (
        <Frame {...around} htmlFor={id}>
          <PictureField id={id} label={label} value={text} usual={typeof usual === 'string' ? usual : ''} placeholder={sample} onChange={(next) => onChange(next || undefined, name)} />
        </Frame>
      );
    case 'choices':
      return (
        <Frame {...around}>
          <ChoicesInput label={label} choices={choices ?? []} value={listOf(value ?? usual)} onChange={(next) => onChange(next.length || listOf(usual).length ? next : undefined)} />
        </Frame>
      );
    case 'css':
    case 'code':
      return (
        <Frame {...around}>
          <CodeEditor value={text} label={label} minLines={6} maxLines={18} onChange={(next) => onChange(next || undefined, name)} />
          {text || !sample ? null : (
            <button type="button" className="btn btn-sm btn-ghost sdk-sample" onClick={() => onChange(sample)}>
              <Icon name="plus" size={13} />
              {t('sdk.edit.example')}
            </button>
          )}
        </Frame>
      );
    case 'long':
      return (
        <Frame {...around} htmlFor={id}>
          <textarea id={id} className="input" rows={3} value={text} placeholder={placeholder} onChange={(event) => onChange(event.target.value || undefined, name)} />
        </Frame>
      );
    default:
      return (
        <Frame {...around} htmlFor={id}>
          <input id={id} className={cn('input', kind === 'url' && 'mono')} value={text} placeholder={placeholder} spellCheck={kind !== 'url'} onChange={(event) => onChange(event.target.value || undefined, name)} />
        </Frame>
      );
  }
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

function ChoicesInput({ label, choices, value, onChange }: { label: string; choices: NonNullable<SdkOption['choices']>; value: readonly string[]; onChange: (value: string[]) => void }) {
  const locale = useLocale();
  return (
    <span className="sdk-choices" role="group" aria-label={label}>
      {choices.map((choice) => {
        const isOn = value.includes(choice.value);
        return (
          <button key={choice.value} type="button" className={cn('sdk-choice', isOn && 'is-on')} aria-pressed={isOn} onClick={() => onChange(isOn ? value.filter((item) => item !== choice.value) : [...value, choice.value])}>
            {isOn ? <Icon name="check" size={12} /> : null}
            {said(choice.label, locale)}
          </button>
        );
      })}
    </span>
  );
}

function ListInput({ id, value, placeholder, onChange }: { id: string; value: string[]; placeholder: string; onChange: (value: string[] | undefined) => void }) {
  const [typed, setTyped] = useState(value.join('\n'));
  const rowsOf = (text: string) => text.split('\n').map((row) => row.trim()).filter(Boolean);
  const shown = rowsOf(typed).join('\n') === value.join('\n') ? typed : value.join('\n');
  return (
    <textarea
      id={id}
      className="input"
      rows={Math.min(8, Math.max(3, shown.split('\n').length))}
      value={shown}
      placeholder={placeholder}
      onChange={(event) => {
        setTyped(event.target.value);
        const rows = rowsOf(event.target.value);
        onChange(rows.length ? rows : undefined);
      }}
    />
  );
}

export function TokenField({ token, value, usual, paints, onChange }: { token: SdkToken; value: string | undefined; usual: string; paints: Paints; onChange: (value: string | undefined) => void }) {
  const locale = useLocale();
  const label = said(token.label, locale);
  const id = useId();
  return (
    <Frame name={token.variable} label={label} isChanged={value !== undefined} onReset={() => onChange(undefined)} htmlFor={id}>
      {token.kind === 'color' || token.kind === 'paint' ? <ColorInput id={id} value={value ?? ''} placeholder={usual} paints={paints} label={label} onChange={onChange} /> : <input id={id} className="input mono" value={value ?? ''} placeholder={usual} spellCheck={false} onChange={(event) => onChange(event.target.value || undefined)} />}
    </Frame>
  );
}

const jsonText = (value: unknown): string => (value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2));

function JsonInput({ id, label, value, onChange }: { id: string; label: string; value: unknown; onChange: (value: unknown) => void }) {
  const [typed, setTyped] = useState(() => jsonText(value));
  const [problem, setProblem] = useState<string | null>(null);
  const read = readJson(typed);
  const isOwn = 'value' in read ? JSON.stringify(read.value) === JSON.stringify(value) : true;
  const shown = isOwn ? typed : jsonText(value);
  return (
    <span id={id} className="stack-xs">
      <CodeEditor
        value={shown}
        label={label}
        minLines={4}
        maxLines={16}
        onChange={(next) => {
          setTyped(next);
          const given = readJson(next);
          if ('error' in given) return setProblem(given.error);
          setProblem(null);
          onChange(given.value);
        }}
      />
      {problem ? <span className="error-text xs">{problem}</span> : null}
    </span>
  );
}

/** A moment as the field of the browser wants it: in the time of this computer, without its zone. */
function localTime(value: unknown): string {
  const at = typeof value === 'string' ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** One thing a call is given. */
export function CallField({ field, value, onChange }: { field: SdkField; value: unknown; onChange: (value: unknown) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const id = useId();
  const label = said(field.label, locale);
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const example = sampleOf(field, locale);
  const sample = typeof example === 'string' || typeof example === 'number' ? String(example) : '';
  const body = () => {
    switch (field.kind) {
      case 'choice':
        return (
          <SelectBox id={id} className="select" value={text} aria-label={label} onChange={(event) => onChange(event.target.value || undefined)}>
            {field.required ? null : <option value="">{t('sdk.call.leaveOut')}</option>}
            {(field.choices ?? []).map((choice) => (
              <option key={choice.value} value={choice.value}>
                {said(choice.label, locale)}
              </option>
            ))}
          </SelectBox>
        );
      case 'flag':
        return (
          <label className="check small">
            <input id={id} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked ? true : undefined)} />
            {t(value === true ? 'sdk.edit.on' : 'sdk.edit.off')}
          </label>
        );
      case 'number':
        return <input id={id} className="input" type="number" value={text} placeholder={sample} onChange={(event) => onChange(event.target.value === '' ? undefined : Number(event.target.value))} />;
      case 'long':
        return <textarea id={id} className="input" rows={3} value={text} placeholder={sample} onChange={(event) => onChange(event.target.value || undefined)} />;
      case 'time':
        return <input id={id} className="input" type="datetime-local" value={localTime(value)} onChange={(event) => onChange(event.target.value ? new Date(event.target.value).toISOString() : undefined)} />;
      case 'json':
        return <JsonInput id={id} label={label} value={value} onChange={onChange} />;
      default:
        return <input id={id} className="input" value={text} placeholder={sample} onChange={(event) => onChange(event.target.value || undefined)} />;
    }
  };
  return (
    <div className="field sdk-field">
      <span className="sdk-field-head">
        <label htmlFor={id} title={field.name}>
          {label}
          {field.required ? <b className="sdk-needed" title={t('sdk.call.needed')}>*</b> : null}
        </label>
        <code className="xs faint">{field.name}</code>
      </span>
      {body()}
      {field.samples?.length ? (
        <span className="sdk-samples">
          {field.samples.map((item) => (
            <button key={said(item.label, locale)} type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(item.valueIn?.[locale] ?? item.value)}>
              {said(item.label, locale)}
            </button>
          ))}
        </span>
      ) : null}
      {field.hint ? <span className="hint">{said(field.hint, locale)}</span> : null}
    </div>
  );
}
