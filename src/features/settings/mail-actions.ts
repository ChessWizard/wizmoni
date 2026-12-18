'use server';

import { revalidatePath } from 'next/cache';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { BrevoError, brevoAccount } from '@/services/mail/brevo';
import { brevoKeyValid, mailConfigured, mailInputSchema, saveMailSettings, sendConsoleMail, storedBrevoKey } from '@/services/mail/settings';
import type { MailInput } from '@/services/mail/settings';
import { getLocale } from '@/services/panel/locale';
import { translateDynamic } from '@/shared/i18n/translate';
import type { FormResult } from './actions';

export async function saveMailAction(input: MailInput): Promise<FormResult> {
  const user = await requirePermission('admin');
  const parsed = mailInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'mail.error.invalid' };
  const form = parsed.data;
  let account: string | undefined;
  if (form.provider === 'brevo') {
    if (form.apiKey && !brevoKeyValid(form.apiKey)) return { error: 'mail.brevo.keyFormat' };
    const key = form.apiKey ?? (form.apiKey === null ? await storedBrevoKey() : null);
    if (!key) return { error: 'mail.brevo.keyMissing' };
    if (!form.from) return { error: 'mail.error.from' };
    if (form.apiKey) {
      try {
        const found = await brevoAccount(key);
        account = found.companyName || found.email || undefined;
      } catch (error) {
        return { error: 'mail.brevo.keyRejected', detail: error instanceof BrevoError ? error.message : describeError(error) };
      }
    }
  } else if (form.host && !form.from) return { error: 'mail.error.from' };
  await saveMailSettings(form);
  await audit('settings.mail', { provider: form.provider, host: form.provider === 'smtp' ? form.host : null, port: form.provider === 'smtp' ? form.port : null, security: form.provider === 'smtp' ? form.security : null, from: form.from, apiKeyChanged: form.apiKey !== null }, { userId: user.id });
  revalidatePath('/', 'layout');
  return { ok: 'form.saved', detail: account };
}

export async function testMailAction(): Promise<FormResult> {
  const user = await requirePermission('admin');
  if (!(await mailConfigured())) return { error: 'mail.error.notConfigured' };
  const locale = await getLocale();
  const t = (key: string) => translateDynamic(locale, key, { name: user.name }, '');
  try {
    await sendConsoleMail({ to: [user.email], subject: t('mail.test.subject'), text: t('mail.test.body') });
    return { ok: 'mail.test.sent', detail: user.email };
  } catch (error) {
    return { error: 'mail.test.failed', detail: describeError(error) };
  }
}
