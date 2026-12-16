import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { loginPathFor } from '@/core/auth/return-path';
import type { DashboardRange } from '@/core/dashboards/model';
import { isDashboardRange, readWidgets } from '@/core/dashboards/model';
import { SHARE_TOKEN } from '@/core/dashboards/share';
import { branding } from '@/services/branding/branding';
import { dashboardSources } from '@/services/dashboards/data';
import { recordShareView, requestCookie, resolveShare, shareUnlockCookie, shareUnlocked, viewerDenial } from '@/services/dashboards/share';
import { getLocale, getTheme } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { ShareDenied, SharedBoard } from '@/features/dashboards/components/shared-board';

export const dynamic = 'force-dynamic';

function renderedAt(): number {
  return Date.now();
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === 'string' && value ? value : null;
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const resolved = SHARE_TOKEN.test(token) ? await resolveShare(token) : null;
  const open = resolved && resolved.share.access !== 'off' && shareUnlocked(resolved.share, requestCookie(await headers(), shareUnlockCookie(resolved.share.id)));
  return { title: { absolute: open ? resolved.dashboard.name : 'wizmoni' }, robots: { index: false, follow: false } };
}

export default async function SharedDashboardPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token } = await params;
  const resolved = SHARE_TOKEN.test(token) ? await resolveShare(token) : null;
  if (!resolved) notFound();
  const { share, dashboard } = resolved;
  const [head, locale, theme, brand, query] = await Promise.all([headers(), getLocale(), getTheme(), branding().catch(() => null), searchParams]);
  const brandName = brand?.name ?? 'wizmoni';
  const denied = await viewerDenial(share, head);
  if (denied === 'off') notFound();
  if (denied) {
    return (
      <I18nProvider locale={locale} renderedAt={renderedAt()}>
        <ShareDenied reason={denied} token={token} signIn={denied === 'signIn' ? loginPathFor(`/d/${token}`) : null} brandName={brandName} theme={theme} />
      </I18nProvider>
    );
  }
  await recordShareView(share.id);
  const widgets = readWidgets(dashboard.widgets);
  const sources = await dashboardSources(dashboard.projectId, widgets);
  const fallback: DashboardRange = isDashboardRange(dashboard.range) ? dashboard.range : '6h';
  const asked = single(query.range);
  const range: DashboardRange = share.allowRange && isDashboardRange(asked) ? asked : fallback;
  const startDate = single(query.startDate);
  const endDate = single(query.endDate);
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <SharedBoard
        token={token}
        board={{ name: dashboard.name, description: dashboard.description, widgets }}
        sources={sources}
        initialRange={range}
        initialPeriod={share.allowRange && startDate && endDate ? { startDate, endDate } : null}
        allowRange={share.allowRange}
        allowExport={share.allowExport}
        brandName={brandName}
        theme={theme}
        openedAt={renderedAt()}
      />
    </I18nProvider>
  );
}
