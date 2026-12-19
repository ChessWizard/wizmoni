import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { botsOverview } from '@/services/bots/views';
import { BotsScreen } from '@/features/bots/components/bots-screen';

export default async function BotsPage() {
  const user = await requireUser();
  if (!can(user.role, 'admin')) notFound();
  return <BotsScreen data={await botsOverview()} />;
}
