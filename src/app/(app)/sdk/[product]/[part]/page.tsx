import { permits } from '@/core/auth/claims';
import { listSetups, setupById } from '@/services/sdk/setups';
import { sdkSubjects } from '@/services/sdk/subjects';
import { loadConsoleArea } from '@/features/access/load';
import { Studio } from '@/features/sdk/components/studio';

interface Props {
  params: Promise<{ product: string; part: string }>;
  searchParams: Promise<{ v?: string; bot?: string; setup?: string; for?: string }>;
}

export default async function SdkStudioPage({ params, searchParams }: Props) {
  const [{ access }, { product, part }, query] = await Promise.all([loadConsoleArea('sdk'), params, searchParams]);
  const viewer = { withBots: permits(access, 'bots', 'view') };
  const [subjects, setups, setup] = await Promise.all([sdkSubjects(access), listSetups(viewer), query.setup ? setupById(query.setup, viewer) : null]);
  const isHere = setup?.product === product && setup.part === part;
  return <Studio key={`${product}/${part}`} productId={product} partId={part} subjects={subjects} setups={setups} setup={isHere ? setup : null} version={query.v ?? null} botId={query.bot ?? null} technology={query.for ?? null} />;
}
