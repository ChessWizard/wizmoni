import { botsOverview } from '@/services/bots/views';
import { loadConsoleArea } from '@/features/access/load';
import { BotsScreen } from '@/features/bots/components/bots-screen';

export default async function BotsPage() {
  await loadConsoleArea('bots');
  return <BotsScreen data={await botsOverview()} />;
}
