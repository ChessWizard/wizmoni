'use server';

import { revalidatePath } from 'next/cache';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { mailConfigured, mailInputSchema, saveMailSettings, sendConsoleMail } from '@/services/mail/settings';
import type { MailInput } from '@/services/mail/settings';
import { getLocale } from '@/services/panel/locale';
import { translateDynamic } from '@/shared/i18n/translate';
import type { FormResult } from './actions';

export async function saveMailAction(input: MailInput): Promise<FormResult> {
  const user = await requirePermission('admin');
  const parsed = mailInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'mail.error.invalid' };
  if (parsed.data.host && !parsed.data.from) return { error: 'mail.error.from' };
  await saveMailSettings(parsed.data);
  await audit('settings.mail', { host: parsed.data.host, port: parsed.data.port, security: parsed.data.security, from: parsed.data.from }, { userId: user.id });
  revalidatePath('/', 'layout');
  return { ok: 'form.saved' };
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
