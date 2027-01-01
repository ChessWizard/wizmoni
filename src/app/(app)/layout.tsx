import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ensureOwner } from '@/services/auth/bootstrap';
import { CONSOLE_AREAS, allows, closedFeatures, openSegments, visibleAreas } from '@/core/auth/claims';
import { accessFor, projectAccesses } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { branding } from '@/services/branding/branding';
import { prisma } from '@/services/db/client';
import { shownAppearance } from '@/services/panel/appearance';
import { getLocale, getTheme } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { AccessProvider } from '@/features/access/components/access-provider';
import { AppearanceProvider } from '@/features/appearance/components/appearance-provider';
import { AppShell } from '@/features/shell/components/app-shell';

function renderedAt(): number {
  return Date.now();
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  await ensureOwner();
  const user = await requireUser();
  const accesses = await projectAccesses(user);
  const [locale, theme, rows, jar, brand, own, shown] = await Promise.all([
    getLocale(),
    getTheme(),
    prisma.project.findMany({ where: { id: { in: [...accesses.keys()] } }, orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true, environment: true } }),
    cookies(),
    branding(),
    accessFor(user, user.role),
    shownAppearance(),
  ]);
  const projects = rows.flatMap((row) => {
    const access = accesses.get(row.id);
    return access ? [{ ...row, segments: openSegments(access), views: allows(access, 'dashboards.views') }] : [];
  });
  const consoleAreas = visibleAreas(own, CONSOLE_AREAS);
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <AppearanceProvider initial={shown}>
        <AppShell
          projects={projects}
          user={{ name: user.name, email: user.email, role: user.role, consoleAreas }}
          railClosed={jar.get('wizmoni_rail')?.value === 'closed'}
          theme={theme}
          brand={{ name: brand.name, description: brand.description, logoUrl: brand.logoUrl }}
        >
          <AccessProvider closed={closedFeatures(own)} areas={consoleAreas}>{children}</AccessProvider>
        </AppShell>
      </AppearanceProvider>
    </I18nProvider>
  );
}
