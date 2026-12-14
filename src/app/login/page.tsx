import { redirect } from 'next/navigation';
import { safeReturnPath } from '@/core/auth/return-path';
import { SSO_ERROR } from '@/core/auth/sso';
import { ensureOwner, needsFirstOwner } from '@/services/auth/bootstrap';
import { currentUser } from '@/services/auth/session';
import { ssoLogin } from '@/services/auth/sso';
import { branding } from '@/services/branding/branding';
import { getLocale } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { LoginScreen } from '@/features/auth/components/login-screen';

function renderedAt(): number {
  return Date.now();
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  await ensureOwner();
  const [brand, sso, query] = await Promise.all([branding(), ssoLogin(), searchParams]);
  const next = safeReturnPath(query.next);
  if (await currentUser()) redirect(next ?? '/');
  const error = typeof query.error === 'string' && SSO_ERROR.test(query.error) ? query.error : null;
  return (
    <I18nProvider locale={await getLocale()} renderedAt={renderedAt()}>
      <LoginScreen firstRun={await needsFirstOwner()} brand={{ name: brand.name, description: brand.description, logoUrl: brand.logoUrl }} sso={sso} initialError={error} next={next} />
    </I18nProvider>
  );
}
