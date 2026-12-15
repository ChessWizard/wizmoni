import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { loginPathFor } from '@/core/auth/return-path';
import type { DashboardRange } from '@/core/dashboards/model';
import { isDashboardRange, readWidgets } from '@/core/dashboards/model';
import { SHARE_TOKEN, clientIp, networksOf, shareDecision } from '@/core/dashboards/share';
import { currentUser } from '@/services/auth/session';
import { branding } from '@/services/branding/branding';
import { dashboardSources } from '@/services/dashboards/data';
import { recordShareView, resolveShare } from '@/services/dashboards/share';
import { getLocale } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { ShareDenied, SharedBoard } from '@/features/dashboards/components/shared-board';

export const dynamic = 'force-dynamic';

function renderedAt(): number {
  return Date.now();
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const resolved = SHARE_TOKEN.test(token) ? await resolveShare(token) : null;
  return { title: { absolute: resolved && resolved.share.access !== 'off' ? resolved.dashboard.name : 'wizmoni' }, robots: { index: false, follow: false } };
}

export default async function SharedDashboardPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ range?: string }> }) {
  const { token } = await params;
  const resolved = SHARE_TOKEN.test(token) ? await resolveShare(token) : null;
  if (!resolved) notFound();
  const { share, dashboard } = resolved;
  const [viewer, head, locale, brand, query] = await Promise.all([currentUser().catch(() => null), headers(), getLocale(), branding().catch(() => null), searchParams]);
  const brandName = brand?.name ?? 'wizmoni';
  const denied = shareDecision({ access: share.access, expiresAt: share.expiresAt, networks: networksOf(share.networks) }, { signedIn: Boolean(viewer), ip: clientIp(head) });
  if (denied === 'off') notFound();
  if (denied) {
    return (
      <I18nProvider locale={locale} renderedAt={renderedAt()}>
        <ShareDenied reason={denied} signIn={denied === 'signIn' ? loginPathFor(`/d/${token}`) : null} brandName={brandName} />
      </I18nProvider>
    );
  }
  await recordShareView(share.id);
  const widgets = readWidgets(dashboard.widgets);
  const sources = await dashboardSources(dashboard.projectId, widgets);
  const fallback: DashboardRange = isDashboardRange(dashboard.range) ? dashboard.range : '6h';
  const range: DashboardRange = share.allowRange && isDashboardRange(query.range) ? query.range : fallback;
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <SharedBoard
        token={token}
        board={{ name: dashboard.name, description: dashboard.description, widgets }}
        sources={sources}
        initialRange={range}
        allowRange={share.allowRange}
        allowExport={share.allowExport}
        brandName={brandName}
        openedAt={renderedAt()}
      />
    </I18nProvider>
  );
}
