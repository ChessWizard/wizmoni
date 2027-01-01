import { loadConsoleArea } from '@/features/access/load';
import { SdkVersionsScreen } from '@/features/sdk/components/versions';

export default async function SdkVersionsPage() {
  await loadConsoleArea('sdk');
  return <SdkVersionsScreen />;
}
