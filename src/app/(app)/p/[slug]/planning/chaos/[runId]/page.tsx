import { redirect } from 'next/navigation';

export default async function ChaosRunRedirect({ params }: { params: Promise<{ slug: string; runId: string }> }) {
  const { slug, runId } = await params;
  redirect(`/p/${encodeURIComponent(slug)}/tests/chaos/${encodeURIComponent(runId)}`);
}
