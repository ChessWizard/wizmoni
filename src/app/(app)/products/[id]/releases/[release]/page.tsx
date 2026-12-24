import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { mailConfigured } from '@/services/mail/settings';
import { releaseAudience, releaseView } from '@/services/onprem/view';
import { ReleaseScreen } from '@/features/products/components/release-screen';

export default async function ReleasePage({ params }: { params: Promise<{ id: string; release: string }> }) {
  const [{ id, release: releaseId }, user] = await Promise.all([params, requireUser()]);
  const access = await accessFor(user, user.role);
  if (!permits(access, 'products', 'view')) notFound();
  const release = await releaseView(id, releaseId);
  if (!release) notFound();
  const [audience, mailReady] = await Promise.all([releaseAudience(user, release), mailConfigured()]);
  return <ReleaseScreen release={release} audience={audience.rows} hidden={audience.hidden} mailReady={mailReady} rights={{ configure: permits(access, 'products', 'configure'), operate: permits(access, 'products', 'operate') }} />;
}
