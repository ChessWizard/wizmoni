'use client';

import type { TemplateSpot, TemplateStep } from '@/core/botflow/compose-template';
import { templateSpots } from '@/core/botflow/compose-template';
import type { TemplateHeader, TemplateHeaderKind } from '@/core/botflow/model';
import { TEMPLATE_HEADERS, WA } from '@/core/botflow/model';
import { examplesFor } from '@/core/whatsapp/template-step';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { useTranslator } from '@/shared/i18n/provider';
import type { Translator } from '@/shared/i18n/translate';
import { HEADER_ICON } from '../flows/bits';
import type { StepChange } from '../flows/context';
import { LineField } from '../flows/fields';
import { MediaFields, Picker } from '../flows/message-fields';

const VALUE_MAX = 1024;

function spotLabel(t: Translator, step: TemplateStep, spot: TemplateSpot): string {
  const place = `{{${spot.place.key}}}`;
  if (spot.part === 'button') return t('botflow.spot.button', { place, label: step.buttons[spot.number - 1]?.label || String(spot.number) });
  if (spot.part === 'card' || spot.part === 'cardLink') return t(`botflow.spot.${spot.part}`, { place, number: spot.number });
  return t(`botflow.spot.${spot.part}`, { place });
}

export function valueSpots(step: TemplateStep): TemplateSpot[] {
  const tracked = new Set(step.buttons.filter((button) => button.track).map((button) => `button.${button.id}`));
  return templateSpots(step).filter((spot, index, all) => !spot.own && !tracked.has(spot.key) && all.findIndex((other) => other.key === spot.key) === index);
}

export function TemplateValueFields({ step, change, definition, variables = true }: { step: TemplateStep; change: StepChange<TemplateStep>; definition: TemplateDefinition | null; variables?: boolean }) {
  const t = useTranslator();
  const spots = valueSpots(step);
  if (!spots.length) return null;
  const examples = definition ? examplesFor(definition, step) : new Map<string, string>();
  const put = (key: string, value: string) => {
    change({ values: Object.fromEntries([...Object.entries(step.values).filter(([name]) => name !== key), ...(value ? [[key, value]] : [])]) }, `value:${key}`);
  };
  return (
    <div className="bf-block tp-values">
      <h4>{t('botflow.spot.title')}</h4>
      <p className="hint">{t(variables ? 'botflow.spot.hint' : 'botflow.spot.hintSend')}</p>
      {spots.map((spot) => {
        const example = examples.get(spot.key);
        return <LineField key={spot.key} label={spotLabel(t, step, spot)} value={step.values[spot.key] ?? ''} max={VALUE_MAX} variables={variables} placeholder={variables && spot.place.raw ? spot.place.raw : example ? t('botflow.spot.example', { value: example }) : undefined} onChange={(value) => put(spot.key, value)} />;
      })}
    </div>
  );
}

const MEDIA: ReadonlySet<TemplateHeaderKind> = new Set(['image', 'video', 'document']);

export function TemplateHeaderFields({ header, onChange, variables = true, fixed = false }: { header: TemplateHeader; onChange: (header: TemplateHeader, tag?: string) => void; variables?: boolean; fixed?: boolean }) {
  const t = useTranslator();
  const line = (key: 'lat' | 'lng' | 'place' | 'address' | 'catalog' | 'product', max: number, placeholder?: string) => <LineField label={t(`botflow.form.${key === 'catalog' ? 'catalog' : key === 'product' ? 'productId' : key}`)} value={header[key]} max={max} variables={variables} placeholder={placeholder} mono={key === 'catalog' || key === 'product'} onChange={(value) => onChange({ ...header, [key]: value }, `header:${key}`)} />;
  return (
    <>
      {fixed ? null : <Picker label={t('botflow.form.header')} value={header.kind} onChange={(kind) => onChange({ ...header, kind })} options={TEMPLATE_HEADERS.map((kind) => ({ value: kind, label: t(`botflow.header.${kind}`), icon: HEADER_ICON[kind] }))} />}
      {header.kind === 'text' && !fixed ? <LineField label={t('botflow.form.headerText')} value={header.text} max={WA.header} onChange={(text) => onChange({ ...header, text }, 'header:text')} /> : null}
      {MEDIA.has(header.kind) ? <MediaFields kind={header.kind as 'image' | 'video' | 'document'} url={header.url} filename={header.filename} variables={variables} onChange={(patch) => onChange({ ...header, ...patch }, `header:${Object.keys(patch)[0]}`)} /> : null}
      {header.kind === 'location' ? (
        <>
          <div className="bf-pair">
            {line('lat', 200, '41.0082')}
            {line('lng', 200, '28.9784')}
          </div>
          {line('place', 300)}
          {line('address', 400)}
        </>
      ) : null}
      {header.kind === 'product' ? (
        <div className="bf-pair">
          {line('catalog', 64)}
          {line('product', 200)}
        </div>
      ) : null}
    </>
  );
}
