import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { botsOverview } from '@/services/bots/views';
import { BotsScreen } from '@/features/bots/components/bots-screen';

export default async function BotsPage() {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'bots', 'view')) notFound();
  return <BotsScreen data={await botsOverview()} canConfigure={permits(access, 'bots', 'configure')} />;
}
