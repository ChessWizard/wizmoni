import { permits } from '@/core/auth/claims';
import { listSetups } from '@/services/sdk/setups';
import { sdkSubjects } from '@/services/sdk/subjects';
import { loadConsoleArea } from '@/features/access/load';
import { SdkSectionScreen } from '@/features/sdk/components/section';

interface Props {
  params: Promise<{ product: string }>;
  searchParams: Promise<{ v?: string; bot?: string; project?: string }>;
}

export default async function SdkSectionPage({ params, searchParams }: Props) {
  const [{ access }, { product }, { v, bot, project }] = await Promise.all([loadConsoleArea('sdk'), params, searchParams]);
  const [subjects, setups] = await Promise.all([sdkSubjects(access), listSetups({ withBots: permits(access, 'bots', 'view') })]);
  return <SdkSectionScreen key={product} productId={product} subjects={subjects} setups={setups} version={v ?? null} subjectId={bot ?? project ?? null} />;
}
