import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ensureOwner } from '@/services/auth/bootstrap';
import { visibleProjectIds } from '@/services/auth/access';
import { requireUser } from '@/services/auth/guard';
import { branding } from '@/services/branding/branding';
import { prisma } from '@/services/db/client';
import { getLocale, getTheme } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { AppShell } from '@/features/shell/components/app-shell';

function renderedAt(): number {
  return Date.now();
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  await ensureOwner();
  const user = await requireUser();
  const visible = await visibleProjectIds(user);
  const [locale, theme, projects, jar, brand] = await Promise.all([
    getLocale(),
    getTheme(),
    prisma.project.findMany({ where: { id: { in: visible } }, orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true, environment: true } }),
    cookies(),
    branding(),
  ]);
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <AppShell
        projects={projects}
        user={{ name: user.name, email: user.email, role: user.role }}
        railClosed={jar.get('wizmoni_rail')?.value === 'closed'}
        theme={theme}
        brand={{ name: brand.name, description: brand.description, logoUrl: brand.logoUrl }}
      >
        {children}
      </AppShell>
    </I18nProvider>
  );
}
