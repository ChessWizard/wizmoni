'use client';

import type { Locale } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';

export const STATUS_TONE: Record<string, Tone> = { OPEN: 'crit', ACKNOWLEDGED: 'warn', MONITORING: 'info', RESOLVED: 'ok' };

export function incidentTitle(locale: Locale, item: { number: number; title: string | null; leadRuleKey: string | null; leadParams: Record<string, string | number> }): string {
  if (item.title) return item.title;
  if (item.leadRuleKey) return translateDynamic(locale, `rule.${item.leadRuleKey}.title`, item.leadParams, item.leadRuleKey);
  return `#${item.number}`;
}

export function IncidentStatusChip({ status }: { status: string }) {
  const t = useTranslator();
  return <Chip tone={STATUS_TONE[status] ?? 'muted'}>{t(`incident.status.${status}` as MessageKey)}</Chip>;
}

export function toLocalInput(at: number | null | undefined): string {
  if (!at) return '';
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? at : null;
}

export function minutesBetween(from: number, to: number): number {
  return Math.max(0, Math.round((to - from) / 60_000));
}

export function MultiPick({ options, value, onChange, empty }: { options: { id: string; label: string }[]; value: string[]; onChange: (value: string[]) => void; empty?: string }) {
  if (!options.length) return <span className="hint">{empty ?? '—'}</span>;
  return (
    <div className="check-list" style={{ maxHeight: 180, overflowY: 'auto' }}>
      {options.map((option) => (
        <label key={option.id} className="check">
          <input type="checkbox" checked={value.includes(option.id)} onChange={(event) => onChange(event.target.checked ? [...value, option.id] : value.filter((id) => id !== option.id))} />
          {option.label}
        </label>
      ))}
    </div>
  );
}
