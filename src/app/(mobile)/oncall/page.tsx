import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { loginPathFor } from '@/core/auth/return-path';
import { ensureOwner } from '@/services/auth/bootstrap';
import { currentUser } from '@/services/auth/session';
import { onCallPayload } from '@/services/oncall/mobile';
import { getLocale } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { createTranslator } from '@/shared/i18n/translate';
import { OnCallScreen } from '@/features/oncall/components/oncall-screen';

export const dynamic = 'force-dynamic';

function renderedAt(): number {
  return Date.now();
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: createTranslator(await getLocale())('mobile.title') };
}

export default async function OnCallPage() {
  await ensureOwner();
  const user = await currentUser();
  if (!user) redirect(loginPathFor('/oncall'));
  const [locale, payload] = await Promise.all([getLocale(), onCallPayload(user)]);
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <OnCallScreen initial={payload} />
    </I18nProvider>
  );
}
