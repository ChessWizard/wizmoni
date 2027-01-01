'use client';

import Link from 'next/link';
import type { TemplateAccount } from '@/core/whatsapp/accounts';
import type { TemplateDefinition, TemplateStatus } from '@/core/whatsapp/templates';
import { TEMPLATE_LANGUAGES } from '@/core/whatsapp/templates';
import { useAllowed } from '@/features/access/components/access-provider';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { Labelled } from '../flows/fields';

const names = new Map<Locale, Intl.DisplayNames>();

export function templateLanguage(code: string, locale: Locale): string {
  try {
    let format = names.get(locale);
    if (!format) names.set(locale, (format = new Intl.DisplayNames([locale], { type: 'language' })));
    return format.of(code.replace('_', '-')) ?? code;
  } catch {
    return code;
  }
}

export function TemplateLanguageField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslator();
  const known = (TEMPLATE_LANGUAGES as readonly string[]).includes(value);
  const languages = [...TEMPLATE_LANGUAGES].map((code) => ({ code: code as string, name: templateLanguage(code, t.locale) })).sort((left, right) => left.name.localeCompare(right.name, t.locale));
  return (
    <Labelled label={t('botflow.form.language')}>
      <SelectBox className="select" value={value} aria-label={t('botflow.form.language')} onChange={(event) => onChange(event.target.value)}>
        {known ? null : <option value={value}>{value || '–'}</option>}
        {languages.map(({ code, name }) => (
          <option key={code} value={code}>
            {`${name} · ${code}`}
          </option>
        ))}
      </SelectBox>
    </Labelled>
  );
}

const WAITING: ReadonlySet<TemplateStatus> = new Set(['PENDING', 'PAUSED', 'IN_APPEAL', 'LIMIT_EXCEEDED', 'UNKNOWN']);

export function StatusChip({ definition }: { definition: Pick<TemplateDefinition, 'status' | 'reason'> }) {
  const t = useTranslator();
  const { status, reason } = definition;
  return (
    <Chip tone={status === 'APPROVED' ? 'ok' : WAITING.has(status) ? 'warn' : 'crit'} title={reason || undefined}>
      {t(`whatsapp.template.status.${status}`)}
    </Chip>
  );
}

export function QualityChip({ quality }: Pick<TemplateDefinition, 'quality'>) {
  const t = useTranslator();
  if (quality !== 'yellow' && quality !== 'red') return null;
  return (
    <Chip tone={quality === 'red' ? 'crit' : 'warn'} title={t('whatsapp.template.qualityHint')}>
      {t(`whatsapp.template.quality.${quality}`)}
    </Chip>
  );
}

export function AccountNotes({ accounts, botId }: { accounts: readonly TemplateAccount[]; botId: string }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const troubled = accounts.filter((account) => account.problem !== null);
  if (!troubled.length) return null;
  return (
    <Notice tone={troubled.every((account) => account.problem === 'off') ? 'info' : 'warn'}>
      {troubled.map((account) => (
        <span key={account.id} className="tp-problem">
          {account.number ? <b>{account.number}</b> : null}
          {t(`whatsapp.templates.problem.${account.problem ?? 'failed'}`)}
          {account.detail ? <small>{account.detail}</small> : null}
        </span>
      ))}
      {allowed('bots.channels') ? <Link href={`/bots/${botId}?tab=channels`}>{t('whatsapp.templates.openChannels')}</Link> : null}
    </Notice>
  );
}
