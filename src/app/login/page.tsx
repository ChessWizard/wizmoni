import { redirect } from 'next/navigation';
import { ensureOwner, needsFirstOwner } from '@/services/auth/bootstrap';
import { currentUser } from '@/services/auth/session';
import { branding } from '@/services/branding/branding';
import { getLocale } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { LoginScreen } from '@/features/auth/components/login-screen';

function renderedAt(): number {
  return Date.now();
}

export default async function LoginPage() {
  await ensureOwner();
  if (await currentUser()) redirect('/');
  const brand = await branding();
  return (
    <I18nProvider locale={await getLocale()} renderedAt={renderedAt()}>
      <LoginScreen firstRun={await needsFirstOwner()} brand={{ name: brand.name, description: brand.description, logoUrl: brand.logoUrl }} />
    </I18nProvider>
  );
}
