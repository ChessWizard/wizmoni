import { notFound } from 'next/navigation';
import { mailConfigured } from '@/services/mail/settings';
import { releaseAudience, releaseView } from '@/services/onprem/view';
import { loadConsoleArea } from '@/features/access/load';
import { ReleaseScreen } from '@/features/products/components/release-screen';

export default async function ReleasePage({ params }: { params: Promise<{ id: string; release: string }> }) {
  const [{ id, release: releaseId }, { user }] = await Promise.all([params, loadConsoleArea('products')]);
  const release = await releaseView(id, releaseId);
  if (!release) notFound();
  const [audience, mailReady] = await Promise.all([releaseAudience(user, release), mailConfigured()]);
  return <ReleaseScreen release={release} audience={audience.rows} hidden={audience.hidden} mailReady={mailReady} />;
}
