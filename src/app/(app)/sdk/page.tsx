import { permits } from '@/core/auth/claims';
import { listSetups } from '@/services/sdk/setups';
import { sdkSubjects } from '@/services/sdk/subjects';
import { loadConsoleArea } from '@/features/access/load';
import { SdkHome } from '@/features/sdk/components/home';

export default async function SdkPage({ searchParams }: { searchParams: Promise<{ v?: string; bot?: string; project?: string }> }) {
  const [{ access }, { v, bot, project }] = await Promise.all([loadConsoleArea('sdk'), searchParams]);
  const [subjects, setups] = await Promise.all([sdkSubjects(access), listSetups({ withBots: permits(access, 'bots', 'view') })]);
  return <SdkHome subjects={subjects} setups={setups} version={v ?? null} subjectId={bot ?? project ?? null} />;
}
