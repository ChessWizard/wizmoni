import { ensureOwner } from '@/services/auth/bootstrap';
import { invitationForToken, invitationState } from '@/services/auth/invitations';
import { currentUser } from '@/services/auth/session';
import { branding } from '@/services/branding/branding';
import { getLocale } from '@/services/panel/locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { InviteScreen } from '@/features/auth/components/invite-screen';

function renderedAt(): number {
  return Date.now();
}

/** Where an invitation link lands: who it is for, and the form that turns it into an account. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  await ensureOwner();
  const { token } = await params;
  const [invitation, viewer, brand, locale] = await Promise.all([invitationForToken(token), currentUser(), branding(), getLocale()]);
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <InviteScreen
        token={token}
        brand={{ name: brand.name, description: brand.description, logoUrl: brand.logoUrl }}
        invitation={invitation ? { email: invitation.email, name: invitation.name ?? '', role: invitation.role, state: invitationState(invitation), expiresAt: invitation.expiresAt.getTime() } : null}
        signedInAs={viewer ? viewer.email : null}
      />
    </I18nProvider>
  );
}
