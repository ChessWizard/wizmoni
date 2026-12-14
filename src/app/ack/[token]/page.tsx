import { ensureOwner } from '@/services/auth/bootstrap';
import { branding } from '@/services/branding/branding';
import { prisma } from '@/services/db/client';
import { incidentTitle } from '@/services/incidents/postmortem';
import { readAckToken } from '@/services/incidents/links';
import { getLocale } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { AckScreen } from '@/features/incidents/components/ack-screen';

export const dynamic = 'force-dynamic';

function renderedAt(): number {
  return Date.now();
}

export default async function AckPage({ params }: { params: Promise<{ token: string }> }) {
  await ensureOwner();
  const { token } = await params;
  const [brand, locale] = await Promise.all([branding(), getLocale()]);
  const claim = readAckToken(decodeURIComponent(token));
  const incident = claim ? await prisma.incident.findUnique({ where: { id: claim.incidentId }, include: { project: { select: { name: true, slug: true } } } }) : null;
  const user = claim?.userId ? await prisma.user.findUnique({ where: { id: claim.userId }, select: { name: true } }) : null;
  const state = !claim || !incident ? 'invalid' : claim.expiresAt < renderedAt() ? 'expired' : incident.status === 'OPEN' ? 'open' : 'done';
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <AckScreen
        token={decodeURIComponent(token)}
        brand={{ name: brand.name, description: brand.description, logoUrl: brand.logoUrl }}
        state={state}
        incident={
          incident && state !== 'invalid'
            ? { number: incident.number, title: await incidentTitle(incident, locale), status: incident.status, severity: incident.severity, project: incident.project.name, path: `/p/${incident.project.slug}/incidents/${incident.number}`, startedAt: incident.startedAt.getTime() }
            : null
        }
        forName={user?.name ?? null}
      />
    </I18nProvider>
  );
}
