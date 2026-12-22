import { headers } from 'next/headers';
import Link from 'next/link';
import { SURFACE_HEADER } from '@/core/appearance/looks';
import { serverTranslator } from '@/services/panel/translator';

export default async function NotFound() {
  const [t, request] = await Promise.all([serverTranslator(), headers()]);
  return (
    <main className="auth-page">
      <div className="panel auth-card stack">
        <span className="eyebrow">404</span>
        <h2>{t('page.notFound.title')}</h2>
        <p className="muted">{t('page.notFound.body')}</p>
        {request.get(SURFACE_HEADER) === 'console' ? (
          <Link href="/" className="btn">
            {t('page.notFound.home')}
          </Link>
        ) : null}
      </div>
    </main>
  );
}
